/**
 * `/vendor/razorpay/payout-account`: a seller sets up Razorpay Route payouts.
 *
 * Use this instead of Mercur's `POST /vendor/payout-accounts`, which stores its
 * request `data` on the account row: this route opens the Razorpay account first
 * and stores only safe details, never PAN or the full bank account number.
 * Vendor authentication guards every `/vendor/*` route.
 */
import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

import { createRazorpayPayoutAccountWorkflow } from "../../../../workflows/create-razorpay-payout-account"
import type { VendorRazorpayPayoutDetailsType } from "../validators"

/** Vendor request: Mercur's vendor middleware sets the selected seller on it. */
type VendorRequest<T> = AuthenticatedMedusaRequest<T> & {
  seller_context?: { seller_id: string }
}

/** Safe view of the new payout account. */
type VendorRazorpayPayoutAccountResponse = {
  payout_account: {
    id: string
    status: string
    data: Record<string, unknown>
  }
}

/**
 * `POST /vendor/razorpay/payout-account`: runs the
 * `create-razorpay-payout-account` workflow for the calling seller.
 *
 * @param req - Vendor request; body validated by `VendorRazorpayPayoutDetails`.
 * @param res - Responds 201 with the new payout account (no PAN, no full account number).
 * @throws MedusaError (`UNAUTHORIZED`) without a seller context,
 *   (`DUPLICATE_ERROR`) when the seller already has a payout account, or
 *   (`INVALID_DATA`) with Razorpay's reason.
 */
export const POST = async (
  req: VendorRequest<VendorRazorpayPayoutDetailsType>,
  res: MedusaResponse<VendorRazorpayPayoutAccountResponse>
) => {
  const sellerId = req.seller_context?.seller_id
  if (!sellerId) {
    throw new MedusaError(
      MedusaError.Types.UNAUTHORIZED,
      "Select a store before setting up payouts."
    )
  }
  const { result } = await createRazorpayPayoutAccountWorkflow(req.scope).run({
    input: { seller_id: sellerId, kyc: req.validatedBody },
  })
  res.status(201).json({
    payout_account: {
      id: result.id,
      status: result.status,
      data: result.data ?? {},
    },
  })
}
