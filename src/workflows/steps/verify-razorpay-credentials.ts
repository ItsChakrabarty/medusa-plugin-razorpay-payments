/**
 * Workflow step that checks the saved Razorpay keys work.
 */
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError } from "@medusajs/framework/utils"
import { RazorpayClient, RazorpayError } from "../../lib"

import { resolveRazorpayCredentials } from "../../lib/credentials"

/** Result of a successful check. */
export type VerifyRazorpayCredentialsResult = {
  key_id: string
  mode: "test" | "live" | null
}

/**
 * Calls Razorpay's read-only `GET /v1/orders?count=1` with the effective keys
 * (saved in the admin, falling back to RAZORPAY_* env variables). Nothing is
 * created, so there is nothing to compensate.
 *
 * @returns The key id that was checked and whether it is a test or live key.
 * @throws MedusaError (`INVALID_DATA`) when keys are missing or Razorpay rejects them.
 */
export const verifyRazorpayCredentialsStep = createStep(
  "verify-razorpay-credentials",
  async (_input: void, { container }) => {
    const credentials = await resolveRazorpayCredentials(container)

    try {
      await new RazorpayClient(credentials).verifyCredentials()
    } catch (error) {
      const reason =
        error instanceof RazorpayError ? error.message : String(error)
      throw new MedusaError(MedusaError.Types.INVALID_DATA, reason)
    }

    const mode = credentials.keyId.startsWith("rzp_test_")
      ? "test"
      : credentials.keyId.startsWith("rzp_live_")
        ? "live"
        : null
    return new StepResponse<VerifyRazorpayCredentialsResult>({
      key_id: credentials.keyId,
      mode,
    })
  }
)
