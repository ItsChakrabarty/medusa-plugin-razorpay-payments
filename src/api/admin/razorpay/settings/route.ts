/**
 * `/admin/razorpay/settings`: read and save the Razorpay settings.
 * Admin-only; Medusa's admin authentication guards every `/admin/*` route.
 */
import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"

import { RAZORPAY_SETTINGS_MODULE } from "../../../../modules/razorpay-settings"
import type RazorpaySettingsModuleService from "../../../../modules/razorpay-settings/service"
import { updateRazorpaySettingsWorkflow } from "../../../../workflows/update-razorpay-settings"
import { hasRazorpayFeature } from "../../../../lib/runtime"
import type {
  AdminRazorpayFeatures,
  AdminRazorpaySettingsResponse,
} from "../types"
import type { AdminUpdateRazorpaySettingsType } from "../validators"

/**
 * Lists the companion features installed in this process, so the admin screen
 * only shows setup that applies (e.g. the payouts webhook when payouts exist).
 *
 * @returns Feature flags for the response.
 */
function features_(): AdminRazorpayFeatures {
  return { route_payouts: hasRazorpayFeature("route-payouts") }
}

/**
 * `GET /admin/razorpay/settings`: returns the settings with secrets masked.
 * A read, so it calls the module directly.
 *
 * @param req - Authenticated admin request.
 * @param res - Responds with `{ settings, features }`.
 */
export const GET = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<AdminRazorpaySettingsResponse>
) => {
  const service = req.scope.resolve<RazorpaySettingsModuleService>(
    RAZORPAY_SETTINGS_MODULE
  )
  res.json({ settings: await service.getAdminView(), features: features_() })
}

/**
 * `POST /admin/razorpay/settings`: saves the settings through the
 * `update-razorpay-settings` workflow. Blank secrets keep the saved ones.
 *
 * @param req - Authenticated admin request; body validated by `AdminUpdateRazorpaySettings`.
 * @param res - Responds with the saved settings, masked, and `features`.
 */
export const POST = async (
  req: AuthenticatedMedusaRequest<AdminUpdateRazorpaySettingsType>,
  res: MedusaResponse<AdminRazorpaySettingsResponse>
) => {
  const { result } = await updateRazorpaySettingsWorkflow(req.scope).run({
    input: req.validatedBody,
  })
  res.json({ settings: result, features: features_() })
}
