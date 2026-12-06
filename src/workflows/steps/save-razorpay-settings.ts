/**
 * Workflow step that saves the Razorpay settings, with compensation.
 */
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { invalidateRazorpayConfig } from "../../lib"

import { RAZORPAY_SETTINGS_MODULE } from "../../modules/razorpay-settings"
import type RazorpaySettingsModuleService from "../../modules/razorpay-settings/service"
import type {
  RazorpayConfigDTO,
  RazorpaySettingsInput,
} from "../../modules/razorpay-settings/types"

/**
 * Saves the settings (one mutation) and clears the payment provider's cached
 * config in this process, so the next payment uses the new keys immediately.
 * Other processes pick them up within 30 seconds.
 *
 * Invoke:
 * - Input: validated settings from the admin.
 * - Returns: the masked view.
 * - Passes the previous row to compensation.
 *
 * Compensate: restores the previous row (or deletes the new one) and clears the cache.
 */
export const saveRazorpaySettingsStep = createStep(
  "save-razorpay-settings",
  async (input: RazorpaySettingsInput, { container }) => {
    const service = container.resolve<RazorpaySettingsModuleService>(
      RAZORPAY_SETTINGS_MODULE
    )
    const previous = await service.getConfigRow()
    const settings = await service.saveSettings(input)
    invalidateRazorpayConfig()
    return new StepResponse(settings, previous)
  },
  async (previous: RazorpayConfigDTO | null | undefined, { container }) => {
    const service = container.resolve<RazorpaySettingsModuleService>(
      RAZORPAY_SETTINGS_MODULE
    )
    await service.restoreConfigRow(previous ?? null)
    invalidateRazorpayConfig()
  }
)
