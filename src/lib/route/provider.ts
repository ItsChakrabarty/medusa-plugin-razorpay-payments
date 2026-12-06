/**
 * Mercur payout provider for Razorpay Route.
 *
 * - A seller's payout account is a Route linked account (`acc_...`), opened from
 *   KYC the seller enters in the vendor panel (see `onboarding.ts`).
 * - A payout is a transfer (`trf_...`) from the customer's captured payment to
 *   the seller's linked account. Razorpay then settles it to the seller's bank.
 * - A payout reversal (after a refund) is a transfer reversal (`rvrsl_...`).
 * - Webhooks update transfers (`transfer.processed` / `transfer.failed`) and
 *   accounts (`product.route.*`).
 *
 * It implements Mercur's `IPayoutProvider` structurally, so it doesn't depend on
 * `@mercurjs/types`.
 */
import type { Logger } from "@medusajs/framework/types"
import { MathBN } from "@medusajs/framework/utils"

import { RazorpayError } from "../client"
import { toSubunits } from "../currency"
import {
  getRazorpayRuntimeConfig,
  hasRazorpayConfigResolver,
  mergeRazorpayOptions,
} from "../runtime"
import { verifyWebhookSignature } from "../signature"
import { RazorpayRouteClient } from "./client"
import type { RouteAccountData } from "./onboarding"
import type {
  PayoutAccountInput,
  PayoutAccountOutput,
  PayoutCreateAccountInput,
  PayoutCreateInput,
  PayoutLinkOutput,
  PayoutOnboardingInput,
  PayoutOutput,
  PayoutReverseInput,
  PayoutWebhookInput,
  PayoutWebhookResult,
  RazorpayRouteOptions,
  RouteAccount,
  RouteProduct,
  RouteTransfer,
} from "./types"

/**
 * Error Mercur reads by its `code` (`refused` or `final`), the same way it reads
 * `PayoutProviderError` from `@mercurjs/types`:
 * - `refused`: Razorpay rejected the request and created nothing; retry with a new key.
 * - `final`: a retry can't succeed; Mercur aborts the payout.
 * Any other error means "unknown outcome"; Mercur retries with the same key.
 */
export class RoutePayoutError extends Error {
  /** `refused` or `final`. */
  readonly code: "refused" | "final"

  /**
   * Builds the error.
   *
   * @param message - What happened, shown to operators in the payout's status detail.
   * @param code - `refused` or `final`.
   */
  constructor(message: string, code: "refused" | "final") {
    super(message)
    this.name = "RoutePayoutError"
    this.code = code
  }

  /** `true` for `final` errors (Mercur also reads this flag). */
  get final(): boolean {
    return this.code === "final"
  }
}

/** What Medusa/Mercur injects into the provider's constructor. */
type InjectedDependencies = { logger?: Logger }

/**
 * Razorpay Route payout provider. Register it under `@mercurjs/core/modules/payout`;
 * with `id: "razorpay"` Mercur registers it as `pop_razorpay-route_razorpay`.
 */
export class RazorpayRoutePayoutProvider {
  /** Provider identifier; Mercur builds `pop_<identifier>_<id>` from it. */
  static identifier = "razorpay-route"
  /** Marker Mercur uses to recognise payout providers. */
  static _isPayoutProvider = true

  /** Static options from `medusa-config.ts`. */
  protected readonly options_: RazorpayRouteOptions
  /** Logger; never receives secrets, PAN or bank account numbers. */
  protected readonly logger_?: Logger

  /**
   * Validates options at startup. Without `runtimeConfig`, both keys are required.
   *
   * @param options - Provider options.
   * @throws Error when keys are missing and runtime config is off.
   */
  static validateOptions(options: Record<string, unknown>): void {
    const o = options as RazorpayRouteOptions
    if (!o.runtimeConfig && (!o.keyId || !o.keySecret)) {
      throw new Error(
        "Razorpay Route payout provider: `keyId` and `keySecret` are required (or enable `runtimeConfig`)."
      )
    }
  }

  /**
   * Called once at startup by Mercur's payout module.
   *
   * @param container - Injected dependencies; the logger is used if present.
   * @param options - Provider options.
   */
  constructor(
    container: InjectedDependencies,
    options: RazorpayRouteOptions = {}
  ) {
    this.logger_ = container?.logger
    this.options_ = options
  }

  /** Provider identifier (instance accessor, as Mercur's base class offers). */
  get identifier(): string {
    return RazorpayRoutePayoutProvider.identifier
  }

  // ---- accounts -------------------------------------------------------------------

  /**
   * Registers a Route linked account that was already opened with
   * {@link openRouteLinkedAccount}.
   *
   * Why not open it here from KYC: Mercur saves the `data` passed to
   * `createPayoutAccount` on the account row as-is. Sending PAN and bank account
   * numbers through it would store them in your database. So the app opens the
   * account first (KYC stays in memory) and passes only the safe result
   * (`razorpay_account_id`, `product_id`, bank last 4 digits, ...) here.
   *
   * @param input - `data` from `openRouteLinkedAccount` (must contain `razorpay_account_id`).
   * @returns The account as Mercur stores it, re-read from Razorpay.
   * @throws Error when `data.razorpay_account_id` is missing, or when `data` looks like raw
   *   KYC (it refuses to let PAN or account numbers reach the database).
   */
  async createAccount(
    input: PayoutCreateAccountInput
  ): Promise<PayoutAccountOutput> {
    const data = (input.data ?? {}) as Partial<RouteAccountData> &
      Record<string, unknown>
    if (containsSensitiveKyc_(data)) {
      throw new Error(
        "Razorpay Route: don't send PAN or bank account numbers to createPayoutAccount; Mercur stores that data. Open the account with openRouteLinkedAccount() and pass its result."
      )
    }
    if (
      typeof data.razorpay_account_id !== "string" ||
      !data.razorpay_account_id.startsWith("acc_")
    ) {
      throw new Error(
        "Razorpay Route: payout account data needs the linked account id (razorpay_account_id). Open the account with openRouteLinkedAccount() first."
      )
    }
    return this.retrieveAccount({
      account: { id: data.razorpay_account_id, data: data as RouteAccountData },
    })
  }

  /**
   * Re-reads the account and its Route product from Razorpay.
   *
   * @param input - The account reference (`acc_...` and stored data).
   * @returns The current status, flags and requirements.
   */
  async retrieveAccount(
    input: PayoutAccountInput
  ): Promise<PayoutAccountOutput> {
    const client = await this.client_()
    const stored = (input.account.data ?? {}) as RouteAccountData
    const account = await client.fetchLinkedAccount(input.account.id)
    const product = stored.product_id
      ? await client.fetchRouteProduct(input.account.id, stored.product_id)
      : undefined
    return this.accountOutput_(account, product, {
      ...stored,
      razorpay_account_id: input.account.id,
      ...(product ? { activation_status: product.activation_status } : {}),
    })
  }

  /**
   * Razorpay can't delete linked accounts through the API, so nothing is done;
   * an unused account simply never receives transfers.
   *
   * @param input - The account reference.
   */
  async deleteAccount(input: PayoutAccountInput): Promise<void> {
    this.logger_?.info?.(
      `Razorpay Route: linked account ${input.account.id} can't be deleted via the API; leaving it unused.`
    )
  }

  /**
   * Route has no hosted onboarding page, so the "onboarding link" is the vendor
   * panel's own payout details page (the module's `onboarding.returnUrl`).
   *
   * @param input - Account reference and the module's return/refresh URLs.
   * @returns `{ url: return_url }`.
   */
  async createOnboarding(
    input: PayoutOnboardingInput
  ): Promise<PayoutLinkOutput> {
    return {
      url: input.return_url,
      expires_at: null,
      data: { kind: "vendor_form" },
    }
  }

  // ---- payouts --------------------------------------------------------------------

  /**
   * Pays a seller their share of an order: a transfer from the order's captured
   * Razorpay payment to the seller's linked account.
   *
   * Razorpay has no idempotency key for payment transfers, so before creating one
   * the provider looks for an existing transfer on the payment tagged with the
   * same idempotency key, and returns it instead of paying twice.
   *
   * @param input - Seller account, amount (major units), currency, source payment and metadata.
   * @returns The transfer: `paid` when Razorpay already processed it, else `processing`
   *   (a `transfer.processed` webhook then marks it paid).
   * @throws {@link RoutePayoutError} `final` for non-INR payouts or when there is no
   *   payment to transfer from; `refused` when Razorpay rejects the transfer.
   */
  async createPayout(input: PayoutCreateInput): Promise<PayoutOutput> {
    const currency = input.currency_code.toUpperCase()
    if (currency !== "INR") {
      throw new RoutePayoutError(
        `Razorpay Route transfers are INR only; this payout is in ${currency}.`,
        "final"
      )
    }
    const amount = toSubunits(MathBN.convert(input.amount).toNumber(), currency)
    const idempotencyKey =
      input.context?.idempotency_key ?? input.metadata?.payout_id ?? ""
    const notes: Record<string, string> = {
      ...(input.metadata?.payout_id
        ? { mercur_payout_id: input.metadata.payout_id }
        : {}),
      ...(input.metadata?.order_id
        ? { order_id: input.metadata.order_id }
        : {}),
      ...(idempotencyKey
        ? { idempotency_key: idempotencyKey.slice(0, 256) }
        : {}),
    }
    const paymentId = stringOrUndefined_(input.source_payment?.data?.id)
    const client = await this.client_()

    if (paymentId) {
      // Return a transfer this payout already made (a retry after an unknown outcome).
      const existing = (
        await this.call_(() => client.listPaymentTransfers(paymentId))
      ).find(
        (t) =>
          idempotencyKey &&
          noteValue_(t.notes, "idempotency_key") === notes.idempotency_key
      )
      if (existing) {
        return this.payoutOutput_(existing, paymentId)
      }
      try {
        const transfer = await client.createPaymentTransfer(paymentId, {
          account: input.account.id,
          amount,
          currency,
          notes,
          linked_account_notes: notes.order_id ? ["order_id"] : undefined,
        })
        return this.payoutOutput_(transfer, paymentId)
      } catch (error) {
        // A refunded payment can't be transferred from; direct transfers can still pay.
        if (this.options_.directTransfers && isRazorpayClientError_(error)) {
          return this.directTransfer_(
            client,
            input.account.id,
            amount,
            currency,
            notes,
            idempotencyKey
          )
        }
        throw this.payoutError_(error)
      }
    }

    if (this.options_.directTransfers) {
      return this.directTransfer_(
        client,
        input.account.id,
        amount,
        currency,
        notes,
        idempotencyKey
      )
    }
    throw new RoutePayoutError(
      "No Razorpay payment to transfer from (the order wasn't paid with Razorpay). Enable `directTransfers` to pay from your balance instead.",
      "final"
    )
  }

  /**
   * Takes money back from a seller after a refund: a reversal of the payout's
   * transfer. Like transfers, reversals have no idempotency key, so an existing
   * reversal tagged with the same key is returned instead of reversing twice.
   *
   * @param input - The payout (its `id` is the `trf_...` id), amount and metadata.
   * @returns The reversal, `paid` (Razorpay creates reversals synchronously).
   * @throws {@link RoutePayoutError} `refused` when Razorpay rejects it (e.g. the
   *   seller's balance is too low).
   */
  async reversePayout(input: PayoutReverseInput): Promise<PayoutOutput> {
    const currency = input.currency_code.toUpperCase()
    const amount = toSubunits(MathBN.convert(input.amount).toNumber(), currency)
    const transferId = input.payout.id
    const idempotencyKey =
      input.context?.idempotency_key ?? input.metadata?.payout_reversal_id ?? ""
    const notes: Record<string, string> = {
      ...(input.metadata?.payout_id
        ? { mercur_payout_id: input.metadata.payout_id }
        : {}),
      ...(input.metadata?.payout_reversal_id
        ? { mercur_payout_reversal_id: input.metadata.payout_reversal_id }
        : {}),
      ...(input.metadata?.refund_id
        ? { refund_id: input.metadata.refund_id }
        : {}),
      ...(idempotencyKey
        ? { idempotency_key: idempotencyKey.slice(0, 256) }
        : {}),
    }
    const client = await this.client_()

    const existing = (
      await this.call_(() => client.listReversals(transferId))
    ).find(
      (r) =>
        idempotencyKey &&
        noteValue_(r.notes, "idempotency_key") === notes.idempotency_key
    )
    const reversal =
      existing ??
      (await this.call_(
        () => client.createReversal(transferId, { amount, notes }),
        true
      ))
    return {
      id: reversal.id,
      status: "paid",
      data: {
        reversal_id: reversal.id,
        transfer_id: transferId,
        amount: reversal.amount,
      },
    }
  }

  // ---- webhooks -------------------------------------------------------------------

  /**
   * Turns a Route webhook into a Mercur payout action, after verifying
   * `X-Razorpay-Signature` against the raw body with the webhook secret.
   *
   * - `transfer.processed` → `payout.paid`
   * - `transfer.failed` → `payout.failed`
   * - `product.route.activated` → `account.activated`
   * - `product.route.needs_clarification` → `account.restricted`
   * - `product.route.under_review`, `account.*` → `account.updated`
   *
   * @param payload - Parsed body, raw body and headers from `/hooks/payout`.
   * @returns The action; `not_supported` for unsigned, unknown or foreign events.
   */
  async getWebhookActionAndData(
    payload: PayoutWebhookInput
  ): Promise<PayoutWebhookResult> {
    const options = await this.options()
    const secret = options.webhookSecret
    const signature = headerValue_(payload.headers, "x-razorpay-signature")
    if (
      !secret ||
      !payload.rawData ||
      !verifyWebhookSignature(payload.rawData, signature, secret)
    ) {
      this.logger_?.warn?.(
        secret
          ? "Razorpay Route: webhook signature check failed; ignoring it."
          : "Razorpay Route: webhook received but no webhook secret is configured; ignoring it."
      )
      return { action: "not_supported" }
    }

    const body = payload.data as {
      event?: string
      account_id?: string
      payload?: {
        transfer?: { entity?: RouteTransfer }
        merchant_product?: { entity?: { account_id?: string } }
      }
    }
    const event = body.event ?? ""

    if (event === "transfer.processed" || event === "transfer.failed") {
      const transfer = body.payload?.transfer?.entity
      const payoutId = noteValue_(transfer?.notes, "mercur_payout_id")
      if (!transfer || !payoutId) {
        return { action: "not_supported" }
      }
      return event === "transfer.processed"
        ? {
            action: "payout.paid",
            data: { id: transfer.id, payout_id: payoutId },
          }
        : {
            action: "payout.failed",
            data: {
              id: transfer.id,
              payout_id: payoutId,
              status_reason: transfer.error?.description ?? "transfer_failed",
            },
          }
    }

    const accountId =
      body.account_id ?? body.payload?.merchant_product?.entity?.account_id
    if (!accountId) {
      return { action: "not_supported" }
    }
    if (event === "product.route.activated") {
      return { action: "account.activated", data: { id: accountId } }
    }
    if (event === "product.route.needs_clarification") {
      return { action: "account.restricted", data: { id: accountId } }
    }
    if (
      event === "product.route.under_review" ||
      event.startsWith("account.")
    ) {
      return { action: "account.updated", data: { id: accountId } }
    }
    return { action: "not_supported" }
  }

  // ---- helpers --------------------------------------------------------------------

  /**
   * Returns the effective options: static options with runtime config (keys saved
   * in the admin) applied. Public so app code can reuse the same credentials.
   *
   * @returns Merged options.
   */
  async options(): Promise<RazorpayRouteOptions> {
    if (!this.options_.runtimeConfig && !hasRazorpayConfigResolver()) {
      return this.options_
    }
    try {
      return {
        ...this.options_,
        ...mergeRazorpayOptions(
          this.options_,
          await getRazorpayRuntimeConfig()
        ),
      }
    } catch (error) {
      this.logger_?.warn?.(
        `Razorpay Route: could not load runtime configuration, using static options: ${(error as Error).message}`
      )
      return this.options_
    }
  }

  /**
   * Builds a Route client from the effective keys.
   *
   * @returns The client.
   * @throws Error when no keys are configured.
   */
  protected async client_(): Promise<RazorpayRouteClient> {
    const o = await this.options()
    if (!o.keyId || !o.keySecret) {
      throw new RoutePayoutError(
        "Razorpay is not configured: add the key id and key secret in Settings → Razorpay.",
        "refused"
      )
    }
    return new RazorpayRouteClient({
      keyId: o.keyId,
      keySecret: o.keySecret,
      baseUrl: o.baseUrl,
      timeoutMs: o.timeoutMs,
    })
  }

  /**
   * Makes a direct transfer from the merchant balance (needs Razorpay enablement).
   *
   * @param client - Route client.
   * @param accountId - Recipient `acc_...`.
   * @param amount - Sub-units.
   * @param currency - `INR`.
   * @param notes - Transfer notes.
   * @param idempotencyKey - Mercur's key, shortened to Razorpay's 36-character limit.
   * @returns The payout output.
   * @throws {@link RoutePayoutError} `refused` when Razorpay rejects it.
   */
  protected async directTransfer_(
    client: RazorpayRouteClient,
    accountId: string,
    amount: number,
    currency: string,
    notes: Record<string, string>,
    idempotencyKey: string
  ): Promise<PayoutOutput> {
    const key =
      idempotencyKey.replace(/[^A-Za-z0-9_\- ]/g, "_").slice(-36) || undefined
    const transfer = await this.call_(
      () =>
        client.createDirectTransfer(
          { account: accountId, amount, currency, notes },
          key
        ),
      true
    )
    return this.payoutOutput_(transfer, undefined)
  }

  /**
   * Maps a transfer to Mercur's payout output.
   *
   * @param transfer - The Razorpay transfer.
   * @param paymentId - Source payment, if any.
   * @returns `paid` for processed transfers, `processing` otherwise.
   * @throws {@link RoutePayoutError} `refused` for failed transfers.
   */
  protected payoutOutput_(
    transfer: RouteTransfer,
    paymentId: string | undefined
  ): PayoutOutput {
    if (transfer.status === "failed") {
      throw new RoutePayoutError(
        `Razorpay transfer ${transfer.id} failed: ${transfer.error?.description ?? "unknown reason"}`,
        "refused"
      )
    }
    return {
      id: transfer.id,
      status: transfer.status === "processed" ? "paid" : "processing",
      data: {
        transfer_id: transfer.id,
        payment_id: paymentId ?? null,
        recipient: transfer.recipient,
        amount: transfer.amount,
        transfer_status: transfer.status,
      },
    }
  }

  /**
   * Maps a Route account and product to Mercur's account output.
   *
   * - Suspended account or product → `rejected` (disabled reason `rejected.suspended`).
   * - No bank account submitted yet → `pending`.
   * - Product `activated` → `active`, payouts enabled.
   * - Otherwise (needs clarification, under review) → `restricted`.
   *
   * @param account - The linked account.
   * @param product - Its Route product, if requested.
   * @param data - Data to store on Mercur's account.
   * @returns The account output.
   */
  protected accountOutput_(
    account: RouteAccount,
    product: RouteProduct | undefined,
    data: RouteAccountData
  ): PayoutAccountOutput {
    const activation = product?.activation_status ?? data.activation_status
    const suspended =
      account.status === "suspended" || activation === "suspended"
    const activated = activation === "activated" && !suspended
    const detailsSubmitted = !!data.bank && !!data.product_id
    const requirements = product?.requirements ?? []

    const status = suspended
      ? "rejected"
      : !detailsSubmitted
        ? "pending"
        : activated
          ? "active"
          : "restricted"
    const disabledReason = suspended
      ? "rejected.suspended"
      : activated
        ? null
        : activation === "needs_clarification"
          ? "requirements.needs_clarification"
          : detailsSubmitted
            ? "requirements.pending_verification"
            : "requirements.details_missing"

    return {
      id: account.id,
      status,
      payouts_enabled: activated,
      charges_enabled: activated,
      details_submitted: detailsSubmitted,
      disabled_reason: disabledReason,
      requirements: {
        // Each requirement names the field Razorpay needs, e.g. "settlements.ifsc_code".
        currently_due: requirements
          .map((r) => r.field_reference ?? r.reason_code ?? "unknown")
          .filter(Boolean),
        past_due: [],
        pending_verification:
          activation === "under_review" ? ["route.under_review"] : [],
      },
      data: {
        ...data,
        account_status: account.status ?? null,
        requirements: requirements.map((r) => ({
          field: r.field_reference ?? null,
          reason: r.reason_code ?? null,
          description: r.description ?? null,
        })),
      },
    }
  }

  /**
   * Runs a Razorpay call, turning Razorpay's 4xx rejections into `refused`
   * errors when asked (the request created nothing, so a retry needs a new key).
   *
   * @param fn - The call.
   * @param refuseOnClientError - Map 4xx to {@link RoutePayoutError} `refused`.
   * @returns The call's result.
   */
  protected async call_<T>(
    fn: () => Promise<T>,
    refuseOnClientError = false
  ): Promise<T> {
    try {
      return await fn()
    } catch (error) {
      if (refuseOnClientError) {
        throw this.payoutError_(error)
      }
      throw error
    }
  }

  /**
   * Classifies a transfer/reversal failure for Mercur.
   *
   * @param error - What was thrown.
   * @returns `refused` for Razorpay 4xx (nothing was created); the original
   *   error otherwise (unknown outcome, Mercur retries with the same key).
   */
  protected payoutError_(error: unknown): Error {
    if (error instanceof RoutePayoutError) return error
    if (isRazorpayClientError_(error)) {
      return new RoutePayoutError((error as Error).message, "refused")
    }
    return error instanceof Error ? error : new Error(String(error))
  }
}

/**
 * Detects raw KYC (PAN or a full bank account number) in data that is about to
 * be stored by Mercur.
 *
 * @param data - The `data` passed to `createAccount`.
 * @returns `true` when sensitive fields are present.
 */
function containsSensitiveKyc_(data: Record<string, unknown>): boolean {
  const stakeholder = data.stakeholder as Record<string, unknown> | undefined
  const bank = data.bank as Record<string, unknown> | undefined
  return !!(data.business_pan || stakeholder?.pan || bank?.account_number)
}

/**
 * Tells whether an error is a Razorpay 4xx rejection.
 *
 * @param error - What was thrown.
 * @returns `true` for {@link RazorpayError} with a 4xx status.
 */
function isRazorpayClientError_(error: unknown): boolean {
  return (
    error instanceof RazorpayError && error.status >= 400 && error.status < 500
  )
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
 * Reads a note; Razorpay returns `[]` instead of `{}` when there are none.
 *
 * @param notes - The notes field.
 * @param key - Note name.
 * @returns The value, or `undefined`.
 */
function noteValue_(notes: unknown, key: string): string | undefined {
  if (!notes || typeof notes !== "object" || Array.isArray(notes))
    return undefined
  return stringOrUndefined_((notes as Record<string, unknown>)[key])
}

/**
 * Reads a header case-insensitively.
 *
 * @param headers - Request headers.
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
