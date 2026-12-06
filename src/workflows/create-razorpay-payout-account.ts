/**
 * Workflow behind `POST /vendor/razorpay/payout-account`: a seller sets up
 * Razorpay Route payouts for the first time.
 */
import {
  createWorkflow,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import { useQueryGraphStep } from "@medusajs/medusa/core-flows"
import { createPayoutAccountWorkflow } from "@mercurjs/core/workflows"

import { openRazorpayRouteAccountStep } from "./steps/open-razorpay-route-account"
import { validateSellerWithoutPayoutAccountStep } from "./steps/validate-seller-without-payout-account"

/** Input: the calling seller and the KYC from the vendor form. */
export type CreateRazorpayPayoutAccountInput = {
  seller_id: string
  kyc: Record<string, unknown>
}

/**
 * Opens the seller's payout account in two stages, so PAN and the bank account
 * number never reach the database:
 * 1. Check the seller has no payout account yet.
 * 2. Open the Razorpay linked account from the KYC (held in memory only).
 * 3. Run Mercur's `createPayoutAccountWorkflow` with only the safe result; the
 *    provider adopts the account and Mercur links it to the seller.
 *
 * @returns The created payout account.
 */
export const createRazorpayPayoutAccountWorkflow = createWorkflow(
  "create-razorpay-payout-account",
  function (input: CreateRazorpayPayoutAccountInput) {
    const { data: sellers } = useQueryGraphStep({
      entity: "seller",
      fields: ["id", "payout_account.id"],
      filters: { id: input.seller_id },
    }).config({ name: "razorpay-payout-account-seller-query" })

    validateSellerWithoutPayoutAccountStep(
      transform(
        { sellers },
        ({ sellers }) => sellers[0]?.payout_account ?? null
      )
    )

    const data = openRazorpayRouteAccountStep(input)

    const account = createPayoutAccountWorkflow.runAsStep({
      input: transform({ input, data }, ({ input, data }) => ({
        seller_id: input.seller_id,
        data,
      })),
    })
    return new WorkflowResponse(account)
  }
)
