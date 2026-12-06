/**
 * Service of the Razorpay settings module.
 *
 * It stores the marketplace's Razorpay keys (one row), encrypts the key secret
 * and webhook secret at rest, gives the admin a masked view and feeds decrypted
 * settings to the `medusa-plugin-razorpay-payments` provider through its
 * runtime-config resolver.
 *
 * Writes are only reached through the `update-razorpay-settings` workflow, whose
 * step also clears the provider's cached config.
 */
import {
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaService,
} from "@medusajs/framework/utils"
import type { Context, Logger } from "@medusajs/framework/types"
import {
  setRazorpayConfigResolver,
  type RazorpayRuntimeConfig,
} from "../../lib"

import {
  decryptSecret,
  encryptSecret,
  resolveEncryptionSecret,
  secretHint,
} from "../../lib/secret-crypto"
import { RazorpayConfig } from "./models/razorpay-config"
import type {
  RazorpayConfigDTO,
  RazorpaySettingsInput,
  RazorpaySettingsModuleOptions,
  RazorpaySettingsView,
} from "./types"

/** Columns that can be written (everything except ids and timestamps). */
type WritableRow = Partial<
  Omit<RazorpayConfigDTO, "id" | "created_at" | "updated_at" | "deleted_at">
>

/**
 * Trims text and turns empty input into `null`, so clearing a field stores
 * "not set" rather than an empty string.
 *
 * @param value - Text from the admin form.
 * @returns Trimmed text, or `null`.
 */
function emptyToNull_(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

/**
 * Tells test keys from live keys by their prefix.
 *
 * @param keyId - The key id.
 * @returns `test`, `live`, or null for anything else.
 */
function keyMode_(keyId: string | null | undefined): "test" | "live" | null {
  if (keyId?.startsWith("rzp_test_")) return "test"
  if (keyId?.startsWith("rzp_live_")) return "live"
  return null
}

/**
 * Module service. `MedusaService` generates `listRazorpayConfigs`,
 * `createRazorpayConfigs`, `updateRazorpayConfigs`, `deleteRazorpayConfigs` and
 * the rest; the custom methods add encryption, masking and the single-row convention.
 */
export default class RazorpaySettingsModuleService extends MedusaService({
  RazorpayConfig,
}) {
  /** Secret that secrets are encrypted with. */
  protected readonly secret_: string
  /** Whether env variables provide keys (for the admin's "Using env keys" badge). */
  protected readonly envKeys_: boolean
  /** Medusa's logger, when available. */
  protected readonly logger_?: Logger

  /**
   * Called once per process when Medusa loads the module. It registers this
   * service as the Razorpay provider's runtime-config resolver, which is how
   * keys saved in the admin reach the payment provider.
   *
   * @param container - The module's container; `logger` is used if present.
   * @param options - Plugin options from `medusa-config.ts` (Medusa passes a plugin's options to its modules).
   */
  constructor(
    container: Record<string, unknown>,
    options: RazorpaySettingsModuleOptions = {}
  ) {
    // MedusaService needs the exact constructor arguments it was called with.
    // eslint-disable-next-line prefer-rest-params
    super(...arguments)
    this.logger_ = container.logger as Logger | undefined
    this.envKeys_ = !!options.envKeysConfigured
    // Refuses to start in production without a strong secret (see
    // resolveEncryptionSecret); falls back with a warning in development.
    this.secret_ = resolveEncryptionSecret({
      encryptionSecret: options.encryptionSecret,
      label: "Razorpay settings",
      warn: (message) => this.logger_?.warn(message),
    })

    // The provider calls this (cached for 30 s per process) before each Razorpay call.
    setRazorpayConfigResolver(() => this.getRuntimeConfig(), {
      ttlMs: 30_000,
    })
  }

  /**
   * Returns the settings row, or null before anything is saved. If several rows
   * exist (which shouldn't happen), the oldest one wins.
   *
   * @param sharedContext - Medusa context, injected by `@InjectManager`.
   * @returns The stored row, secrets still encrypted.
   */
  @InjectManager()
  async getConfigRow(
    @MedusaContext() sharedContext: Context = {}
  ): Promise<RazorpayConfigDTO | null> {
    const [row] = await this.listRazorpayConfigs(
      {},
      { take: 1, order: { created_at: "ASC" } },
      sharedContext
    )
    return row ?? null
  }

  /**
   * Returns the settings for the admin, with secrets masked.
   *
   * @param sharedContext - Medusa context, injected by `@InjectManager`.
   * @returns The masked view (defaults when nothing is saved yet).
   */
  @InjectManager()
  async getAdminView(
    @MedusaContext() sharedContext: Context = {}
  ): Promise<RazorpaySettingsView> {
    return this.toView_(await this.getConfigRow(sharedContext))
  }

  /**
   * Returns the settings as the provider's runtime config, with secrets decrypted.
   *
   * @param sharedContext - Medusa context, injected by `@InjectManager`.
   * @returns The runtime config, or `undefined` before anything is saved (the
   *   provider then uses env keys only). When switched off: `{ enabled: false }`.
   */
  @InjectManager()
  async getRuntimeConfig(
    @MedusaContext() sharedContext: Context = {}
  ): Promise<RazorpayRuntimeConfig | undefined> {
    const row = await this.getConfigRow(sharedContext)
    if (!row) {
      return undefined
    }
    if (!row.enabled) {
      return { enabled: false }
    }
    return {
      enabled: true,
      keyId: row.key_id ?? undefined,
      keySecret: decryptSecret(row.key_secret, this.secret_) ?? undefined,
      webhookSecret:
        decryptSecret(row.webhook_secret, this.secret_) ?? undefined,
      merchantName: row.merchant_name ?? undefined,
    }
  }

  /**
   * Saves settings, creating the row on first save. Omitted fields keep their
   * value; new secrets are encrypted before storage.
   *
   * @param input - Validated input from the admin.
   * @param sharedContext - Medusa context, injected by `@InjectTransactionManager`.
   * @returns The masked view of the saved settings.
   */
  @InjectTransactionManager()
  async saveSettings(
    input: RazorpaySettingsInput,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<RazorpaySettingsView> {
    const existing = await this.getConfigRow(sharedContext)
    const data: WritableRow = {}

    if (input.enabled !== undefined) {
      data.enabled = input.enabled
    }
    if (input.key_id !== undefined) {
      data.key_id = emptyToNull_(input.key_id)
    }
    if (input.merchant_name !== undefined) {
      data.merchant_name = emptyToNull_(input.merchant_name)
    }
    // Secrets: remove when asked, replace when a new value is given, else keep.
    if (input.clear_key_secret) {
      data.key_secret = null
    } else if (input.key_secret) {
      data.key_secret = encryptSecret(input.key_secret.trim(), this.secret_)
    }
    if (input.clear_webhook_secret) {
      data.webhook_secret = null
    } else if (input.webhook_secret) {
      data.webhook_secret = encryptSecret(
        input.webhook_secret.trim(),
        this.secret_
      )
    }

    if (existing) {
      await this.updateRazorpayConfigs(
        { id: existing.id, ...data },
        sharedContext
      )
    } else {
      await this.createRazorpayConfigs(data, sharedContext)
    }
    return this.toView_(await this.getConfigRow(sharedContext))
  }

  /**
   * Puts back an earlier state of the settings; used by the workflow's
   * compensation to undo a save.
   *
   * @param previous - The row before the save, or `null` when there was none
   *   (then the row the save created is deleted).
   * @param sharedContext - Medusa context, injected by `@InjectTransactionManager`.
   */
  @InjectTransactionManager()
  async restoreConfigRow(
    previous: RazorpayConfigDTO | null,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<void> {
    const current = await this.getConfigRow(sharedContext)
    if (!previous) {
      if (current) {
        await this.deleteRazorpayConfigs(current.id, sharedContext)
      }
      return
    }
    // Timestamps are managed by the database; restore only the content columns.
    const { created_at, updated_at, deleted_at, ...content } = previous
    void created_at
    void updated_at
    void deleted_at
    await this.updateRazorpayConfigs(content, sharedContext)
  }

  /**
   * Builds the admin view. Secrets are decrypted only to compute hints; plain
   * values never leave this method.
   *
   * @param row - The stored row, or `null`.
   * @returns The masked view.
   */
  protected toView_(row: RazorpayConfigDTO | null): RazorpaySettingsView {
    /**
     * Describes one stored secret without revealing it.
     *
     * @param token - The stored ciphertext.
     * @returns Whether it is set, a hint, and whether it is unreadable.
     */
    const secretView = (token: string | null | undefined) => {
      const plain = decryptSecret(token, this.secret_)
      return {
        set: !!token,
        hint: secretHint(plain),
        unreadable: !!token && !plain,
      }
    }

    return {
      configured: !!row,
      enabled: !!row?.enabled,
      key_id: row?.key_id ?? null,
      mode: keyMode_(row?.key_id),
      key_secret: secretView(row?.key_secret),
      webhook_secret: secretView(row?.webhook_secret),
      merchant_name: row?.merchant_name ?? null,
      env_fallback: this.envKeys_,
      updated_at: row?.updated_at
        ? new Date(row.updated_at).toISOString()
        : null,
    }
  }
}
