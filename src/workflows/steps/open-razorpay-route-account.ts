/**
 * Workflow step that opens a seller's Razorpay Route linked account from KYC.
 */
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError } from "@medusajs/framework/utils"
import {
  RazorpayRouteClient,
  openRouteLinkedAccount,
  validateRouteKyc,
} from "../../lib"

import { resolveRazorpayCredentials } from "../../lib/credentials"

/** Input: the seller and their KYC from the vendor form. */
export type OpenRazorpayRouteAccountInput = {
  seller_id: string
  kyc: Record<string, unknown>
}

/**
 * Opens the linked account at Razorpay (account, stakeholder, Route product, bank
 * account). The KYC exists only in memory here; the step returns safe data (ids,
 * bank last 4 digits and IFSC) for Mercur to store.
 *
 * Razorpay can't delete linked accounts, so there is no compensation. If a later
 * step fails, the seller submits again; the account's `notes.mercur_seller_id`
 * identifies it in the Razorpay Dashboard.
 *
 * @returns Safe account data (`razorpay_account_id`, `product_id`, `bank.last4`, ...).
 * @throws MedusaError (`INVALID_DATA`) with Razorpay's reason when the account
 *   can't be created.
 */
export const openRazorpayRouteAccountStep = createStep(
  "open-razorpay-route-account",
  async (input: OpenRazorpayRouteAccountInput, { container }) => {
    const kyc = validateRouteKyc(input.kyc)
    const client = new RazorpayRouteClient(
      await resolveRazorpayCredentials(container)
    )
    try {
      const data = await openRouteLinkedAccount(client, kyc, {
        mercur_seller_id: input.seller_id,
      })
      return new StepResponse(data)
    } catch (error) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        (error as Error).message
      )
    }
  }
)
