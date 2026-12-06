/**
 * Resolves the Razorpay keys the app should use outside the providers (e.g. in
 * workflow steps): keys saved in the admin (Settings → Razorpay), falling back to
 * the RAZORPAY_* environment variables. The providers use the same rule.
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { MedusaError } from "@medusajs/framework/utils"
import { mergeRazorpayOptions } from "./runtime"

import { RAZORPAY_SETTINGS_MODULE } from "../modules/razorpay-settings"
import type RazorpaySettingsModuleService from "../modules/razorpay-settings/service"

/** Effective credentials plus the optional API origin override. */
export type RazorpayCredentials = {
  keyId: string
  keySecret: string
  webhookSecret?: string
  baseUrl?: string
}

/**
 * Reads the effective Razorpay credentials.
 *
 * @param container - Any container that can resolve the Razorpay settings module.
 * @returns Key id, key secret, webhook secret and the API base URL override.
 * @throws MedusaError (`INVALID_DATA`) when no usable key pair exists or Razorpay
 *   is switched off in the admin.
 */
export async function resolveRazorpayCredentials(
  container: Pick<MedusaContainer, "resolve">
): Promise<RazorpayCredentials> {
  const settings = container.resolve<RazorpaySettingsModuleService>(
    RAZORPAY_SETTINGS_MODULE
  )
  const options = mergeRazorpayOptions(
    {
      keyId: process.env.RAZORPAY_KEY_ID,
      keySecret: process.env.RAZORPAY_KEY_SECRET,
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
    },
    await settings.getRuntimeConfig()
  )
  if (!options.keyId || !options.keySecret) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Razorpay isn't set up: save a key id and key secret (and turn Razorpay on) in Settings → Razorpay."
    )
  }
  return {
    keyId: options.keyId,
    keySecret: options.keySecret,
    webhookSecret: options.webhookSecret,
    baseUrl: process.env.RAZORPAY_API_BASE_URL || undefined,
  }
}
