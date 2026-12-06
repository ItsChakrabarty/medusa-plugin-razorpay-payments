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
import type { RazorpaySettingsView } from "../../../../modules/razorpay-settings/types"
import { updateRazorpaySettingsWorkflow } from "../../../../workflows/update-razorpay-settings"
import type { AdminUpdateRazorpaySettingsType } from "../validators"

/** Response of both handlers. Secrets appear only as masked hints. */
type AdminRazorpaySettingsResponse = { settings: RazorpaySettingsView }

/**
 * `GET /admin/razorpay/settings`: returns the settings with secrets masked.
 * A read, so it calls the module directly.
 *
 * @param req - Authenticated admin request.
 * @param res - Responds with `{ settings }`.
 */
export const GET = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<AdminRazorpaySettingsResponse>
) => {
  const service = req.scope.resolve<RazorpaySettingsModuleService>(
    RAZORPAY_SETTINGS_MODULE
  )
  res.json({ settings: await service.getAdminView() })
}

/**
 * `POST /admin/razorpay/settings`: saves the settings through the
 * `update-razorpay-settings` workflow. Blank secrets keep the saved ones.
 *
 * @param req - Authenticated admin request; body validated by `AdminUpdateRazorpaySettings`.
 * @param res - Responds with the saved settings, masked.
 */
export const POST = async (
  req: AuthenticatedMedusaRequest<AdminUpdateRazorpaySettingsType>,
  res: MedusaResponse<AdminRazorpaySettingsResponse>
) => {
  const { result } = await updateRazorpaySettingsWorkflow(req.scope).run({
    input: req.validatedBody,
  })
  res.json({ settings: result })
}
