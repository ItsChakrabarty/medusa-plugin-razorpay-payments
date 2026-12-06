/**
 * Workflow step that checks a seller has no payout account yet.
 */
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError } from "@medusajs/framework/utils"

/**
 * Read-only guard, run before opening a Razorpay account so a seller can't end
 * up with two linked accounts. Nothing to compensate.
 *
 * @param account - The seller's current payout account from the query, or null.
 * @throws MedusaError (`DUPLICATE_ERROR`) when the seller already has one; the
 *   vendor panel then offers "update details" instead.
 */
export const validateSellerWithoutPayoutAccountStep = createStep(
  "validate-seller-without-razorpay-payout-account",
  async (account: { id: string } | null | undefined) => {
    if (account?.id) {
      throw new MedusaError(
        MedusaError.Types.DUPLICATE_ERROR,
        "You already have a payout account. Update your details instead."
      )
    }
    return new StepResponse(true)
  }
)
