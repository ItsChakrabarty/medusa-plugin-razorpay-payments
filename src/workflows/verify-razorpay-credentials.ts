/**
 * Workflow behind `POST /admin/razorpay/verify`.
 */
import {
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"

import { verifyRazorpayCredentialsStep } from "./steps/verify-razorpay-credentials"

/**
 * Checks the effective Razorpay keys with a read-only API call.
 *
 * @returns The key id checked and its mode (test or live).
 */
export const verifyRazorpayCredentialsWorkflow = createWorkflow(
  "verify-razorpay-credentials",
  function () {
    const result = verifyRazorpayCredentialsStep()
    return new WorkflowResponse(result)
  }
)
