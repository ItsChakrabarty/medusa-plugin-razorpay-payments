/**
 * Tests for the pure helpers: currency conversion, signatures, error parsing,
 * the client's auth header and runtime-config merging.
 */
import crypto from "crypto"
import { afterEach, describe, expect, it, vi } from "vitest"

import { RazorpayClient, parseRazorpayError } from "../lib/client"
import { currencyExponent, fromSubunits, toSubunits } from "../lib/currency"
import { mergeRazorpayOptions } from "../lib/runtime"
import {
  verifyPaymentSignature,
  verifyWebhookSignature,
} from "../lib/signature"
import { KEYS, mockRazorpay } from "./helpers"

// Restore the real fetch after every test.
afterEach(() => {
  vi.unstubAllGlobals()
})

describe("currency", () => {
  // 2-, 0- and 3-decimal currencies follow Razorpay's table.
  it("knows the exponents", () => {
    expect(currencyExponent("inr")).toBe(2)
    expect(currencyExponent("JPY")).toBe(0)
    expect(currencyExponent("KWD")).toBe(3)
  })

  // Rounding avoids float errors, and 3-decimal amounts end in 0.
  it("converts to and from sub-units", () => {
    expect(toSubunits(499.5, "INR")).toBe(49950)
    expect(toSubunits(0.1 + 0.2, "INR")).toBe(30)
    expect(toSubunits(1200, "JPY")).toBe(1200)
    expect(toSubunits(99.991, "KWD")).toBe(99990)
    expect(fromSubunits(49950, "INR")).toBe(499.5)
    expect(fromSubunits(99990, "KWD")).toBe(99.99)
  })

  // Negative or non-numeric amounts are rejected before reaching Razorpay.
  it("rejects invalid amounts", () => {
    expect(() => toSubunits(-1, "INR")).toThrow()
    expect(() => toSubunits(Number.NaN, "INR")).toThrow()
  })
})

describe("signatures", () => {
  /**
   * Computes a hex HMAC-SHA256, the way Razorpay does.
   *
   * @param message - Signed content.
   * @param secret - Key.
   * @returns Hex digest.
   */
  const hmac = (message: string, secret: string) =>
    crypto.createHmac("sha256", secret).update(message).digest("hex")

  // Checkout signature: HMAC of "order_id|payment_id" with the key secret.
  it("verifies Checkout payment signatures", () => {
    const sig = hmac("order_1|pay_1", KEYS.keySecret)
    expect(
      verifyPaymentSignature("order_1", "pay_1", sig, KEYS.keySecret)
    ).toBe(true)
    expect(
      verifyPaymentSignature("order_2", "pay_1", sig, KEYS.keySecret)
    ).toBe(false)
    expect(
      verifyPaymentSignature("order_1", "pay_1", "bad", KEYS.keySecret)
    ).toBe(false)
  })

  // Webhook signature: HMAC of the exact raw body with the webhook secret.
  it("verifies webhook signatures over the raw body", () => {
    const raw = '{"event":"payment.captured"}'
    const sig = hmac(raw, KEYS.webhookSecret)
    expect(verifyWebhookSignature(raw, sig, KEYS.webhookSecret)).toBe(true)
    expect(
      verifyWebhookSignature(Buffer.from(raw), sig, KEYS.webhookSecret)
    ).toBe(true)
    expect(verifyWebhookSignature(raw + " ", sig, KEYS.webhookSecret)).toBe(
      false
    )
    expect(verifyWebhookSignature(raw, undefined, KEYS.webhookSecret)).toBe(
      false
    )
  })
})

describe("client", () => {
  // Basic auth uses key_id:key_secret; the path is under /v1.
  it("authenticates with Basic auth", async () => {
    const { calls } = mockRazorpay({
      "GET /v1/orders?count=1": {
        body: { entity: "collection", count: 0, items: [] },
      },
    })
    await new RazorpayClient(KEYS).verifyCredentials()
    const expected = `Basic ${Buffer.from(`${KEYS.keyId}:${KEYS.keySecret}`).toString("base64")}`
    expect(calls[0]!.headers.authorization).toBe(expected)
  })

  // Razorpay's error body becomes a readable message with the code.
  it("parses error bodies", () => {
    const err = parseRazorpayError(400, {
      error: {
        code: "BAD_REQUEST_ERROR",
        description: "The amount must be at least INR 1.00",
        field: "amount",
      },
    })
    expect(err.message).toBe(
      "Razorpay request failed (400 BAD_REQUEST_ERROR): The amount must be at least INR 1.00"
    )
    expect(err.field).toBe("amount")
  })

  // The refund idempotency key is sent as a header.
  it("sends the refund idempotency header", async () => {
    const { calls } = mockRazorpay({
      "POST /v1/payments/pay_1/refund": {
        body: { id: "rfnd_1", amount: 100, status: "processed" },
      },
    })
    await new RazorpayClient(KEYS).refundPayment(
      "pay_1",
      { amount: 100 },
      "refund-key-123"
    )
    expect(calls[0]!.headers["x-refund-idempotency"]).toBe("refund-key-123")
  })
})

describe("runtime config", () => {
  // Runtime values win, empty ones don't erase, and enabled:false clears the keys.
  it("merges over static options", () => {
    const base = {
      keyId: "env_id",
      keySecret: "env_secret",
      merchantName: "Env",
    }
    expect(
      mergeRazorpayOptions(base, { keyId: "db_id", keySecret: "" })
    ).toMatchObject({
      keyId: "db_id",
      keySecret: "env_secret",
      merchantName: "Env",
    })
    expect(mergeRazorpayOptions(base, { enabled: false })).toMatchObject({
      keyId: undefined,
      keySecret: undefined,
    })
  })
})
