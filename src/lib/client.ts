/**
 * A small typed HTTP client for the Razorpay REST API, covering what a payment
 * provider needs: orders, payments, capture and refunds. It only depends on the
 * global `fetch` (Node 18+).
 */
import type {
  RazorpayCollection,
  RazorpayCreateOrderRequest,
  RazorpayNotes,
  RazorpayOrder,
  RazorpayPayment,
  RazorpayRefund,
} from "./types"

/** Default API origin. Every path below is under `/v1`. */
export const RAZORPAY_API_ORIGIN = "https://api.razorpay.com"

/**
 * A failed Razorpay call. Fields mirror Razorpay's error body
 * (`{ error: { code, description, field, source, step, reason } }`).
 */
export class RazorpayError extends Error {
  /** HTTP status, or 0 when no response arrived (network error or timeout). */
  readonly status: number
  /** Razorpay error code, e.g. `BAD_REQUEST_ERROR`. */
  readonly code?: string
  /** Request field the error is about, when Razorpay names one. */
  readonly field?: string
  /** Machine-readable reason, e.g. `payment_failed`. */
  readonly reason?: string

  /**
   * Builds the error.
   *
   * @param init - Message, status and optional Razorpay fields; `cause` keeps the original exception.
   */
  constructor(init: {
    message: string
    status: number
    code?: string
    field?: string
    reason?: string
    cause?: unknown
  }) {
    super(
      init.message,
      init.cause === undefined ? undefined : { cause: init.cause }
    )
    this.name = "RazorpayError"
    this.status = init.status
    this.code = init.code
    this.field = init.field
    this.reason = init.reason
  }
}

/** Connection settings for {@link RazorpayClient}. */
export interface RazorpayClientConfig {
  keyId: string
  keySecret: string
  /** API origin; default {@link RAZORPAY_API_ORIGIN}. */
  baseUrl?: string
  /** Request timeout; default 15000 ms. */
  timeoutMs?: number
  /** Custom fetch (tests, proxies); defaults to the global fetch. */
  fetch?: typeof fetch
}

/**
 * Typed Razorpay API client. Authenticates every request with HTTP Basic
 * (`key_id:key_secret`). Requests are never retried automatically: Razorpay
 * orders and refunds are not idempotent without extra keys, so a blind retry
 * could duplicate them.
 */
export class RazorpayClient {
  /** API origin without a trailing slash. */
  readonly baseUrl: string
  /** Precomputed `Basic ...` header value. Never logged. */
  protected readonly authorization_: string
  /** Request timeout in milliseconds. */
  protected readonly timeoutMs_: number
  /** The fetch function used for every request. */
  protected readonly fetch_: typeof fetch

  /**
   * Creates a client.
   *
   * @param config - Keys, origin, timeout and optional fetch.
   * @throws Error when the keys are missing or there is no fetch.
   */
  constructor(config: RazorpayClientConfig) {
    if (!config.keyId || !config.keySecret) {
      throw new Error("Razorpay key id and key secret are required.")
    }
    this.baseUrl = (config.baseUrl ?? RAZORPAY_API_ORIGIN).replace(/\/+$/, "")
    this.authorization_ = `Basic ${Buffer.from(
      `${config.keyId}:${config.keySecret}`
    ).toString("base64")}`
    this.timeoutMs_ = config.timeoutMs ?? 15_000
    const fetchImpl = config.fetch ?? globalThis.fetch
    if (typeof fetchImpl !== "function") {
      throw new Error(
        "Razorpay client needs a global fetch (Node 18+) or a `fetch` option."
      )
    }
    this.fetch_ = fetchImpl
  }

  /**
   * Creates an order (`POST /v1/orders`). Checkout collects payment against it.
   *
   * @param body - Amount in sub-units, currency, optional receipt and notes.
   * @returns The new order (status `created`).
   * @throws {@link RazorpayError} when Razorpay rejects the request.
   */
  createOrder(body: RazorpayCreateOrderRequest): Promise<RazorpayOrder> {
    return this.request_("POST", "/v1/orders", body)
  }

  /**
   * Fetches an order (`GET /v1/orders/{id}`).
   *
   * @param orderId - `order_...` id.
   * @returns The order, including `status`, `amount_paid` and `notes`.
   * @throws {@link RazorpayError} when the order is unknown.
   */
  fetchOrder(orderId: string): Promise<RazorpayOrder> {
    return this.request_("GET", `/v1/orders/${encodeURIComponent(orderId)}`)
  }

  /**
   * Lists the authorized and failed payments made against an order
   * (`GET /v1/orders/{id}/payments`).
   *
   * @param orderId - `order_...` id.
   * @returns The order's payments, newest first as Razorpay returns them.
   * @throws {@link RazorpayError} when the order is unknown.
   */
  async listOrderPayments(orderId: string): Promise<RazorpayPayment[]> {
    const page = await this.request_<RazorpayCollection<RazorpayPayment>>(
      "GET",
      `/v1/orders/${encodeURIComponent(orderId)}/payments`
    )
    return page.items ?? []
  }

  /**
   * Fetches a payment (`GET /v1/payments/{id}`).
   *
   * @param paymentId - `pay_...` id.
   * @returns The payment, including `status` and `amount_refunded`.
   * @throws {@link RazorpayError} when the payment is unknown.
   */
  fetchPayment(paymentId: string): Promise<RazorpayPayment> {
    return this.request_("GET", `/v1/payments/${encodeURIComponent(paymentId)}`)
  }

  /**
   * Captures an authorized payment (`POST /v1/payments/{id}/capture`).
   * Razorpay requires the full authorized amount and the same currency.
   *
   * @param paymentId - `pay_...` id.
   * @param amount - Amount in sub-units; must equal the authorized amount.
   * @param currency - The payment's currency.
   * @returns The captured payment.
   * @throws {@link RazorpayError} when the payment isn't `authorized` or the amount differs.
   */
  capturePayment(
    paymentId: string,
    amount: number,
    currency: string
  ): Promise<RazorpayPayment> {
    return this.request_(
      "POST",
      `/v1/payments/${encodeURIComponent(paymentId)}/capture`,
      { amount, currency }
    )
  }

  /**
   * Refunds a captured payment, fully or partly (`POST /v1/payments/{id}/refund`).
   *
   * @param paymentId - `pay_...` id.
   * @param body - `amount` in sub-units (omit for a full refund) and optional notes.
   * @param idempotencyKey - Sent as `X-Refund-Idempotency` so a repeated call
   *   doesn't refund twice. Razorpay requires at least 10 characters (letters,
   *   digits, `-`, `_`).
   * @returns The refund (status `pending` or `processed`).
   * @throws {@link RazorpayError} when the payment isn't captured or the amount is too large.
   */
  refundPayment(
    paymentId: string,
    body: { amount?: number; notes?: RazorpayNotes },
    idempotencyKey?: string
  ): Promise<RazorpayRefund> {
    return this.request_(
      "POST",
      `/v1/payments/${encodeURIComponent(paymentId)}/refund`,
      body,
      idempotencyKey ? { "X-Refund-Idempotency": idempotencyKey } : undefined
    )
  }

  /**
   * Checks that the keys work by listing at most one order (`GET /v1/orders?count=1`).
   * Read-only; creates nothing.
   *
   * @returns Resolves when Razorpay accepts the keys.
   * @throws {@link RazorpayError} (usually 401) when it doesn't.
   */
  async verifyCredentials(): Promise<void> {
    await this.request_("GET", "/v1/orders?count=1")
  }

  /**
   * Performs one API call with Basic auth and a timeout, and turns error bodies
   * into {@link RazorpayError}.
   *
   * @param method - HTTP method.
   * @param path - Path including `/v1`.
   * @param body - JSON body for POST requests.
   * @param extraHeaders - Additional headers, e.g. the refund idempotency key.
   * @returns The parsed JSON response.
   * @throws {@link RazorpayError} on network errors, timeouts and error statuses.
   */
  protected async request_<T>(
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ): Promise<T> {
    let res: Response
    try {
      res = await this.fetch_(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: this.authorization_,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(extraHeaders ?? {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs_),
      })
    } catch (cause) {
      const timedOut =
        cause instanceof Error &&
        (cause.name === "TimeoutError" || cause.name === "AbortError")
      throw new RazorpayError({
        message: timedOut
          ? `Razorpay request timed out after ${this.timeoutMs_} ms (${method} ${path}).`
          : `Razorpay request failed before a response (${method} ${path}): ${
              cause instanceof Error ? cause.message : String(cause)
            }`,
        status: 0,
        cause,
      })
    }

    // Razorpay always answers with JSON; fall back to text for proxies and outages.
    const text = await res.text()
    let parsed: unknown = {}
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
    }
    if (res.ok) {
      return parsed as T
    }
    throw parseRazorpayError(res.status, parsed)
  }
}

/**
 * Turns a Razorpay error response into a {@link RazorpayError}.
 *
 * @param status - HTTP status.
 * @param body - Parsed body (`{ error: {...} }`), or raw text.
 * @returns The error, with a message like
 *   `Razorpay request failed (400 BAD_REQUEST_ERROR): The amount must be at least INR 1.00`.
 */
export function parseRazorpayError(
  status: number,
  body: unknown
): RazorpayError {
  const error =
    body && typeof body === "object" && "error" in body
      ? ((body as { error?: Record<string, unknown> }).error ?? {})
      : {}

  /**
   * Reads a string field of the error object.
   *
   * @param key - Field name.
   * @returns The value, or undefined when missing or not a non-empty string.
   */
  const str = (key: string) => {
    const v = error[key]
    return typeof v === "string" && v ? v : undefined
  }

  const code = str("code")
  const description =
    str("description") ??
    (typeof body === "string" && body ? body.slice(0, 200) : `HTTP ${status}`)
  return new RazorpayError({
    message: `Razorpay request failed (${status}${code ? ` ${code}` : ""}): ${description}`,
    status,
    code,
    field: str("field"),
    reason: str("reason"),
  })
}
