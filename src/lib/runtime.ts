/**
 * Runtime configuration: Razorpay keys supplied while the app is running.
 *
 * Options in `medusa-config.ts` are fixed at startup. An application can register
 * a resolver (for example one that reads keys an operator saved in the admin)
 * and the provider calls it before each Razorpay operation, so keys can change
 * without a restart.
 *
 * The resolver lives on `globalThis` under a well-known symbol, so the app and
 * the provider share it even if bundling loads this package twice.
 */
import type { RazorpayOptions } from "./types"

/** Settings supplied at runtime. Empty values never override static options. */
export interface RazorpayRuntimeConfig {
  /** `false` turns Razorpay off even when static keys exist. */
  enabled?: boolean
  keyId?: string
  keySecret?: string
  webhookSecret?: string
  merchantName?: string
}

/** A function returning the current runtime configuration. */
export type RazorpayConfigResolver = () =>
  | RazorpayRuntimeConfig
  | null
  | undefined
  | Promise<RazorpayRuntimeConfig | null | undefined>

/** Shared state behind the functions below. */
interface RuntimeState {
  resolver?: RazorpayConfigResolver
  ttlMs: number
  cached?: { value: RazorpayRuntimeConfig | undefined; at: number }
  inflight?: Promise<RazorpayRuntimeConfig | undefined>
  /** Optional features that companion plugins have announced (see registerRazorpayFeature). */
  features?: Set<RazorpayFeature>
}

/** Global registry key; `Symbol.for` returns the same symbol in every copy of the package. */
const STATE_KEY = Symbol.for("medusa-plugin-razorpay-payments/runtime-config")

/**
 * Returns the process-wide state, creating it on first use.
 *
 * @returns The shared state object.
 */
function state_(): RuntimeState {
  const registry = globalThis as unknown as Record<
    symbol,
    RuntimeState | undefined
  >
  return (registry[STATE_KEY] ??= { ttlMs: 30_000 })
}

/**
 * Registers the function the provider calls to read runtime configuration.
 * Registering again replaces the previous resolver and clears the cache.
 *
 * @param resolver - Returns current settings; decrypt secrets here.
 * @param opts.ttlMs - How long a result is reused (default 30000 ms). In
 *   multi-process deployments this is how fast other processes see changes.
 */
export function setRazorpayConfigResolver(
  resolver: RazorpayConfigResolver,
  opts: { ttlMs?: number } = {}
): void {
  const s = state_()
  s.resolver = resolver
  s.ttlMs = opts.ttlMs ?? 30_000
  s.cached = undefined
  s.inflight = undefined
}

/** Removes the resolver; the provider goes back to its static options only. */
export function clearRazorpayConfigResolver(): void {
  const s = state_()
  s.resolver = undefined
  s.cached = undefined
  s.inflight = undefined
}

/** Drops the cached configuration in this process; call it after saving new settings. */
export function invalidateRazorpayConfig(): void {
  const s = state_()
  s.cached = undefined
  s.inflight = undefined
}

/**
 * Tells whether a resolver is registered.
 *
 * @returns `true` after {@link setRazorpayConfigResolver} and before clearing.
 */
export function hasRazorpayConfigResolver(): boolean {
  return !!state_().resolver
}

/**
 * Returns the runtime configuration, from cache when fresh. Concurrent callers
 * share one resolver call; on resolver failure the last good value is reused.
 *
 * @returns The configuration, or `undefined` without a resolver or value.
 * @throws What the resolver throws when there is no cached value to fall back to.
 */
export async function getRazorpayRuntimeConfig(): Promise<
  RazorpayRuntimeConfig | undefined
> {
  const s = state_()
  if (!s.resolver) {
    return undefined
  }
  if (s.cached && Date.now() - s.cached.at < s.ttlMs) {
    return s.cached.value
  }
  if (!s.inflight) {
    const resolver = s.resolver
    s.inflight = (async () => {
      try {
        const value = (await resolver()) ?? undefined
        s.cached = { value, at: Date.now() }
        return value
      } catch (error) {
        if (s.cached) {
          return s.cached.value
        }
        throw error
      } finally {
        s.inflight = undefined
      }
    })()
  }
  return s.inflight
}

/**
 * Tells whether a runtime value should override a static one.
 *
 * @param value - Runtime value.
 * @returns `false` for `undefined`, `null` and `""`.
 */
function isSet_(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ""
}

/**
 * Applies runtime configuration on top of static options.
 *
 * @param base - Static options from `medusa-config.ts`.
 * @param runtime - Runtime configuration, if any.
 * @returns The options to use. With `enabled: false`, all keys are removed, so
 *   the provider reports Razorpay as not configured.
 */
export function mergeRazorpayOptions(
  base: RazorpayOptions,
  runtime?: RazorpayRuntimeConfig
): RazorpayOptions {
  if (!runtime) {
    return base
  }
  if (runtime.enabled === false) {
    return {
      ...base,
      keyId: undefined,
      keySecret: undefined,
      webhookSecret: undefined,
    }
  }
  return {
    ...base,
    keyId: isSet_(runtime.keyId) ? runtime.keyId : base.keyId,
    keySecret: isSet_(runtime.keySecret) ? runtime.keySecret : base.keySecret,
    webhookSecret: isSet_(runtime.webhookSecret)
      ? runtime.webhookSecret
      : base.webhookSecret,
    merchantName: isSet_(runtime.merchantName)
      ? runtime.merchantName
      : base.merchantName,
  }
}

/**
 * Optional features that companion plugins can add on top of payments.
 * `route-payouts`: seller payouts through Razorpay Route (mercur-plugin-razorpay-payouts).
 */
export type RazorpayFeature = "route-payouts"

/**
 * Announces that a companion plugin is installed, so the admin screen can show
 * the extra setup it needs (for Route payouts, a second webhook URL). Called by
 * the companion's provider when Medusa loads it. Safe to call more than once.
 *
 * @param feature - The feature being enabled.
 */
export function registerRazorpayFeature(feature: RazorpayFeature): void {
  const state = state_()
  ;(state.features ??= new Set()).add(feature)
}

/**
 * Tells whether a companion plugin has announced a feature in this process.
 *
 * @param feature - The feature to check.
 * @returns True once {@link registerRazorpayFeature} was called for it.
 */
export function hasRazorpayFeature(feature: RazorpayFeature): boolean {
  return state_().features?.has(feature) ?? false
}
