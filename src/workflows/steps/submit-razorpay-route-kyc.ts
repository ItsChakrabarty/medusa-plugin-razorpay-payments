/**
 * Workflow step that re-submits a seller's KYC to Razorpay Route.
 */
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import {
  RazorpayRouteClient,
  applyRouteKyc,
  validateRouteKyc,
  type RouteAccountData,
} from "../../lib"

import { resolveRazorpayCredentials } from "../../lib/credentials"

/** Input: the seller's linked account (id and stored data) and the new KYC. */
export type SubmitRazorpayRouteKycInput = {
  external_id: string
  data: Record<string, unknown> | null
  kyc: Record<string, unknown>
}

/**
 * Sends the seller's corrected details to Razorpay: updates the linked account,
 * the stakeholder (PAN), the Route product and the settlement bank account.
 *
 * Razorpay offers no way to undo these updates, so there is no compensation. The
 * next step saves the returned data, and re-submitting the form simply sends the
 * details again.
 *
 * @returns The data to store on the payout account: ids, safe details (bank
 *   last 4 digits and IFSC only), activation status and any failed steps.
 * @throws Error when the KYC is invalid or Razorpay isn't configured.
 */
export const submitRazorpayRouteKycStep = createStep(
  "submit-razorpay-route-kyc",
  async (input: SubmitRazorpayRouteKycInput, { container }) => {
    const kyc = validateRouteKyc(input.kyc)
    const credentials = await resolveRazorpayCredentials(container)
    const client = new RazorpayRouteClient(credentials)
    const current: RouteAccountData = {
      ...((input.data ?? {}) as Partial<RouteAccountData>),
      razorpay_account_id: input.external_id,
    }
    const { data } = await applyRouteKyc(client, current, kyc)
    return new StepResponse(data)
  }
)
