/**
 * Workflow behind `POST /vendor/razorpay/payout-details`: a seller corrects or
 * completes their Razorpay Route details after the account exists.
 */
import {
  createWorkflow,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import { useQueryGraphStep } from "@medusajs/medusa/core-flows"
import { syncPayoutAccountWorkflow } from "@mercurjs/core/workflows"

import { submitRazorpayRouteKycStep } from "./steps/submit-razorpay-route-kyc"
import { updatePayoutAccountDataStep } from "./steps/update-payout-account-data"
import { validateSellerPayoutAccountStep } from "./steps/validate-seller-payout-account"

/** Input: the calling seller and the KYC from the vendor form. */
export type UpdateRazorpayPayoutDetailsInput = {
  seller_id: string
  kyc: Record<string, unknown>
}

/**
 * Re-submits a seller's KYC to Razorpay and refreshes the payout account:
 * 1. Load the seller's payout account (it must already exist).
 * 2. Send the details to Razorpay (account, stakeholder, product, bank).
 * 3. Store the returned ids and safe details on the payout account.
 * 4. Re-read the account from Razorpay (Mercur's sync), which sets status,
 *    `payouts_enabled` and requirements.
 *
 * @returns The synced payout account.
 */
export const updateRazorpayPayoutDetailsWorkflow = createWorkflow(
  "update-razorpay-payout-details",
  function (input: UpdateRazorpayPayoutDetailsInput) {
    const { data: sellers } = useQueryGraphStep({
      entity: "seller",
      fields: [
        "id",
        "payout_account.id",
        "payout_account.external_id",
        "payout_account.data",
      ],
      filters: { id: input.seller_id },
    }).config({ name: "razorpay-payout-details-seller-query" })

    const account = validateSellerPayoutAccountStep(
      transform(
        { sellers },
        ({ sellers }) => sellers[0]?.payout_account ?? null
      )
    )

    const data = submitRazorpayRouteKycStep(
      transform({ account, input }, ({ account, input }) => ({
        external_id: account.external_id,
        data: account.data,
        kyc: input.kyc,
      }))
    )

    updatePayoutAccountDataStep(
      transform({ account, data }, ({ account, data }) => ({
        id: account.id,
        data,
      }))
    )

    const synced = syncPayoutAccountWorkflow.runAsStep({
      input: transform({ account }, ({ account }) => ({ id: account.id })),
    })
    return new WorkflowResponse(synced)
  }
)
