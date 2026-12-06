/**
 * `/vendor/razorpay/payout-details`: lets a seller correct or complete their
 * Razorpay Route details (business, PAN, address, bank) after their payout
 * account exists. Creating the account uses Mercur's `POST /vendor/payout-accounts`.
 * Vendor authentication guards every `/vendor/*` route.
 */
import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

import { updateRazorpayPayoutDetailsWorkflow } from "../../../../workflows/update-razorpay-payout-details"
import type { VendorRazorpayPayoutDetailsType } from "../validators"

/** Vendor request: Mercur's vendor middleware sets the selected seller on it. */
type VendorRequest<T> = AuthenticatedMedusaRequest<T> & {
  seller_context?: { seller_id: string }
}

/** Safe view of the payout account returned to the vendor panel. */
type VendorRazorpayPayoutDetailsResponse = {
  payout_account: {
    id: string
    status: string
    payouts_enabled: boolean
    details_submitted: boolean
    disabled_reason: string | null
    data: Record<string, unknown>
  }
}

/**
 * `POST /vendor/razorpay/payout-details`: runs the
 * `update-razorpay-payout-details` workflow for the calling seller.
 *
 * @param req - Vendor request; body validated by `VendorRazorpayPayoutDetails`.
 * @param res - Responds with the synced payout account (no PAN, no full account number).
 * @throws MedusaError (`UNAUTHORIZED`) without a seller context, (`NOT_FOUND`)
 *   when the seller has no payout account yet.
 */
export const POST = async (
  req: VendorRequest<VendorRazorpayPayoutDetailsType>,
  res: MedusaResponse<VendorRazorpayPayoutDetailsResponse>
) => {
  const sellerId = req.seller_context?.seller_id
  if (!sellerId) {
    throw new MedusaError(
      MedusaError.Types.UNAUTHORIZED,
      "Select a store before updating payout details."
    )
  }
  const { result } = await updateRazorpayPayoutDetailsWorkflow(req.scope).run({
    input: { seller_id: sellerId, kyc: req.validatedBody },
  })
  res.json({
    payout_account: {
      id: result.id,
      status: result.status,
      payouts_enabled: result.payouts_enabled,
      details_submitted: result.details_submitted,
      disabled_reason: result.disabled_reason,
      data: result.data ?? {},
    },
  })
}
