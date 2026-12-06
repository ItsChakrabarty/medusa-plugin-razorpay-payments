/**
 * Data model of the Razorpay settings. The table holds a single row: the
 * marketplace's one Razorpay account.
 */
import { model } from "@medusajs/framework/utils"

/**
 * Razorpay settings saved from the admin.
 *
 * `key_id` is public (Razorpay Checkout needs it in the browser) and is stored as
 * plain text. `key_secret` and `webhook_secret` hold AES-256-GCM ciphertext (see
 * `src/lib/secret-crypto.ts`) and are never returned by the admin API.
 */
export const RazorpayConfig = model.define("razorpay_config", {
  id: model.id({ prefix: "rzpcfg" }).primaryKey(),
  enabled: model.boolean().default(false),
  key_id: model.text().nullable(),
  key_secret: model.text().nullable(),
  webhook_secret: model.text().nullable(),
  merchant_name: model.text().nullable(),
})
