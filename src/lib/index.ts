/**
 * Public API of `mercur-plugin-razorpay` (import path `mercur-plugin-razorpay/lib`).
 *
 * Application code uses these to talk to Razorpay directly: the API client and
 * its errors, signature checks, currency conversion, the runtime-config hooks
 * that let keys saved in the admin reach the providers, and the Razorpay Route
 * helpers (linked accounts, KYC validation). The provider classes are exported
 * too, for tests and for apps that want to extend them.
 *
 * Medusa itself does not load this file: it loads the providers from
 * `mercur-plugin-razorpay/providers/razorpay` and
 * `mercur-plugin-razorpay/providers/razorpay-route`, and the plugin's module,
 * routes, workflows, subscribers and jobs from the plugin root.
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
  invalidateRazorpayConfig,
  getRazorpayRuntimeConfig,
  mergeRazorpayOptions,
} from "./runtime"
export type { RazorpayRuntimeConfig, RazorpayConfigResolver } from "./runtime"
export type * from "./types"

export { RazorpayRoutePayoutProvider, RoutePayoutError } from "./route/provider"
export { RazorpayRouteClient } from "./route/client"
export {
  ROUTE_BUSINESS_TYPES,
  applyRouteKyc,
  linkedAccountBody,
  openRouteLinkedAccount,
  validateRouteKyc,
} from "./route/onboarding"
export type { RouteAccountData } from "./route/onboarding"
export type * from "./route/types"

export { RazorpayPaymentProviderService } from "../providers/razorpay/service"
