/**
 * Public API of `medusa-plugin-razorpay-payments` (import path
 * `medusa-plugin-razorpay-payments/lib`).
 *
 * Application code and companion plugins (such as `mercur-plugin-razorpay-payouts`)
 * use these to talk to Razorpay directly: the API client and its errors,
 * signature checks, currency conversion, and the runtime-config hooks that let
 * keys saved in the admin reach the providers. The payment provider class is
 * exported too, for tests and for apps that want to extend it.
 *
 * Medusa itself doesn't load this file: it loads the payment provider from
 * `medusa-plugin-razorpay-payments/providers/razorpay`, and the plugin's module,
 * routes and workflows from the plugin root. To read the effective keys from a
 * workflow step, use `resolveRazorpayCredentials` from
 * `medusa-plugin-razorpay-payments/lib/credentials`.
 */
export {
  RazorpayClient,
  RazorpayError,
  RAZORPAY_API_ORIGIN,
  parseRazorpayError,
} from "./client"
export type { RazorpayClientConfig } from "./client"
export { currencyExponent, fromSubunits, toSubunits } from "./currency"
export { verifyPaymentSignature, verifyWebhookSignature } from "./signature"
export {
  setRazorpayConfigResolver,
  clearRazorpayConfigResolver,
  hasRazorpayConfigResolver,
  invalidateRazorpayConfig,
  getRazorpayRuntimeConfig,
  mergeRazorpayOptions,
  registerRazorpayFeature,
  hasRazorpayFeature,
} from "./runtime"
export type {
  RazorpayRuntimeConfig,
  RazorpayConfigResolver,
  RazorpayFeature,
} from "./runtime"
export type * from "./types"

export { RazorpayPaymentProviderService } from "../providers/razorpay/service"
