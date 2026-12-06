/**
 * Tests for the payment provider: each Medusa payment operation, the requests it
 * sends to Razorpay and the status it reports back.
 */
import crypto from "crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MedusaError } from "@medusajs/framework/utils"

import {
  clearRazorpayConfigResolver,
  setRazorpayConfigResolver,
} from "../lib/runtime"
import { RazorpayPaymentProviderService } from "../providers/razorpay/service"
import type { RazorpayOptions } from "../lib/types"
import { KEYS, SESSION, logger, mockRazorpay, payment } from "./helpers"

/**
 * Creates a provider the way Medusa would.
 *
 * @param options - Provider options; static test keys by default.
 * @returns The provider.
 */
const make = (options: RazorpayOptions = { ...KEYS, merchantName: "Shop" }) =>
  new RazorpayPaymentProviderService({ logger }, options)

/** An empty order-payments list. */
const NO_PAYMENTS = { body: { entity: "collection", count: 0, items: [] } }

/**
 * Builds an order-payments list reply.
 *
 * @param items - Payments on the order.
 * @returns The reply for `GET /v1/orders/order_1/payments`.
 */
const paymentsReply = (...items: unknown[]) => ({
  body: { entity: "collection", count: items.length, items },
})

// The resolver is process-global and fetch is stubbed: reset both.
afterEach(() => {
  clearRazorpayConfigResolver()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("validateOptions", () => {
  // Without runtime config, both keys are required at startup.
  it("requires keys unless runtimeConfig is on", () => {
    expect(() => RazorpayPaymentProviderService.validateOptions({})).toThrow(
      /keyId/
    )
    expect(() =>
      RazorpayPaymentProviderService.validateOptions({ runtimeConfig: true })
    ).not.toThrow()
  })
})

describe("initiatePayment", () => {
  // Creates an order in paise with the session id in notes, and returns public data only.
  it("creates a Razorpay order and returns Checkout data without secrets", async () => {
    const { calls } = mockRazorpay({
      "POST /v1/orders": (call) => ({
        body: {
          id: "order_1",
          entity: "order",
          status: "created",
          ...call.body,
        },
      }),
    })
    const result = await make().initiatePayment({
      amount: 499.5,
      currency_code: "inr",
      data: { session_id: "payses_1" },
    })

    expect(calls[0]!.body).toEqual({
      amount: 49950,
      currency: "INR",
      notes: { session_id: "payses_1" },
    })
    expect(result.id).toBe("order_1")
    expect(result.data).toEqual({
      razorpay_order_id: "order_1",
      amount: 49950,
      currency: "INR",
      key_id: KEYS.keyId,
      merchant_name: "Shop",
      session_id: "payses_1",
    })
    expect(JSON.stringify(result.data)).not.toContain(KEYS.keySecret)
  })

  // Razorpay's validation message reaches the caller as INVALID_DATA.
  it("surfaces Razorpay errors as MedusaError", async () => {
    mockRazorpay({
      "POST /v1/orders": {
        status: 400,
        body: {
          error: {
            code: "BAD_REQUEST_ERROR",
            description: "The amount must be at least INR 1.00",
          },
        },
      },
    })
    const err = (await make()
      .initiatePayment({ amount: 0.5, currency_code: "inr" })
      .catch((e: unknown) => e)) as MedusaError
    expect(err).toBeInstanceOf(MedusaError)
    expect(err.type).toBe(MedusaError.Types.INVALID_DATA)
    expect(err.message).toContain("at least INR 1.00")
  })

  // No keys at all gives a clear "not configured" error.
  it("explains when Razorpay is not configured", async () => {
    await expect(
      make({ runtimeConfig: true }).initiatePayment({
        amount: 10,
        currency_code: "inr",
      })
    ).rejects.toThrow(/Settings → Razorpay/)
  })
})

describe("updatePayment", () => {
  // Same amount and currency: the existing order is kept.
  it("keeps the order when nothing changed", async () => {
    const { fn } = mockRazorpay({})
    const result = await make().updatePayment({
      amount: 499.5,
      currency_code: "inr",
      data: SESSION,
    })
    expect(result.data).toEqual(SESSION)
    expect(fn).not.toHaveBeenCalled()
  })

  // A new amount needs a new order, since Razorpay orders can't change amount.
  it("creates a new order when the amount changes", async () => {
    const { calls } = mockRazorpay({
      "POST /v1/orders": (call) => ({ body: { id: "order_2", ...call.body } }),
    })
    const result = await make().updatePayment({
      amount: 600,
      currency_code: "inr",
      data: SESSION,
    })
    expect(calls[0]!.body?.amount).toBe(60000)
    expect(result.data?.razorpay_order_id).toBe("order_2")
    expect(result.data?.session_id).toBe("payses_1")
  })
})

describe("authorizePayment", () => {
  // An authorized payment on the order means "authorized".
  it("authorizes when Razorpay has an authorized payment", async () => {
    mockRazorpay({
      "GET /v1/orders/order_1/payments": paymentsReply(payment()),
    })
    const result = await make().authorizePayment({ data: SESSION })
    expect(result.status).toBe("authorized")
    expect(result.data).toMatchObject({
      razorpay_payment_id: "pay_1",
      razorpay_payment_status: "authorized",
    })
  })

  // Auto-captured payments report "captured" directly.
  it("reports captured when Razorpay already captured it", async () => {
    mockRazorpay({
      "GET /v1/orders/order_1/payments": paymentsReply(
        payment({ id: "pay_0", status: "failed" }),
        payment({ status: "captured", captured: true })
      ),
    })
    const result = await make().authorizePayment({ data: SESSION })
    expect(result.status).toBe("captured")
  })

  // No successful payment (e.g. only failures) keeps the session pending.
  it("stays pending without a successful payment", async () => {
    mockRazorpay({
      "GET /v1/orders/order_1/payments": paymentsReply(
        payment({ status: "failed" })
      ),
    })
    expect((await make().authorizePayment({ data: SESSION })).status).toBe(
      "pending"
    )
  })

  // A payment for a different amount is refused.
  it("refuses a payment whose amount doesn't match", async () => {
    mockRazorpay({
      "GET /v1/orders/order_1/payments": paymentsReply(
        payment({ amount: 100 })
      ),
    })
    await expect(make().authorizePayment({ data: SESSION })).rejects.toThrow(
      /expects 49950 INR/
    )
  })
})

describe("capturePayment", () => {
  // Already captured by Razorpay: nothing is sent.
  it("does nothing when Razorpay auto-captured", async () => {
    const { calls } = mockRazorpay({
      "GET /v1/payments/pay_1": {
        body: payment({ status: "captured", captured: true }),
      },
    })
    const result = await make().capturePayment({
      data: { ...SESSION, razorpay_payment_id: "pay_1" },
    })
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /v1/payments/pay_1",
    ])
    expect(result.data?.razorpay_payment_status).toBe("captured")
  })

  // Authorized: captures the full amount in the payment's currency.
  it("captures an authorized payment", async () => {
    const { calls } = mockRazorpay({
      "GET /v1/orders/order_1/payments": paymentsReply(payment()),
      "POST /v1/payments/pay_1/capture": {
        body: payment({ status: "captured", captured: true }),
      },
    })
    const result = await make().capturePayment({ data: SESSION })
    expect(calls[1]!.body).toEqual({ amount: 49950, currency: "INR" })
    expect(result.data?.razorpay_payment_status).toBe("captured")
  })
})

describe("refundPayment", () => {
  // Partial refund in paise, with a cleaned-up idempotency key and the refund recorded.
  it("refunds part of a payment", async () => {
    const { calls } = mockRazorpay({
      "GET /v1/payments/pay_1": {
        body: payment({ status: "captured", captured: true }),
      },
      "POST /v1/payments/pay_1/refund": (call) => ({
        body: { id: "rfnd_1", amount: call.body?.amount, status: "processed" },
      }),
    })
    const result = await make().refundPayment({
      amount: 100,
      data: { ...SESSION, razorpay_payment_id: "pay_1" },
      context: { idempotency_key: "idem:key" },
    })
    expect(calls[1]!.body).toEqual({
      amount: 10000,
      notes: { session_id: "payses_1" },
    })
    expect(calls[1]!.headers["x-refund-idempotency"]).toBe("idem_key__")
    expect(result.data?.refunds).toEqual([
      { id: "rfnd_1", amount: 10000, status: "processed" },
    ])
  })
})

describe("cancelPayment and deletePayment", () => {
  // Neither calls Razorpay: there's no void API and orders can't be deleted.
  it("make no API calls", async () => {
    const { fn } = mockRazorpay({})
    await make().cancelPayment({
      data: {
        ...SESSION,
        razorpay_payment_id: "pay_1",
        razorpay_payment_status: "authorized",
      },
    })
    await make().deletePayment({ data: SESSION })
    expect(fn).not.toHaveBeenCalled()
  })
})

describe("getWebhookActionAndData", () => {
  /**
   * Builds a signed webhook payload the way Medusa passes it to providers.
   *
   * @param event - Event name.
   * @param entity - Payment entity overrides.
   * @param secret - Secret to sign with.
   * @returns `{ data, rawData, headers }`.
   */
  const webhook = (
    event: string,
    entity: Record<string, unknown>,
    secret = KEYS.webhookSecret
  ) => {
    const body = {
      entity: "event",
      event,
      payload: { payment: { entity: payment(entity) } },
    }
    const raw = JSON.stringify(body)
    return {
      data: body,
      rawData: Buffer.from(raw),
      headers: {
        "x-razorpay-signature": crypto
          .createHmac("sha256", secret)
          .update(raw)
          .digest("hex"),
      },
    }
  }

  // A signed capture event maps to "captured" with the session id and major-unit amount.
  it("maps a signed payment.captured event", async () => {
    mockRazorpay({})
    const result = await make().getWebhookActionAndData(
      webhook("payment.captured", {
        notes: { session_id: "payses_1" },
        status: "captured",
      })
    )
    expect(result).toEqual({
      action: "captured",
      data: { session_id: "payses_1", amount: 499.5 },
    })
  })

  // Without notes on the payment, the session id comes from the order's notes.
  it("finds the session through the order when the payment has no notes", async () => {
    mockRazorpay({
      "GET /v1/orders/order_1": {
        body: { id: "order_1", notes: { session_id: "payses_9" } },
      },
    })
    const result = await make().getWebhookActionAndData(
      webhook("payment.authorized", {})
    )
    expect(result).toMatchObject({
      action: "authorized",
      data: { session_id: "payses_9" },
    })
  })

  // A wrong signature is ignored, never acted on.
  it("ignores events with a bad signature", async () => {
    const result = await make().getWebhookActionAndData(
      webhook(
        "payment.captured",
        { notes: { session_id: "payses_1" } },
        "wrong-secret"
      )
    )
    expect(result.action).toBe("not_supported")
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("signature")
    )
  })

  // Events we don't handle (e.g. refunds) are not_supported.
  it("ignores unrelated events", async () => {
    const result = await make().getWebhookActionAndData(
      webhook("payment.dispute.created", { notes: { session_id: "payses_1" } })
    )
    expect(result.action).toBe("not_supported")
  })
})

describe("runtime configuration", () => {
  // Keys saved in the admin (via the resolver) are used when static ones are missing.
  it("uses keys from the resolver", async () => {
    const { calls } = mockRazorpay({
      "POST /v1/orders": (call) => ({ body: { id: "order_1", ...call.body } }),
    })
    setRazorpayConfigResolver(() => ({
      keyId: "rzp_test_DB",
      keySecret: "db_secret",
    }))
    const result = await make({ runtimeConfig: true }).initiatePayment({
      amount: 10,
      currency_code: "inr",
    })
    expect(calls[0]!.headers.authorization).toBe(
      `Basic ${Buffer.from("rzp_test_DB:db_secret").toString("base64")}`
    )
    expect(result.data?.key_id).toBe("rzp_test_DB")
  })

  // Turned off in the admin: payments can't start even with env keys.
  it("honours enabled: false", async () => {
    setRazorpayConfigResolver(() => ({ enabled: false }))
    await expect(
      make({ ...KEYS, runtimeConfig: true }).initiatePayment({
        amount: 10,
        currency_code: "inr",
      })
    ).rejects.toThrow(/not configured/)
  })
})
