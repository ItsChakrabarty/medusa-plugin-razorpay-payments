/**
 * Request validation for the Razorpay admin routes, applied in
 * `src/api/middlewares.ts` with `validateAndTransformBody`.
 */
import { z } from "@medusajs/framework/zod"

/**
 * Write-only secret field. Blank means "keep the saved value": the admin never
 * receives stored secrets, so it can't send them back.
 */
const secret = z
  .string()
  .max(500)
  .optional()
  .transform((value) => (value && value.trim() ? value.trim() : undefined))

/** Body of `POST /admin/razorpay/settings`. Omitted fields keep their stored value. */
export const AdminUpdateRazorpaySettings = z.object({
  enabled: z.boolean().optional(),
  key_id: z
    .string()
    .regex(
      /^(rzp_(test|live)_[A-Za-z0-9]+)?$/,
      "Key id starts with rzp_test_ or rzp_live_"
    )
    .nullable()
    .optional(),
  key_secret: secret,
  clear_key_secret: z.boolean().optional(),
  webhook_secret: secret,
  clear_webhook_secret: z.boolean().optional(),
  merchant_name: z.string().max(100).nullable().optional(),
})

export type AdminUpdateRazorpaySettingsType = z.infer<
  typeof AdminUpdateRazorpaySettings
>
