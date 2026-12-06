/**
 * Request and response shapes of the plugin's admin API, shared by the route
 * handlers and the admin screen so both sides stay in step.
 *
 * Only types live here (no runtime code), so the admin bundle can import this
 * file without pulling server code into the browser.
 */
import type { z } from "@medusajs/framework/zod"

import type { RazorpaySettingsView } from "../../../modules/razorpay-settings/types"
import type { VerifyRazorpayCredentialsResult } from "../../../workflows/steps/verify-razorpay-credentials"
import type { AdminUpdateRazorpaySettings } from "./validators"

/** Body of `POST /admin/razorpay/settings`, as the admin sends it. */
export type AdminUpdateRazorpaySettingsBody = z.input<
  typeof AdminUpdateRazorpaySettings
>

/** Companion features installed in this app, so the screen shows only relevant setup. */
export type AdminRazorpayFeatures = {
  /** True when `mercur-plugin-razorpay-payouts` is installed (seller payouts through Route). */
  route_payouts: boolean
}

/** Response of `GET` and `POST /admin/razorpay/settings`. Secrets appear only as masked hints. */
export type AdminRazorpaySettingsResponse = {
  settings: RazorpaySettingsView
  features: AdminRazorpayFeatures
}

/** Response of a successful `POST /admin/razorpay/verify`. */
export type AdminRazorpayVerifyResponse = {
  success: boolean
} & VerifyRazorpayCredentialsResult
