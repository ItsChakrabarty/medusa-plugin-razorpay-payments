/**
 * Razorpay Route API calls: linked accounts, stakeholders, product configuration,
 * transfers and reversals. Built on the same authenticated transport as
 * {@link RazorpayClient}, so auth, timeouts and error parsing behave identically.
 */
import { RazorpayClient } from "../client"
import type { RazorpayCollection } from "../types"
import type {
  RouteAccount,
  RouteProduct,
  RouteReversal,
  RouteStakeholder,
  RouteTransfer,
} from "./types"

/**
 * Typed Razorpay Route client. Extends {@link RazorpayClient} so a single
 * instance can serve both payments and payouts.
 */
export class RazorpayRouteClient extends RazorpayClient {
  /**
   * Creates a Route linked account (`POST /v2/accounts`).
   *
   * @param body - Account details (email, phone, business name and type, profile, legal info).
   * @returns The new account (`acc_...`, status `created`).
   * @throws {@link RazorpayError} for invalid details or a duplicate email.
   */
  createLinkedAccount(body: Record<string, unknown>): Promise<RouteAccount> {
    return this.request_("POST", "/v2/accounts", body)
  }

  /**
   * Updates a linked account (`PATCH /v2/accounts/{id}`).
   *
   * @param accountId - `acc_...` id.
   * @param body - Fields to change.
   * @returns The updated account.
   */
  updateLinkedAccount(
    accountId: string,
    body: Record<string, unknown>
  ): Promise<RouteAccount> {
    return this.request_(
      "PATCH",
      `/v2/accounts/${encodeURIComponent(accountId)}`,
      body
    )
  }

  /**
   * Fetches a linked account (`GET /v2/accounts/{id}`).
   *
   * @param accountId - `acc_...` id.
   * @returns The account, with `status` `created` or `suspended`.
   */
  fetchLinkedAccount(accountId: string): Promise<RouteAccount> {
    return this.request_("GET", `/v2/accounts/${encodeURIComponent(accountId)}`)
  }

  /**
   * Adds the account's stakeholder (`POST /v2/accounts/{id}/stakeholders`).
   * Route allows exactly one stakeholder per account.
   *
   * @param accountId - `acc_...` id.
   * @param body - Name, email and `kyc.pan`.
   * @returns The stakeholder (`sth_...`).
   */
  createStakeholder(
    accountId: string,
    body: Record<string, unknown>
  ): Promise<RouteStakeholder> {
    return this.request_(
      "POST",
      `/v2/accounts/${encodeURIComponent(accountId)}/stakeholders`,
      body
    )
  }

  /**
   * Updates the stakeholder (`PATCH /v2/accounts/{id}/stakeholders/{sth}`).
   *
   * @param accountId - `acc_...` id.
   * @param stakeholderId - `sth_...` id.
   * @param body - Fields to change.
   * @returns The updated stakeholder.
   */
  updateStakeholder(
    accountId: string,
    stakeholderId: string,
    body: Record<string, unknown>
  ): Promise<RouteStakeholder> {
    return this.request_(
      "PATCH",
      `/v2/accounts/${encodeURIComponent(accountId)}/stakeholders/${encodeURIComponent(stakeholderId)}`,
      body
    )
  }

  /**
   * Requests the Route product for an account (`POST /v2/accounts/{id}/products`).
   *
   * @param accountId - `acc_...` id.
   * @returns The product configuration (`acc_prd_...`), usually `needs_clarification` until bank details are added.
   */
  requestRouteProduct(accountId: string): Promise<RouteProduct> {
    return this.request_(
      "POST",
      `/v2/accounts/${encodeURIComponent(accountId)}/products`,
      { product_name: "route", tnc_accepted: true }
    )
  }

  /**
   * Sets the settlement bank account (`PATCH /v2/accounts/{id}/products/{prd}`).
   *
   * @param accountId - `acc_...` id.
   * @param productId - `acc_prd_...` id.
   * @param settlements - Account number, IFSC and beneficiary name.
   * @returns The product configuration with its new activation status.
   */
  updateRouteSettlements(
    accountId: string,
    productId: string,
    settlements: {
      account_number: string
      ifsc_code: string
      beneficiary_name: string
    }
  ): Promise<RouteProduct> {
    return this.request_(
      "PATCH",
      `/v2/accounts/${encodeURIComponent(accountId)}/products/${encodeURIComponent(productId)}`,
      { settlements, tnc_accepted: true }
    )
  }

  /**
   * Fetches a product configuration (`GET /v2/accounts/{id}/products/{prd}`).
   *
   * @param accountId - `acc_...` id.
   * @param productId - `acc_prd_...` id.
   * @returns The product configuration with `activation_status` and `requirements`.
   */
  fetchRouteProduct(
    accountId: string,
    productId: string
  ): Promise<RouteProduct> {
    return this.request_(
      "GET",
      `/v2/accounts/${encodeURIComponent(accountId)}/products/${encodeURIComponent(productId)}`
    )
  }

  /**
   * Transfers part of a captured payment to a linked account
   * (`POST /v1/payments/{id}/transfers`). Razorpay offers no idempotency key for
   * this call; callers should check {@link listPaymentTransfers} first.
   *
   * @param paymentId - `pay_...` id of a captured payment.
   * @param transfer - Recipient, amount (sub-units), currency and notes.
   * @returns The created transfer.
   */
  async createPaymentTransfer(
    paymentId: string,
    transfer: {
      account: string
      amount: number
      currency: string
      notes?: Record<string, string>
      linked_account_notes?: string[]
      on_hold?: boolean
    }
  ): Promise<RouteTransfer> {
    const result = await this.request_<RazorpayCollection<RouteTransfer>>(
      "POST",
      `/v1/payments/${encodeURIComponent(paymentId)}/transfers`,
      { transfers: [transfer] }
    )
    const created = result.items?.[0]
    if (!created) {
      throw new Error(`Razorpay returned no transfer for payment ${paymentId}.`)
    }
    return created
  }

  /**
   * Lists transfers made from a payment (`GET /v1/payments/{id}/transfers`).
   *
   * @param paymentId - `pay_...` id.
   * @returns The transfers.
   */
  async listPaymentTransfers(paymentId: string): Promise<RouteTransfer[]> {
    const result = await this.request_<RazorpayCollection<RouteTransfer>>(
      "GET",
      `/v1/payments/${encodeURIComponent(paymentId)}/transfers`
    )
    return result.items ?? []
  }

  /**
   * Transfers from the merchant balance (`POST /v1/transfers`). Must be enabled
   * by Razorpay Support. Supports `X-Transfer-Idempotency`.
   *
   * @param transfer - Recipient, amount (sub-units), currency and notes.
   * @param idempotencyKey - 4–36 characters: letters, digits, `-`, `_`, spaces.
   * @returns The transfer.
   */
  createDirectTransfer(
    transfer: {
      account: string
      amount: number
      currency: string
      notes?: Record<string, string>
    },
    idempotencyKey?: string
  ): Promise<RouteTransfer> {
    return this.request_(
      "POST",
      "/v1/transfers",
      transfer,
      idempotencyKey ? { "X-Transfer-Idempotency": idempotencyKey } : undefined
    )
  }

  /**
   * Fetches a transfer (`GET /v1/transfers/{id}`).
   *
   * @param transferId - `trf_...` id.
   * @returns The transfer.
   */
  fetchTransfer(transferId: string): Promise<RouteTransfer> {
    return this.request_(
      "GET",
      `/v1/transfers/${encodeURIComponent(transferId)}`
    )
  }

  /**
   * Reverses a transfer, fully or partly (`POST /v1/transfers/{id}/reversals`).
   *
   * @param transferId - `trf_...` id.
   * @param body - `amount` in sub-units (omit for full) and notes.
   * @returns The reversal (`rvrsl_...`). Its existence means it succeeded.
   */
  createReversal(
    transferId: string,
    body: { amount?: number; notes?: Record<string, string> }
  ): Promise<RouteReversal> {
    return this.request_(
      "POST",
      `/v1/transfers/${encodeURIComponent(transferId)}/reversals`,
      body
    )
  }

  /**
   * Lists a transfer's reversals (`GET /v1/transfers/{id}/reversals`).
   *
   * @param transferId - `trf_...` id.
   * @returns The reversals.
   */
  async listReversals(transferId: string): Promise<RouteReversal[]> {
    const result = await this.request_<RazorpayCollection<RouteReversal>>(
      "GET",
      `/v1/transfers/${encodeURIComponent(transferId)}/reversals`
    )
    return result.items ?? []
  }
}
