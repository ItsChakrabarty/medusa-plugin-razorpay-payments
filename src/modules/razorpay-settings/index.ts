/**
 * Razorpay settings module: stores the marketplace's Razorpay keys, entered in
 * the admin under Settings → Razorpay. Registered automatically by the plugin (no `modules` entry needed).
 */
import { Module } from "@medusajs/framework/utils"

import RazorpaySettingsModuleService from "./service"

/** Container key of the module. Resolve the service with this, never a raw string. */
export const RAZORPAY_SETTINGS_MODULE = "razorpaySettings"

export default Module(RAZORPAY_SETTINGS_MODULE, {
  service: RazorpaySettingsModuleService,
})

export type {
  RazorpayConfigDTO,
  RazorpaySettingsInput,
  RazorpaySettingsView,
} from "./types"
