/**
 * Sidebar groups this plugin adds to the Mercur admin's settings menu.
 *
 * Declares a "Payments" group, placed after the built-in General group
 * (rank 0) and before Developer (rank 1). The Razorpay page joins it through
 * `group: "payments"` in its route config. Another plugin can declare the
 * same id to share the heading.
 *
 * Medusa's own admin doesn't read this file; there the page is listed under
 * Extensions. Only a type is imported from Mercur's SDK (erased at build time),
 * so Medusa stores don't need Mercur installed.
 */
import type { NavigationConfig } from "@mercurjs/dashboard-sdk"

const navigation: NavigationConfig<"payments"> = {
  groups: [
    {
      id: "payments",
      label: "razorpay.navGroup",
      translationNs: "translation",
      rank: 0.6,
    },
  ],
}

export default navigation
