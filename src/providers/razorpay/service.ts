/**
 * The Medusa payment provider for Razorpay.
 *
 * Flow:
 * 1. `initiatePayment` creates a Razorpay order and returns public session data
 *    (order id, amount, key id) for the storefront.
 * 2. The storefront opens Razorpay Checkout for that order. The customer pays.
 * 3. On "Place order", Medusa calls `authorizePayment`. The provider asks Razorpay
 *    (with the secret key) which payments exist on the order, so it never trusts
 *    the browser's claim of success.
 * 4. `capturePayment` captures an authorized payment, or does nothing when
 *    Razorpay already auto-captured it (Razorpay's default).
 * 5. `refundPayment` refunds fully or partly.
 * 6. Webhooks (`/hooks/payment/razorpay_<id>`) confirm authorizations and
 *    captures even if the customer closed the browser.
 */
import {
  AbstractPaymentProvider,
  MathBN,
  MedusaError,
  PaymentActions,
  PaymentSessionStatus,
} from "@medusajs/framework/utils"
import type {
  AuthorizePaymentInput,
  AuthorizePaymentOutput,
  BigNumberInput,
  CancelPaymentInput,
  CancelPaymentOutput,
  CapturePaymentInput,
  CapturePaymentOutput,
  DeletePaymentInput,
  DeletePaymentOutput,
  GetPaymentStatusInput,
  GetPaymentStatusOutput,
  InitiatePaymentInput,
  InitiatePaymentOutput,
  Logger,
  ProviderWebhookPayload,
  RefundPaymentInput,
  RefundPaymentOutput,
  RetrievePaymentInput,
  RetrievePaymentOutput,
  UpdatePaymentInput,
  UpdatePaymentOutput,
  WebhookActionResult,
} from "@medusajs/framework/types"

import { RazorpayClient, RazorpayError } from "../../lib/client"
import { fromSubunits, toSubunits } from "../../lib/currency"
import {
  getRazorpayRuntimeConfig,
  hasRazorpayConfigResolver,
  mergeRazorpayOptions,
} from "../../lib/runtime"
import { verifyWebhookSignature } from "../../lib/signature"
import type {
  RazorpayCredentials,
  RazorpayOptions,
  RazorpayPayment,
  RazorpaySessionData,
  RazorpayWebhookEvent,
} from "../../lib/types"

/** What Medusa injects into the provider's constructor. */
type InjectedDependencies = {
  logger: Logger
}

/**
 * Medusa payment provider for Razorpay. Register it under the payment module;
 * with `id: "razorpay"` its provider id is `pp_razorpay_razorpay`.
 */
export class RazorpayPaymentProviderService extends AbstractPaymentProvider<RazorpayOptions> {
  /** Provider identifier; Medusa builds `pp_<identifier>_<id>` from it. */
  static identifier = "razorpay"

  /** Static options from `medusa-config.ts`. */
  protected readonly options_: RazorpayOptions
  /** Medusa's logger. Never receives secrets. */
  protected readonly logger_: Logger
  /** One API client per key id, reused across calls. */
  protected readonly clients_ = new Map<string, RazorpayClient>()

  /**
   * Validates options at startup.
   *
   * Without `runtimeConfig`, both keys must be present. With it, keys may arrive
   * later and are checked when a payment starts.
   *
   * @param options - The provider's options.
   * @throws MedusaError (`INVALID_DATA`) describing the problem.
   */
  static validateOptions(options: Record<string, unknown>): void {
    const o = options as RazorpayOptions
    if (o.runtimeConfig) {
      return
    }
    if (!o.keyId || !o.keySecret) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Razorpay payment provider: `keyId` and `keySecret` are required (or enable `runtimeConfig`)."
      )
    }
  }

  /**
   * Called by Medusa once at startup.
   *
   * @param container - Medusa's injected dependencies; only the logger is used.
   * @param options - The provider's options.
   */
  constructor(container: InjectedDependencies, options: RazorpayOptions) {
    super(container, options)
    this.logger_ = container.logger
    this.options_ = options
  }

  // ---- payment lifecycle --------------------------------------------------------

  /**
   * Creates a Razorpay order for the cart total and returns the public data the
   * storefront needs to open Checkout.
   *
   * @param input - Amount (major units), currency and `data.session_id` from Medusa.
   * @returns `id` = Razorpay order id, `data` = {@link RazorpaySessionData}.
   * @throws MedusaError when Razorpay isn't configured or rejects the order.
   */
  async initiatePayment(
    input: InitiatePaymentInput
  ): Promise<InitiatePaymentOutput> {
    const creds = await this.credentials_()
    const data = await this.createOrder_(
      creds,
      input.amount,
      input.currency_code,
      stringOrUndefined_(input.data?.session_id)
    )
    return {
      id: data.razorpay_order_id,
      status: PaymentSessionStatus.PENDING,
      data,
    }
  }

  /**
   * Handles a cart total change. Razorpay orders can't change amount, so a new
   * order is created when the amount or currency differs.
   *
   * @param input - New amount and currency, plus current session data.
   * @returns The (possibly new) session data.
   * @throws MedusaError when Razorpay isn't configured or rejects the order.
   */
  async updatePayment(input: UpdatePaymentInput): Promise<UpdatePaymentOutput> {
    const current = input.data as Partial<RazorpaySessionData> | undefined
    const currency = input.currency_code.toUpperCase()
    const amount = toSubunits(toNumber_(input.amount), currency)

    if (
      current?.razorpay_order_id &&
      current.amount === amount &&
      current.currency === currency
    ) {
      return { status: PaymentSessionStatus.PENDING, data: current }
    }

    const creds = await this.credentials_()
    const data = await this.createOrder_(
      creds,
      input.amount,
      input.currency_code,
      stringOrUndefined_(current?.session_id ?? input.data?.session_id)
    )
    return { status: PaymentSessionStatus.PENDING, data }
  }

  /**
   * Confirms the customer paid. The provider asks Razorpay for the order's
   * payments instead of trusting the browser.
   *
   * - A captured payment → `captured`.
   * - An authorized payment → `authorized`.
   * - Otherwise → `pending`, so the customer can try again.
   *
   * @param input - Session data with `razorpay_order_id`.
   * @returns Status plus data updated with the payment id and status.
   * @throws MedusaError when the paid amount doesn't match the order.
   */
  async authorizePayment(
    input: AuthorizePaymentInput
  ): Promise<AuthorizePaymentOutput> {
    const data = this.sessionData_(input.data)
    const client = this.client_(await this.credentials_())
    const payment = pickSuccessfulPayment_(
      await client.listOrderPayments(data.razorpay_order_id)
    )

    if (!payment) {
      return { status: PaymentSessionStatus.PENDING, data }
    }
    if (payment.amount !== data.amount || payment.currency !== data.currency) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Razorpay payment ${payment.id} is for ${payment.amount} ${payment.currency}, but the order expects ${data.amount} ${data.currency}.`
      )
    }

    const updated: RazorpaySessionData = {
      ...data,
      id: payment.id,
      razorpay_payment_id: payment.id,
      razorpay_payment_status: payment.status,
    }
    return {
      status:
        payment.status === "captured"
          ? PaymentSessionStatus.CAPTURED
          : PaymentSessionStatus.AUTHORIZED,
      data: updated,
    }
  }

  /**
   * Captures the payment. When Razorpay already auto-captured it (the account
   * default), nothing is sent.
   *
   * @param input - Session data with the payment id (looked up when missing).
   * @returns Data with the payment status `captured`.
   * @throws MedusaError when there is no payment, or Razorpay refuses the capture.
   */
  async capturePayment(
    input: CapturePaymentInput
  ): Promise<CapturePaymentOutput> {
    const data = this.sessionData_(input.data)
    const client = this.client_(await this.credentials_())
    const payment = await this.findPayment_(client, data)

    if (payment.status === "captured") {
      return {
        data: {
          ...data,
          id: payment.id,
          razorpay_payment_id: payment.id,
          razorpay_payment_status: "captured",
        },
      }
    }
    if (payment.status !== "authorized") {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Razorpay payment ${payment.id} can't be captured from status "${payment.status}".`
      )
    }

    const captured = await this.call_(() =>
      client.capturePayment(payment.id, payment.amount, payment.currency)
    )
    return {
      data: {
        ...data,
        id: captured.id,
        razorpay_payment_id: captured.id,
        razorpay_payment_status: captured.status,
      },
    }
  }

  /**
   * Refunds a captured payment, fully or partly.
   *
   * @param input - Amount to refund (major units), session data, and an optional
   *   idempotency key from Medusa, forwarded so retries don't refund twice.
   * @returns Data with the refund appended to `refunds`.
   * @throws MedusaError when the payment isn't captured or the amount is too large.
   */
  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentOutput> {
    const data = this.sessionData_(input.data)
    const client = this.client_(await this.credentials_())
    const payment = await this.findPayment_(client, data)
    const amount = toSubunits(toNumber_(input.amount), payment.currency)

    const refund = await this.call_(() =>
      client.refundPayment(
        payment.id,
        {
          amount,
          notes: data.session_id ? { session_id: data.session_id } : undefined,
        },
        idempotencyKey_(input.context?.idempotency_key)
      )
    )
    return {
      data: {
        ...data,
        id: payment.id,
        razorpay_payment_id: payment.id,
        refunds: [
          ...(data.refunds ?? []),
          { id: refund.id, amount: refund.amount, status: refund.status },
        ],
      },
    }
  }

  /**
   * Cancels the payment on Medusa's side. Razorpay has no API to void an
   * authorization: an uncaptured payment is refunded automatically when the
   * capture window ends (3 days by default). A captured payment must be refunded
   * instead; Medusa does that through `refundPayment`.
   *
   * @param input - Session data.
   * @returns The data, unchanged apart from a note about the void.
   */
  async cancelPayment(input: CancelPaymentInput): Promise<CancelPaymentOutput> {
    const data = (input.data ?? {}) as Partial<RazorpaySessionData>
    if (
      data.razorpay_payment_id &&
      data.razorpay_payment_status === "authorized"
    ) {
      this.logger_?.info?.(
        `Razorpay: payment ${data.razorpay_payment_id} canceled in Medusa; Razorpay will auto-refund it when the capture window ends.`
      )
    }
    return { data: { ...data, canceled: true } }
  }

  /**
   * Deletes the session. Razorpay orders can't be deleted; an unpaid order just
   * expires, so there's nothing to call.
   *
   * @param input - Session data.
   * @returns The data unchanged.
   */
  async deletePayment(input: DeletePaymentInput): Promise<DeletePaymentOutput> {
    return { data: input.data }
  }

  /**
   * Returns fresh data about the order and its payment from Razorpay.
   *
   * @param input - Session data.
   * @returns Data with the order status and the latest payment id and status.
   */
  async retrievePayment(
    input: RetrievePaymentInput
  ): Promise<RetrievePaymentOutput> {
    const data = this.sessionData_(input.data)
    const client = this.client_(await this.credentials_())
    const order = await this.call_(() =>
      client.fetchOrder(data.razorpay_order_id)
    )
    const payment = pickSuccessfulPayment_(
      await this.call_(() => client.listOrderPayments(data.razorpay_order_id))
    )
    return {
      data: {
        ...data,
        razorpay_order_status: order.status,
        ...(payment
          ? {
              id: payment.id,
              razorpay_payment_id: payment.id,
              razorpay_payment_status: payment.status,
            }
          : {}),
      },
    }
  }

  /**
   * Maps Razorpay's state to a Medusa session status.
   *
   * @param input - Session data.
   * @returns `captured`, `authorized` or `pending`.
   */
  async getPaymentStatus(
    input: GetPaymentStatusInput
  ): Promise<GetPaymentStatusOutput> {
    const result = await this.authorizePayment(input)
    return { status: result.status, data: result.data }
  }

  /**
   * Turns a Razorpay webhook into a Medusa payment action. It verifies
   * `X-Razorpay-Signature` against the raw body first; unsigned or unknown
   * events are ignored (`not_supported`).
   *
   * Event mapping:
   * - `payment.authorized` → `authorized`
   * - `payment.captured` / `order.paid` → `captured`
   * - `payment.failed` → `failed`
   *
   * @param payload - Parsed body, raw body and headers from Medusa's `/hooks/payment` route.
   * @returns The action, with the Medusa session id and amount when relevant.
   */
  async getWebhookActionAndData(
    payload: ProviderWebhookPayload["payload"]
  ): Promise<WebhookActionResult> {
    const creds = await this.credentials_({ required: false })
    if (!creds?.webhookSecret) {
      this.logger_?.warn?.(
        "Razorpay: webhook received but no webhook secret is configured; ignoring it."
      )
      return { action: PaymentActions.NOT_SUPPORTED }
    }

    const signature = headerValue_(payload.headers, "x-razorpay-signature")
    const raw = payload.rawData as string | Buffer | undefined
    if (!raw || !verifyWebhookSignature(raw, signature, creds.webhookSecret)) {
      this.logger_?.warn?.(
        "Razorpay: webhook signature check failed; ignoring it."
      )
      return { action: PaymentActions.NOT_SUPPORTED }
    }

    const event = payload.data as unknown as RazorpayWebhookEvent
    const payment = event.payload?.payment?.entity
    if (!payment) {
      return { action: PaymentActions.NOT_SUPPORTED }
    }

    const action =
      event.event === "payment.authorized"
        ? PaymentActions.AUTHORIZED
        : event.event === "payment.captured" || event.event === "order.paid"
          ? PaymentActions.SUCCESSFUL
          : event.event === "payment.failed"
            ? PaymentActions.FAILED
            : undefined
    if (!action) {
      return { action: PaymentActions.NOT_SUPPORTED }
    }

    const sessionId = await this.sessionIdFor_(creds, event, payment)
    if (!sessionId) {
      // Not created by this store (e.g. a payment link); nothing to update.
      return { action: PaymentActions.NOT_SUPPORTED }
    }
    return {
      action,
      data: {
        session_id: sessionId,
        amount: fromSubunits(payment.amount, payment.currency),
      },
    }
  }

  // ---- helpers ------------------------------------------------------------------

  /**
   * Returns the effective credentials: static options with runtime config applied.
   *
   * @param opts.required - When `true` (default), missing keys throw.
   * @returns The credentials, or `undefined` when missing and not required.
   * @throws MedusaError (`INVALID_DATA`) when keys are missing and required.
   */
  protected async credentials_(): Promise<RazorpayCredentials>
  protected async credentials_(opts: {
    required: false
  }): Promise<RazorpayCredentials | undefined>
  protected async credentials_(
    opts: { required?: boolean } = {}
  ): Promise<RazorpayCredentials | undefined> {
    let options = this.options_
    if (this.options_.runtimeConfig || hasRazorpayConfigResolver()) {
      try {
        options = mergeRazorpayOptions(
          this.options_,
          await getRazorpayRuntimeConfig()
        )
      } catch (error) {
        this.logger_?.warn?.(
          `Razorpay: could not load runtime configuration, using static options: ${
            (error as Error)?.message
          }`
        )
      }
    }
    if (!options.keyId || !options.keySecret) {
      if (opts.required === false) {
        return undefined
      }
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Razorpay is not configured: add the key id and key secret in Settings → Razorpay."
      )
    }
    return {
      keyId: options.keyId,
      keySecret: options.keySecret,
      webhookSecret: options.webhookSecret,
      merchantName: options.merchantName,
    }
  }

  /**
   * Returns a cached API client for the given key id, creating it on first use.
   * Keyed by key id + secret length so a changed secret gets a new client.
   *
   * @param creds - Credentials to authenticate with.
   * @returns The client.
   */
  protected client_(creds: RazorpayCredentials): RazorpayClient {
    const cacheKey = `${creds.keyId}|${creds.keySecret.length}|${creds.keySecret.slice(-4)}`
    let client = this.clients_.get(cacheKey)
    if (!client) {
      client = new RazorpayClient({
        keyId: creds.keyId,
        keySecret: creds.keySecret,
        baseUrl: this.options_.baseUrl,
        timeoutMs: this.options_.timeoutMs,
      })
      this.clients_.set(cacheKey, client)
    }
    return client
  }

  /**
   * Creates a Razorpay order and builds the session data for it.
   *
   * @param creds - Credentials.
   * @param amount - Amount in major units.
   * @param currencyCode - Currency, any case.
   * @param sessionId - Medusa payment session id, stored in the order's notes so
   *   webhooks can be matched back to the session.
   * @returns The session data.
   * @throws MedusaError when Razorpay rejects the order (e.g. below the minimum amount).
   */
  protected async createOrder_(
    creds: RazorpayCredentials,
    amount: BigNumberInput,
    currencyCode: string,
    sessionId: string | undefined
  ): Promise<RazorpaySessionData> {
    const currency = currencyCode.toUpperCase()
    const subunits = toSubunits(toNumber_(amount), currency)
    const order = await this.call_(() =>
      this.client_(creds).createOrder({
        amount: subunits,
        currency,
        notes: sessionId ? { session_id: sessionId } : undefined,
      })
    )
    return {
      razorpay_order_id: order.id,
      amount: order.amount,
      currency: order.currency,
      key_id: creds.keyId,
      merchant_name: creds.merchantName,
      session_id: sessionId,
    }
  }

  /**
   * Finds the payment to capture or refund: the one in session data, or the
   * successful one on the order.
   *
   * @param client - API client.
   * @param data - Session data.
   * @returns The Razorpay payment.
   * @throws MedusaError when no payment exists for the order.
   */
  protected async findPayment_(
    client: RazorpayClient,
    data: RazorpaySessionData
  ): Promise<RazorpayPayment> {
    if (data.razorpay_payment_id) {
      return this.call_(() => client.fetchPayment(data.razorpay_payment_id!))
    }
    const payment = pickSuccessfulPayment_(
      await this.call_(() => client.listOrderPayments(data.razorpay_order_id))
    )
    if (!payment) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        `No successful Razorpay payment found for order ${data.razorpay_order_id}.`
      )
    }
    return payment
  }

  /**
   * Works out which Medusa payment session a webhook belongs to: from the
   * payment's notes, or else from the order's notes (fetched from Razorpay).
   *
   * @param creds - Credentials, used only when the order must be fetched.
   * @param event - The webhook event.
   * @param payment - The payment entity in the event.
   * @returns The session id, or `undefined` when the payment isn't ours.
   */
  protected async sessionIdFor_(
    creds: RazorpayCredentials,
    event: RazorpayWebhookEvent,
    payment: RazorpayPayment
  ): Promise<string | undefined> {
    const fromPayment = noteValue_(payment.notes, "session_id")
    if (fromPayment) return fromPayment
    const fromEventOrder = noteValue_(
      event.payload?.order?.entity?.notes,
      "session_id"
    )
    if (fromEventOrder) return fromEventOrder
    if (!payment.order_id) return undefined
    try {
      const order = await this.client_(creds).fetchOrder(payment.order_id)
      return noteValue_(order.notes, "session_id")
    } catch (error) {
      this.logger_?.warn?.(
        `Razorpay: could not fetch order ${payment.order_id} for a webhook: ${(error as Error).message}`
      )
      return undefined
    }
  }

  /**
   * Validates session data before talking to Razorpay.
   *
   * @param data - `input.data` from Medusa.
   * @returns The data, typed.
   * @throws MedusaError when there is no Razorpay order id.
   */
  protected sessionData_(
    data: Record<string, unknown> | undefined
  ): RazorpaySessionData {
    if (!data || typeof data.razorpay_order_id !== "string") {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Razorpay session data has no razorpay_order_id."
      )
    }
    return data as RazorpaySessionData
  }

  /**
   * Runs a Razorpay call, turning {@link RazorpayError} into a MedusaError that
   * keeps Razorpay's code and description.
   *
   * @param fn - The call to make.
   * @returns The call's result.
   * @throws MedusaError: `INVALID_DATA` for 4xx responses, `UNEXPECTED_STATE` otherwise.
   */
  protected async call_<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (error) {
      if (error instanceof RazorpayError) {
        this.logger_?.error?.(error.message)
        const type =
          error.status >= 400 && error.status < 500
            ? MedusaError.Types.INVALID_DATA
            : MedusaError.Types.UNEXPECTED_STATE
        const wrapped = new MedusaError(type, error.message)
        ;(wrapped as Error & { cause?: unknown }).cause = error
        throw wrapped
      }
      throw error
    }
  }
}

/**
 * Picks the payment that counts from an order's payments: a captured one if
 * there is one, else an authorized one.
 *
 * @param payments - The order's payments.
 * @returns The payment, or `undefined` when none succeeded.
 */
function pickSuccessfulPayment_(
  payments: RazorpayPayment[]
): RazorpayPayment | undefined {
  return (
    payments.find((p) => p.status === "captured") ??
    payments.find((p) => p.status === "authorized")
  )
}

/**
 * Converts Medusa's BigNumber input (number, string or BigNumber) to a number.
 *
 * @param amount - Medusa amount in major units.
 * @returns The amount as a JS number.
 */
function toNumber_(amount: BigNumberInput): number {
  return MathBN.convert(amount).toNumber()
}

/**
 * Returns a value when it is a non-empty string.
 *
 * @param value - Any value.
 * @returns The string, or `undefined`.
 */
function stringOrUndefined_(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined
}

/**
 * Reads a note from Razorpay `notes`. Razorpay returns `[]` instead of `{}`
 * when an entity has no notes.
 *
 * @param notes - The notes field.
 * @param key - Note name.
 * @returns The note value, or `undefined`.
 */
function noteValue_(notes: unknown, key: string): string | undefined {
  if (!notes || typeof notes !== "object" || Array.isArray(notes)) {
    return undefined
  }
  return stringOrUndefined_((notes as Record<string, unknown>)[key])
}

/**
 * Reads a header case-insensitively.
 *
 * @param headers - Request headers as Medusa passes them.
 * @param name - Lower-case header name.
 * @returns The first value, or `undefined`.
 */
function headerValue_(
  headers: Record<string, unknown> | undefined,
  name: string
): string | undefined {
  // Find the header regardless of how its name is capitalised.
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === name) {
      return Array.isArray(value) ? String(value[0]) : stringOrUndefined_(value)
    }
  }
  return undefined
}

/**
 * Makes Medusa's idempotency key acceptable to Razorpay (at least 10 of
 * letters, digits, `-` and `_`).
 *
 * @param key - Medusa's idempotency key, if any.
 * @returns A valid key, or `undefined` when none was given.
 */
function idempotencyKey_(key: string | undefined): string | undefined {
  if (!key) return undefined
  const cleaned = key.replace(/[^A-Za-z0-9_-]/g, "_")
  return cleaned.length >= 10 ? cleaned : cleaned.padEnd(10, "_")
}
