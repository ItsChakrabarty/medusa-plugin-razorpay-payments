/**
 * Razorpay payment provider entry, loaded by Medusa's payment module when
 * `medusa-config.ts` lists
 * `resolve: "medusa-plugin-razorpay-payments/providers/razorpay"`.
 *
 * Customers pay through Razorpay Checkout (orders, capture, refunds and
 * webhooks); see `./service.ts`.
 */
import { ModuleProvider, Modules } from "@medusajs/framework/utils"

import { RazorpayPaymentProviderService } from "./service"

/** Registers the provider service with Medusa's payment module. */
export default ModuleProvider(Modules.PAYMENT, {
  services: [RazorpayPaymentProviderService],
})

export { RazorpayPaymentProviderService }
