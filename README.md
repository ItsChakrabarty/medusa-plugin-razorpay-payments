# medusa-plugin-razorpay-payments

[Razorpay](https://razorpay.com) payments for [Medusa v2](https://medusajs.com) stores and [Mercur](https://mercurjs.com) marketplaces, packaged as a [Medusa plugin](https://docs.medusajs.com/learn/fundamentals/plugins). Customers pay with UPI, cards, netbanking and wallets through Razorpay Standard Checkout.

- Creates a Razorpay **order** per payment session and gives the storefront what Checkout needs.
- **Verifies payments on the server**: on "place order" it asks Razorpay which payments exist on the order (with your secret key), so the browser's success callback alone never completes an order.
- **Capture**: works with Razorpay's default auto-capture (nothing extra is sent) and with manual capture.
- **Refunds**: full and partial, with Medusa's idempotency key forwarded as `X-Refund-Idempotency`.
- **Webhooks**: `payment.authorized`, `payment.captured`, `order.paid` and `payment.failed`, verified with `X-Razorpay-Signature` over the raw body.
- **Currencies**: handles Razorpay's 0-, 2- and 3-decimal currencies.

Running a Mercur marketplace? Add [`mercur-plugin-razorpay-payouts`](https://github.com/ItsChakrabarty/mercur-plugin-razorpay-payouts) on top to pay sellers through Razorpay Route with the same keys.

What the plugin adds to your app:

| Part | What it does |
|---|---|
| Payment provider (`medusa-plugin-razorpay-payments/providers/razorpay`) | Razorpay Checkout payments. Provider id `pp_razorpay_razorpay`. |
| Settings module (`razorpaySettings`) | Stores the keys; the key secret and webhook secret are encrypted with AES-256-GCM and never returned. |
| Admin API | `GET`/`POST /admin/razorpay/settings`, `POST /admin/razorpay/verify` (read-only key check). |
| Admin screen | Keys, webhook URL and a connection test. Medusa admin: **Settings → Extensions → Razorpay**. Mercur admin: **Settings → Payments → Razorpay**. |
| Workflows | `updateRazorpaySettingsWorkflow`, `verifyRazorpayCredentialsWorkflow` (from `medusa-plugin-razorpay-payments/workflows`). |

> This is a community package, not an official Razorpay, Medusa or Mercur product.

## Install

```bash
npm install medusa-plugin-razorpay-payments
# or: yarn add / pnpm add / bun add
```

Requires Node 20+ and Medusa 2.5 or later. Mercur is optional: the plugin works in any Medusa store, and in Mercur 2.4+ marketplaces it also places its page under a **Payments** settings group. Tested with Medusa 2.22 and Mercur 2.4.

## Configure

Add the plugin, and register its payment provider, in `medusa-config.ts`:

```ts
module.exports = defineConfig({
  // ...
  plugins: [
    {
      resolve: "medusa-plugin-razorpay-payments",
      options: {
        // Encrypts the saved key secret and webhook secret. Use a long random value
        // and keep it stable: changing it makes saved secrets unreadable.
        encryptionSecret: process.env.SETTINGS_ENCRYPTION_SECRET,
        // True when RAZORPAY_KEY_ID/SECRET are set, so the admin can show "using env keys".
        envKeysConfigured: !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      },
    },
  ],
  modules: [
    {
      resolve: "@medusajs/medusa/payment",
      options: {
        providers: [
          {
            resolve: "medusa-plugin-razorpay-payments/providers/razorpay",
            id: "razorpay", // provider id becomes pp_razorpay_razorpay
            options: {
              runtimeConfig: true, // read keys saved in the admin
              // Optional fallbacks; keys saved in the admin win.
              keyId: process.env.RAZORPAY_KEY_ID,
              keySecret: process.env.RAZORPAY_KEY_SECRET,
              webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
            },
          },
        ],
      },
    },
  ],
})
```

Then run the plugin's migration:

```bash
npx medusa db:migrate
```

In the admin, open the **Razorpay** settings page, paste the key id, key secret and webhook secret, switch Razorpay on and save. **Test connection** checks the keys with a read-only request. Finally, add Razorpay to your regions (**Settings → Regions → edit → Payment providers**).

### Plugin options

| Option | Type | Description |
|---|---|---|
| `encryptionSecret` | `string` | Secret for encrypting saved secrets. **Required in production**, at least 32 random characters: the app won't start without it. In development it falls back to `COOKIE_SECRET`, then a built-in value, with a warning. Generate one with `openssl rand -base64 32`. |
| `envKeysConfigured` | `boolean` | Whether env variables provide keys, for the admin's "using env keys" note. |

### Provider options

| Option | Description |
|---|---|
| `runtimeConfig` | Read keys saved in the admin. Static keys become optional fallbacks. |
| `keyId` | API key id (`rzp_test_…` / `rzp_live_…`). Public; sent to the storefront. |
| `keySecret` | API key secret. Server-only. |
| `webhookSecret` | Secret set on the Razorpay webhook. |
| `merchantName` | Business name shown in Checkout. |
| `baseUrl` | API origin override (proxy or mock). Default `https://api.razorpay.com`. |
| `timeoutMs` | Request timeout. Default 15000. |

### How admin keys reach the provider

The settings module registers a resolver with the provider at startup. Runtime values override static ones field by field (empty values are ignored), and switching Razorpay off in the admin turns the provider off. Results are cached for 30 seconds per process, and saving in the admin clears the cache. Companion plugins such as `mercur-plugin-razorpay-payouts` read the same settings.

To use your own storage instead of the admin screen, skip the `plugins` entry and use the hooks from `medusa-plugin-razorpay-payments/lib`:

```ts
import { setRazorpayConfigResolver, invalidateRazorpayConfig } from "medusa-plugin-razorpay-payments/lib"

setRazorpayConfigResolver(async () => {
  const s = await loadSettings() // decrypt here
  return s.enabled
    ? { keyId: s.keyId, keySecret: s.keySecret, webhookSecret: s.webhookSecret }
    : { enabled: false }
})

// after saving new settings
invalidateRazorpayConfig()
```

### Webhook

In the Razorpay Dashboard → Webhooks, add (the admin screen shows the full URL):

- **URL:** `https://<backend>/hooks/payment/razorpay_razorpay`
- **Events:** `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`
- **Secret:** the same value as the webhook secret saved in the admin

Razorpay doesn't accept `localhost` webhook URLs. With `mercur-plugin-razorpay-payouts` installed, the screen also shows the payouts webhook.

## Storefront

The payment session's `data` contains only public values:

```ts
{ razorpay_order_id, amount /* sub-units */, currency, key_id, merchant_name, session_id }
```

Open Checkout with them and place the order in the handler:

```js
const rzp = new window.Razorpay({
  key: data.key_id,
  amount: data.amount,
  currency: data.currency,
  order_id: data.razorpay_order_id,
  name: data.merchant_name,
  handler: () => placeOrder(), // the backend verifies the payment with Razorpay
})
rzp.open()
```

Load `https://checkout.razorpay.com/v1/checkout.js` first.

## How Medusa operations map to Razorpay

| Medusa | Razorpay |
|---|---|
| `initiatePayment` | `POST /v1/orders` (amount in sub-units, `notes.session_id`) |
| `updatePayment` | New order when the amount or currency changed (orders are immutable) |
| `authorizePayment` / `getPaymentStatus` | `GET /v1/orders/{id}/payments` → `captured`, `authorized` or `pending` |
| `capturePayment` | No-op when already captured, else `POST /v1/payments/{id}/capture` |
| `refundPayment` | `POST /v1/payments/{id}/refund` |
| `cancelPayment` | No API exists to void; Razorpay auto-refunds uncaptured payments after the capture window |
| `deletePayment` | No-op (orders can't be deleted) |



## Helpers

`RazorpayClient`, `verifyPaymentSignature`, `verifyWebhookSignature`, `toSubunits` / `fromSubunits` and `currencyExponent` are exported from `medusa-plugin-razorpay-payments/lib` for your own code. In a workflow step, `resolveRazorpayCredentials` from `medusa-plugin-razorpay-payments/lib/credentials` returns the effective keys.

## Development

```bash
npm install
npm run build        # server code + one admin bundle for both panels, into .medusa/server
npm run check-types  # server code, tests and the admin screen
npm test             # vitest; Razorpay is mocked at the HTTP layer
```

To try changes in an app, add the plugin to the app's `package.json` (`"medusa-plugin-razorpay-payments": "workspace:*"` in a monorepo, or `npx medusa plugin:publish` + `npx medusa plugin:add medusa-plugin-razorpay-payments` with yalc), rebuild the plugin after each change and restart the app. In a Bun workspace, use the hoisted linker (`[install] linker = "hoisted"` in `bunfig.toml`) so the plugin and the app share one copy of Medusa.

### How the admin screen works in both panels

The screen is built once (by Mercur's CLI) into `.medusa/server/src/admin/index.mjs`. The Mercur admin reads that file directly, including `_navigation.ts` (the Payments group). Medusa's admin loads `medusa-admin.mjs` (the package's `./admin` export), which re-exports the same build in the shape Medusa expects. API calls go through Medusa's JS SDK and use whichever login the panel has: Mercur's token, Medusa's token in JWT mode, or Medusa's session cookie. Texts come from the panel's translations when it has them, otherwise from the plugin's bundled English.

## License

[MIT](./LICENSE)
