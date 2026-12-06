/**
 * Public types of the package. There are two groups:
 * - Provider options, as written in `medusa-config.ts`.
 * - Razorpay API entities, named after Razorpay's own fields.
 */

/** Options of the Razorpay payment provider, set in `medusa-config.ts`. */
export interface RazorpayOptions {
  /** API key id, e.g. `rzp_test_...` or `rzp_live_...`. Public; also sent to the storefront. */
  keyId?: string
  /** API key secret. Server-only; never sent to the storefront or logged. */
  keySecret?: string
  /** Secret configured on the Razorpay webhook, used to verify `X-Razorpay-Signature`. */
  webhookSecret?: string
  /** Business name shown in Razorpay Checkout. Passed to the storefront in session data. */
  merchantName?: string
  /**
   * Allow credentials to arrive at runtime through `setRazorpayConfigResolver`
   * (e.g. keys an operator saves in the admin). Static keys then become optional
   * at startup and are checked when a payment starts.
   */
  runtimeConfig?: boolean
  /** API origin override, for proxies or mock servers in tests. Default `https://api.razorpay.com`. */
  baseUrl?: string
  /** Request timeout in milliseconds. Default 15000. */
  timeoutMs?: number
}

/** Credentials and settings the provider needs to call Razorpay. */
export interface RazorpayCredentials {
  keyId: string
  keySecret: string
  webhookSecret?: string
  merchantName?: string
}

/** Razorpay order states. `paid` means a payment on it was captured. */
export type RazorpayOrderStatus = "created" | "attempted" | "paid"

/** Razorpay payment states. */
export type RazorpayPaymentStatus =
  "created" | "authorized" | "captured" | "refunded" | "failed"

/** Notes: up to 15 string key-value pairs attached to an entity. */
export type RazorpayNotes = Record<string, string>

/** Body of `POST /v1/orders`. */
export interface RazorpayCreateOrderRequest {
  /** Amount in the currency's smallest sub-unit (e.g. paise). */
  amount: number
  /** ISO 4217 code, upper case. */
  currency: string
  /** Your reference, at most 40 characters and unique. */
  receipt?: string
  notes?: RazorpayNotes
}

/** A Razorpay order (`order_...`). */
export interface RazorpayOrder {
  id: string
  entity: "order"
  amount: number
  amount_paid: number
  amount_due: number
  currency: string
  receipt?: string | null
  status: RazorpayOrderStatus
  attempts: number
  notes?: RazorpayNotes | unknown[]
  created_at: number
}

/** A Razorpay payment (`pay_...`). */
export interface RazorpayPayment {
  id: string
  entity: "payment"
  amount: number
  currency: string
  status: RazorpayPaymentStatus
  order_id?: string | null
  method?: string
  captured: boolean
  amount_refunded: number
  refund_status?: "partial" | "full" | null
  notes?: RazorpayNotes | unknown[]
  error_code?: string | null
  error_description?: string | null
  created_at: number
}

/** A Razorpay refund (`rfnd_...`). */
export interface RazorpayRefund {
  id: string
  entity: "refund"
  amount: number
  currency: string
  payment_id: string
  status: "pending" | "processed" | "failed"
  notes?: RazorpayNotes | unknown[]
  created_at: number
}

/** A list response, e.g. from `GET /v1/orders/{id}/payments`. */
export interface RazorpayCollection<T> {
  entity: "collection"
  count: number
  items: T[]
}

/** Body of a Razorpay webhook (the parts this provider reads). */
export interface RazorpayWebhookEvent {
  entity: "event"
  event: string
  contains?: string[]
  payload?: {
    payment?: { entity?: RazorpayPayment }
    order?: { entity?: RazorpayOrder }
    refund?: { entity?: RazorpayRefund }
  }
  created_at?: number
}

/**
 * What the provider stores in the Medusa payment session's `data`. The storefront
 * can read this, so it holds only public values (no secrets).
 */
export interface RazorpaySessionData extends Record<string, unknown> {
  /** Razorpay order the customer pays in Checkout. */
  razorpay_order_id: string
  /** Order amount in the smallest sub-unit, as Checkout expects. */
  amount: number
  /** ISO 4217 code, upper case. */
  currency: string
  /** Public key id for Checkout. */
  key_id: string
  /** Business name for Checkout. */
  merchant_name?: string
  /** Medusa payment session id, also stored in the Razorpay order's notes. */
  session_id?: string
  /** Set once a payment on the order is found. */
  razorpay_payment_id?: string
  /** Last known Razorpay payment status. */
  razorpay_payment_status?: RazorpayPaymentStatus
  /** Refunds created through Medusa. */
  refunds?: Array<{ id: string; amount: number; status: string }>
}
