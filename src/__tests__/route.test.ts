/**
 * Tests for Razorpay Route payouts: KYC validation, seller account onboarding,
 * transfers (with duplicate protection), reversals and webhooks.
 */
import crypto from "crypto"
import { afterEach, describe, expect, it, vi } from "vitest"

import { clearRazorpayConfigResolver } from "../lib/runtime"
import { RazorpayRouteClient } from "../lib/route/client"
import {
  openRouteLinkedAccount,
  validateRouteKyc,
} from "../lib/route/onboarding"
import {
  RazorpayRoutePayoutProvider,
  RoutePayoutError,
} from "../lib/route/provider"
import { KEYS, logger, mockRazorpay } from "./helpers"

/** Valid seller KYC as the vendor form sends it (test data, not a real person). */
const KYC = {
  legal_business_name: "Acme Handicrafts",
  business_type: "proprietorship",
  contact_name: "Asha Rao",
  email: "asha@acme.example",
  phone: "+91 98765 43210",
  address: {
    street1: "12 MG Road",
    city: "Bengaluru",
    state: "karnataka",
    postal_code: "560001",
  },
  stakeholder: { name: "Asha Rao", pan: "abcpd1234f" },
  bank: {
    account_number: "1234567890123",
    ifsc: "hdfc0001234",
    beneficiary_name: "Acme Handicrafts",
  },
}

/**
 * Creates a provider with static test keys.
 *
 * @param options - Extra options.
 * @returns The provider.
 */
const make = (options: Record<string, unknown> = {}) =>
  new RazorpayRoutePayoutProvider({ logger }, { ...KEYS, ...options })

/** A seller account reference as Mercur passes it after onboarding. */
const ACCOUNT = {
  id: "acc_1",
  data: {
    razorpay_account_id: "acc_1",
    product_id: "acc_prd_1",
    stakeholder_id: "sth_1",
  },
}

/**
 * Builds a transfer entity.
 *
 * @param overrides - Fields to change.
 * @returns A pending 42300-paise transfer to acc_1.
 */
const transfer = (overrides: Record<string, unknown> = {}) => ({
  id: "trf_1",
  entity: "transfer",
  status: "pending",
  source: "pay_1",
  recipient: "acc_1",
  amount: 42300,
  currency: "INR",
  notes: [],
  created_at: 1,
  ...overrides,
})

/** The payout input Mercur sends for a 423.00 INR payout of order_9. */
const PAYOUT = {
  account: ACCOUNT,
  amount: 423,
  currency_code: "inr",
  source_payment: { id: "pay_medusa_1", data: { id: "pay_1" } },
  metadata: { payout_id: "pout_1", order_id: "order_9" },
  context: { idempotency_key: "pout_1" },
}

// Fetch is stubbed per test and the resolver is process-global: reset both.
afterEach(() => {
  clearRazorpayConfigResolver()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("validateRouteKyc", () => {
  // Valid input is normalised: upper-case PAN/IFSC/state, phone digits without 91.
  it("normalises valid KYC", () => {
    const kyc = validateRouteKyc(KYC)
    expect(kyc.phone).toBe("9876543210")
    expect(kyc.stakeholder.pan).toBe("ABCPD1234F")
    expect(kyc.bank.ifsc).toBe("HDFC0001234")
    expect(kyc.address.state).toBe("KARNATAKA")
    expect(kyc.category).toBe("ecommerce")
  })

  // Every problem is reported at once, without echoing PAN or account numbers.
  it("lists all problems without echoing sensitive values", () => {
    let message = ""
    try {
      validateRouteKyc({
        ...KYC,
        stakeholder: { name: "A", pan: "BADPAN" },
        bank: { ...KYC.bank, ifsc: "XX" },
        address: { ...KYC.address, postal_code: "12" },
      })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toContain("stakeholder.pan")
    expect(message).toContain("bank.ifsc")
    expect(message).toContain("postal_code")
    expect(message).not.toContain("BADPAN")
  })
})

describe("openRouteLinkedAccount", () => {
  // The four onboarding calls run in order; the result holds only safe fields.
  it("opens a linked account, stakeholder, Route product and bank account", async () => {
    const { calls } = mockRazorpay({
      "POST /v2/accounts": { body: { id: "acc_1", status: "created" } },
      "POST /v2/accounts/acc_1/stakeholders": {
        body: { id: "sth_1", entity: "stakeholder" },
      },
      "POST /v2/accounts/acc_1/products": {
        body: {
          id: "acc_prd_1",
          product_name: "route",
          activation_status: "needs_clarification",
        },
      },
      "PATCH /v2/accounts/acc_1/products/acc_prd_1": {
        body: {
          id: "acc_prd_1",
          product_name: "route",
          activation_status: "activated",
          requirements: [],
        },
      },
    })
    const data = await openRouteLinkedAccount(
      new RazorpayRouteClient(KEYS),
      validateRouteKyc(KYC),
      { mercur_seller_id: "sel_1" }
    )

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v2/accounts",
      "POST /v2/accounts/acc_1/stakeholders",
      "POST /v2/accounts/acc_1/products",
      "PATCH /v2/accounts/acc_1/products/acc_prd_1",
    ])
    expect(calls[0]!.body).toMatchObject({
      type: "route",
      phone: "9876543210",
      business_type: "proprietorship",
      notes: { mercur_seller_id: "sel_1" },
      profile: {
        addresses: { registered: { country: "IN", state: "KARNATAKA" } },
      },
    })
    expect(calls[1]!.body).toEqual({
      name: "Asha Rao",
      email: "asha@acme.example",
      kyc: { pan: "ABCPD1234F" },
    })
    expect(calls[3]!.body).toEqual({
      settlements: {
        account_number: "1234567890123",
        ifsc_code: "HDFC0001234",
        beneficiary_name: "Acme Handicrafts",
      },
      tnc_accepted: true,
    })

    // Nothing sensitive in what gets stored.
    const stored = JSON.stringify(data)
    expect(stored).not.toContain("1234567890123")
    expect(stored).not.toContain("ABCPD1234F")
    expect(data).toMatchObject({
      razorpay_account_id: "acc_1",
      product_id: "acc_prd_1",
      stakeholder_id: "sth_1",
      activation_status: "activated",
      bank: {
        last4: "0123",
        ifsc: "HDFC0001234",
        beneficiary_name: "Acme Handicrafts",
      },
    })
  })

  // A failed later step keeps the account id, so the seller can finish instead of duplicating.
  it("keeps the account when a later step fails", async () => {
    mockRazorpay({
      "POST /v2/accounts": { body: { id: "acc_1", status: "created" } },
      "POST /v2/accounts/acc_1/stakeholders": { body: { id: "sth_1" } },
      "POST /v2/accounts/acc_1/products": {
        body: { id: "acc_prd_1", activation_status: "requested" },
      },
      "PATCH /v2/accounts/acc_1/products/acc_prd_1": {
        status: 400,
        body: {
          error: {
            code: "BAD_REQUEST_ERROR",
            description: "Invalid IFSC Code",
          },
        },
      },
    })
    const data = await openRouteLinkedAccount(
      new RazorpayRouteClient(KEYS),
      validateRouteKyc(KYC)
    )
    expect(data).toMatchObject({
      razorpay_account_id: "acc_1",
      pending_steps: ["bank"],
      last_error: expect.stringContaining("Invalid IFSC"),
    })
  })
})

describe("createAccount", () => {
  // It adopts an opened account and reports its current status from Razorpay.
  it("adopts an account opened with openRouteLinkedAccount", async () => {
    mockRazorpay({
      "GET /v2/accounts/acc_1": { body: { id: "acc_1", status: "created" } },
      "GET /v2/accounts/acc_1/products/acc_prd_1": {
        body: { id: "acc_prd_1", activation_status: "activated" },
      },
    })
    const result = await make().createAccount({
      data: {
        ...ACCOUNT.data,
        bank: { last4: "0123", ifsc: "HDFC0001234", beneficiary_name: "A" },
      },
    })
    expect(result).toMatchObject({
      id: "acc_1",
      status: "active",
      payouts_enabled: true,
    })
  })

  // Raw KYC is refused, because Mercur would store it on the account row.
  it("refuses raw KYC so PAN and account numbers never reach the database", async () => {
    const { fn } = mockRazorpay({})
    await expect(make().createAccount({ data: KYC })).rejects.toThrow(
      /don't send PAN/
    )
    await expect(make().createAccount({ data: {} })).rejects.toThrow(
      /razorpay_account_id/
    )
    expect(fn).not.toHaveBeenCalled()
  })
})

describe("retrieveAccount", () => {
  // needs_clarification maps to restricted, with requirements listed.
  it("maps product status and requirements", async () => {
    mockRazorpay({
      "GET /v2/accounts/acc_1": { body: { id: "acc_1", status: "created" } },
      "GET /v2/accounts/acc_1/products/acc_prd_1": {
        body: {
          id: "acc_prd_1",
          activation_status: "needs_clarification",
          requirements: [
            {
              field_reference: "settlements.beneficiary_name",
              reason_code: "field_missing",
              status: "required",
            },
          ],
        },
      },
    })
    const result = await make().retrieveAccount({
      account: {
        id: "acc_1",
        data: {
          ...ACCOUNT.data,
          bank: { last4: "0123", ifsc: "HDFC0001234", beneficiary_name: "A" },
        },
      },
    })
    expect(result).toMatchObject({
      status: "restricted",
      payouts_enabled: false,
      disabled_reason: "requirements.needs_clarification",
      requirements: { currently_due: ["settlements.beneficiary_name"] },
    })
  })

  // A suspended account is rejected.
  it("reports suspended accounts as rejected", async () => {
    mockRazorpay({
      "GET /v2/accounts/acc_1": { body: { id: "acc_1", status: "suspended" } },
      "GET /v2/accounts/acc_1/products/acc_prd_1": {
        body: { id: "acc_prd_1", activation_status: "activated" },
      },
    })
    const result = await make().retrieveAccount({ account: ACCOUNT })
    expect(result).toMatchObject({
      status: "rejected",
      disabled_reason: "rejected.suspended",
      payouts_enabled: false,
    })
  })
})

describe("createOnboarding", () => {
  // Route has no hosted page: the link is the vendor panel's own form.
  it("returns the vendor form URL", async () => {
    const link = await make().createOnboarding({
      account: ACCOUNT,
      return_url: "https://vendor.example/settings/razorpay-payouts",
      refresh_url: "https://api.example/refresh",
    })
    expect(link.url).toBe("https://vendor.example/settings/razorpay-payouts")
  })
})

describe("createPayout", () => {
  // A new transfer from the payment, tagged with the payout id and idempotency key.
  it("transfers from the source payment", async () => {
    const { calls } = mockRazorpay({
      "GET /v1/payments/pay_1/transfers": {
        body: { entity: "collection", count: 0, items: [] },
      },
      "POST /v1/payments/pay_1/transfers": {
        body: { entity: "collection", count: 1, items: [transfer()] },
      },
    })
    const result = await make().createPayout(PAYOUT)
    expect(calls[1]!.body).toEqual({
      transfers: [
        {
          account: "acc_1",
          amount: 42300,
          currency: "INR",
          notes: {
            mercur_payout_id: "pout_1",
            order_id: "order_9",
            idempotency_key: "pout_1",
          },
          linked_account_notes: ["order_id"],
        },
      ],
    })
    expect(result).toMatchObject({
      id: "trf_1",
      status: "processing",
      data: { payment_id: "pay_1" },
    })
  })

  // A retry after an unknown outcome returns the existing transfer, never a second one.
  it("returns an existing transfer with the same idempotency key", async () => {
    const { calls } = mockRazorpay({
      "GET /v1/payments/pay_1/transfers": {
        body: {
          entity: "collection",
          count: 1,
          items: [
            transfer({
              status: "processed",
              notes: { idempotency_key: "pout_1" },
            }),
          ],
        },
      },
    })
    const result = await make().createPayout(PAYOUT)
    expect(calls).toHaveLength(1)
    expect(result).toMatchObject({ id: "trf_1", status: "paid" })
  })

  // Razorpay rejections are "refused" (nothing was created).
  it("marks Razorpay rejections as refused", async () => {
    mockRazorpay({
      "GET /v1/payments/pay_1/transfers": {
        body: { entity: "collection", count: 0, items: [] },
      },
      "POST /v1/payments/pay_1/transfers": {
        status: 400,
        body: {
          error: {
            code: "BAD_REQUEST_ERROR",
            description:
              "The sum of amount requested for transfer is greater than the captured amount",
          },
        },
      },
    })
    const err = (await make()
      .createPayout(PAYOUT)
      .catch((e: unknown) => e)) as RoutePayoutError
    expect(err).toBeInstanceOf(RoutePayoutError)
    expect(err.code).toBe("refused")
    expect(err.message).toContain("greater than the captured amount")
  })

  // Non-INR payouts and payouts without a Razorpay payment can never succeed: final.
  it("aborts payouts that can't succeed", async () => {
    mockRazorpay({})
    await expect(
      make().createPayout({ ...PAYOUT, currency_code: "eur" })
    ).rejects.toMatchObject({ code: "final" })
    await expect(
      make().createPayout({ ...PAYOUT, source_payment: null })
    ).rejects.toMatchObject({ code: "final" })
  })

  // With directTransfers on, a payout without a payment uses the merchant balance and an idempotency header.
  it("falls back to direct transfers when enabled", async () => {
    const { calls } = mockRazorpay({
      "POST /v1/transfers": { body: transfer({ status: "processed" }) },
    })
    const result = await make({ directTransfers: true }).createPayout({
      ...PAYOUT,
      source_payment: null,
    })
    expect(calls[0]!.headers["x-transfer-idempotency"]).toBe("pout_1")
    expect(result.status).toBe("paid")
  })
})

describe("reversePayout", () => {
  // A reversal of the payout's transfer, tagged for duplicate protection.
  it("reverses the transfer", async () => {
    const { calls } = mockRazorpay({
      "GET /v1/transfers/trf_1/reversals": {
        body: { entity: "collection", count: 0, items: [] },
      },
      "POST /v1/transfers/trf_1/reversals": {
        body: {
          id: "rvrsl_1",
          entity: "reversal",
          transfer_id: "trf_1",
          amount: 5000,
        },
      },
    })
    const result = await make().reversePayout({
      payout: { id: "trf_1", data: {} },
      amount: 50,
      currency_code: "inr",
      metadata: { payout_id: "pout_1", payout_reversal_id: "prev_1" },
      context: { idempotency_key: "prev_1" },
    })
    expect(calls[1]!.body).toEqual({
      amount: 5000,
      notes: {
        mercur_payout_id: "pout_1",
        mercur_payout_reversal_id: "prev_1",
        idempotency_key: "prev_1",
      },
    })
    expect(result).toEqual({
      id: "rvrsl_1",
      status: "paid",
      data: { reversal_id: "rvrsl_1", transfer_id: "trf_1", amount: 5000 },
    })
  })
})

describe("getWebhookActionAndData", () => {
  /**
   * Builds a signed webhook as Mercur's `/hooks/payout` passes it.
   *
   * @param body - Event body.
   * @param secret - Signing secret.
   * @returns `{ data, rawData, headers }`.
   */
  const webhook = (
    body: Record<string, unknown>,
    secret = KEYS.webhookSecret
  ) => {
    const raw = JSON.stringify(body)
    return {
      data: body,
      rawData: raw,
      headers: {
        "X-Razorpay-Signature": crypto
          .createHmac("sha256", secret)
          .update(raw)
          .digest("hex"),
      },
    }
  }

  // transfer.processed → payout.paid, matched by the payout id in the notes.
  it("maps transfer events to payout actions", async () => {
    const processed = await make().getWebhookActionAndData(
      webhook({
        event: "transfer.processed",
        payload: {
          transfer: {
            entity: transfer({
              status: "processed",
              notes: { mercur_payout_id: "pout_1" },
            }),
          },
        },
      })
    )
    expect(processed).toEqual({
      action: "payout.paid",
      data: { id: "trf_1", payout_id: "pout_1" },
    })

    const failed = await make().getWebhookActionAndData(
      webhook({
        event: "transfer.failed",
        payload: {
          transfer: {
            entity: transfer({
              status: "failed",
              notes: { mercur_payout_id: "pout_1" },
              error: { description: "Insufficient balance" },
            }),
          },
        },
      })
    )
    expect(failed).toMatchObject({
      action: "payout.failed",
      data: { status_reason: "Insufficient balance" },
    })
  })

  // product.route.* events update the seller account by its acc_ id.
  it("maps product events to account actions", async () => {
    const activated = await make().getWebhookActionAndData(
      webhook({ event: "product.route.activated", account_id: "acc_1" })
    )
    expect(activated).toEqual({
      action: "account.activated",
      data: { id: "acc_1" },
    })
    const clarify = await make().getWebhookActionAndData(
      webhook({
        event: "product.route.needs_clarification",
        account_id: "acc_1",
      })
    )
    expect(clarify.action).toBe("account.restricted")
  })

  // Wrong signatures and events from other systems are ignored.
  it("ignores unsigned and foreign events", async () => {
    const bad = await make().getWebhookActionAndData(
      webhook({ event: "transfer.processed" }, "wrong")
    )
    expect(bad.action).toBe("not_supported")
    const foreign = await make().getWebhookActionAndData(
      webhook({
        event: "transfer.processed",
        payload: { transfer: { entity: transfer({ notes: [] }) } },
      })
    )
    expect(foreign.action).toBe("not_supported")
  })
})
