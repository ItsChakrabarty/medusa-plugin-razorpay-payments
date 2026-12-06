/**
 * Workflow step that checks a seller has a Razorpay payout account to update.
 */
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError } from "@medusajs/framework/utils"

/** The seller's payout account as the query returns it, or null. */
export type SellerPayoutAccount = {
  id: string
  external_id: string | null
  data: Record<string, unknown> | null
} | null

/**
 * Read-only guard: the seller must already have a payout account with a Razorpay
 * linked account id. Nothing to compensate.
 *
 * @returns The account, typed as present.
 * @throws MedusaError (`NOT_FOUND`) when there is no account yet; the vendor
 *   panel then creates one instead.
 */
export const validateSellerPayoutAccountStep = createStep(
  "validate-seller-payout-account",
  async (account: SellerPayoutAccount) => {
    if (!account?.id || !account.external_id) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "You don't have a payout account yet. Submit your details to create one."
      )
    }
    return new StepResponse({
      id: account.id,
      external_id: account.external_id,
      data: account.data,
    })
  }
)
