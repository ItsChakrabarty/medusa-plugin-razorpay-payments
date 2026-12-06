/**
 * Types of the Razorpay settings module: module options, the stored row (derived
 * from the data model), the admin view and the save input.
 */
import type { InferTypeOf } from "@medusajs/framework/types"

import type { RazorpayConfig } from "./models/razorpay-config"

/** Options of the module: the plugin options set in `medusa-config.ts` under `plugins`. */
export type RazorpaySettingsModuleOptions = {
  /**
   * Secret used to encrypt stored secrets. Changing it makes saved secrets
   * unreadable. Required in production (at least 32 characters).
   */
  encryptionSecret?: string
  /** Whether RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are set, shown in the admin as a fallback. */
  envKeysConfigured?: boolean
}

/** One stored settings row, typed from the data model. Secrets are ciphertext. */
export type RazorpayConfigDTO = InferTypeOf<typeof RazorpayConfig>

/** Status of a write-only secret, as shown in the admin. */
type SecretView = {
  /** Whether a value is saved (encrypted). */
  set: boolean
  /** Last four characters, e.g. "••••ab12". Null when none is saved. */
  hint: string | null
  /** True when the saved value can't be decrypted (the encryption secret changed). */
  unreadable: boolean
}

/** What the admin receives. It never contains secrets. */
export type RazorpaySettingsView = {
  /** False until the settings are saved the first time. */
  configured: boolean
  enabled: boolean
  /** Public key id, shown in full. */
  key_id: string | null
  /** `test` for `rzp_test_` keys, `live` for `rzp_live_` keys, else null. */
  mode: "test" | "live" | null
  key_secret: SecretView
  webhook_secret: SecretView
  merchant_name: string | null
  /** True when env variables provide keys, used if none are saved here. */
  env_fallback: boolean
  updated_at: string | null
}

/** What the admin sends when saving. Omitted fields keep their stored value. */
export type RazorpaySettingsInput = {
  enabled?: boolean
  key_id?: string | null
  /** New key secret; omit to keep the saved one. */
  key_secret?: string
  /** Remove the saved key secret. */
  clear_key_secret?: boolean
  /** New webhook secret; omit to keep the saved one. */
  webhook_secret?: string
  /** Remove the saved webhook secret. */
  clear_webhook_secret?: boolean
  merchant_name?: string | null
}
