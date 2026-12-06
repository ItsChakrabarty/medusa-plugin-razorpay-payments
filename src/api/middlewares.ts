/**
 * Route middlewares of the plugin: body validation for the Razorpay admin and
 * vendor routes. Medusa merges these with the app's own middlewares.
 */
import { defineMiddlewares } from "@medusajs/medusa"
import { validateAndTransformBody } from "@medusajs/framework/http"

import { AdminUpdateRazorpaySettings } from "./admin/razorpay/validators"
import { VendorRazorpayPayoutDetails } from "./vendor/razorpay/validators"

export default defineMiddlewares({
  routes: [
    {
      // Save Razorpay settings: validate the key id format; blank secrets → "keep".
      method: ["POST"],
      matcher: "/admin/razorpay/settings",
      middlewares: [validateAndTransformBody(AdminUpdateRazorpaySettings)],
    },
    {
      // Seller sets up Razorpay Route payouts: validate KYC formats (PAN, IFSC, PIN).
      method: ["POST"],
      matcher: "/vendor/razorpay/payout-account",
      middlewares: [validateAndTransformBody(VendorRazorpayPayoutDetails)],
    },
    {
      // Seller re-submits Razorpay Route details: same validation.
      method: ["POST"],
      matcher: "/vendor/razorpay/payout-details",
      middlewares: [validateAndTransformBody(VendorRazorpayPayoutDetails)],
    },
  ],
})
