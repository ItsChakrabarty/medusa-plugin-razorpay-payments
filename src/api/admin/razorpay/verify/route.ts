/**
 * `/admin/razorpay/verify`: checks the saved Razorpay keys against Razorpay.
 * Admin-only; Medusa's admin authentication guards every `/admin/*` route.
 */
import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"

import { verifyRazorpayCredentialsWorkflow } from "../../../../workflows/verify-razorpay-credentials"
import type { VerifyRazorpayCredentialsResult } from "../../../../workflows/steps/verify-razorpay-credentials"

/** Response of a successful check. */
type AdminRazorpayVerifyResponse = {
  success: boolean
} & VerifyRazorpayCredentialsResult

/**
 * `POST /admin/razorpay/verify`: runs the `verify-razorpay-credentials` workflow,
 * which makes one read-only Razorpay call.
 *
 * @param req - Authenticated admin request (no body).
 * @param res - Responds with the key id checked and its mode.
 * @throws MedusaError (`INVALID_DATA`, returned as 400) with Razorpay's reason
 *   when the keys are missing or rejected.
 */
export const POST = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<AdminRazorpayVerifyResponse>
) => {
  const { result } = await verifyRazorpayCredentialsWorkflow(req.scope).run()
  res.json({ success: true, ...result })
}
