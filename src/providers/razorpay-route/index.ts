/**
 * Razorpay Route payout provider entry, loaded by Mercur's payout module
 * (`@mercurjs/core/modules/payout`) when `medusa-config.ts` lists
 * `resolve: "mercur-plugin-razorpay/providers/razorpay-route"`.
 *
 * Mercur's provider loader reads `services` from the default export, so this is
 * a plain object rather than Medusa's `ModuleProvider` (payouts are a Mercur
 * module, not a Medusa one). The provider itself lives in `lib/route/provider.ts`
 * so the plugin's workflows can share its helpers.
 */
import { RazorpayRoutePayoutProvider } from "../../lib/route/provider"

/** Registers the provider with Mercur's payout module. */
export default {
  services: [RazorpayRoutePayoutProvider],
}

export { RazorpayRoutePayoutProvider }
