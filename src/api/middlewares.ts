/**
 * Route middlewares of the plugin: body validation for the Razorpay admin
 * routes. Medusa merges these with the app's own middlewares.
 */
import { defineMiddlewares } from "@medusajs/medusa"
import { validateAndTransformBody } from "@medusajs/framework/http"

import { AdminUpdateRazorpaySettings } from "./admin/razorpay/validators"

export default defineMiddlewares({
  routes: [
    {
      // Save Razorpay settings: validate the key id format; blank secrets → "keep".
      method: ["POST"],
      matcher: "/admin/razorpay/settings",
      middlewares: [validateAndTransformBody(AdminUpdateRazorpaySettings)],
    },
  ],
})
