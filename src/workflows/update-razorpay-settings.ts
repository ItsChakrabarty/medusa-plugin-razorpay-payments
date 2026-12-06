/**
 * Workflow behind `POST /admin/razorpay/settings`.
 */
import {
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"

import type { RazorpaySettingsInput } from "../modules/razorpay-settings/types"
import { saveRazorpaySettingsStep } from "./steps/save-razorpay-settings"

/**
 * Saves the Razorpay settings. A later failing step would roll the save back
 * through the step's compensation.
 *
 * @param input - Validated settings from the admin.
 * @returns The masked settings view.
 */
export const updateRazorpaySettingsWorkflow = createWorkflow(
  "update-razorpay-settings",
  function (input: RazorpaySettingsInput) {
    const settings = saveRazorpaySettingsStep(input)
    return new WorkflowResponse(settings)
  }
)
