# mercur-plugin-razorpay

[Razorpay](https://razorpay.com) for [Medusa v2](https://medusajs.com) and [Mercur](https://mercurjs.com) marketplaces, packaged as a [Medusa plugin](https://docs.medusajs.com/learn/fundamentals/plugins). Customers pay with UPI, cards, netbanking and wallets through Razorpay Standard Checkout, and sellers are paid out through Razorpay Route.

**Payments:**
- Creates a Razorpay **order** per payment session and gives the storefront what Checkout needs.
- **Verifies payments on the server**: on "place order" it asks Razorpay which payments exist on the order (with your secret key), so the browser's success callback alone never completes an order.
- **Capture**: works with Razorpay's default auto-capture (nothing extra is sent) and with manual capture.
- **Refunds**: full and partial, with Medusa's idempotency key forwarded as `X-Refund-Idempotency`.
- **Webhooks**: `payment.authorized`, `payment.captured`, `order.paid` and `payment.failed`, verified with `X-Razorpay-Signature` over the raw body.
- **Currencies**: handles Razorpay's 0-, 2- and 3-decimal currencies.

**Seller payouts (Mercur):** Route linked accounts, transfers from the customer's payment, reversals after refunds and Route webhooks.

What the plugin adds to your app:

| Part | What it does |
|---|---|
| Payment provider (`mercur-plugin-razorpay/providers/razorpay`) | Razorpay Checkout payments. Provider id `pp_razorpay_razorpay`. |
| Payout provider (`mercur-plugin-razorpay/providers/razorpay-route`) | Razorpay Route payouts for Mercur's payout module. |
| Settings module (`razorpaySettings`) | Stores the keys; the key secret and webhook secret are encrypted with AES-256-GCM and never returned. |
| Admin API | `GET`/`POST /admin/razorpay/settings`, `POST /admin/razorpay/verify` (read-only key check). |
| Vendor API | `POST /vendor/razorpay/payout-account` (open a Route account from KYC), `POST /vendor/razorpay/payout-details` (correct details). |
| Admin screen | **Settings → Razorpay**: keys, webhook URLs, test connection. |
| Vendor screen | **Settings → Razorpay payouts**: sellers enter business, PAN and bank details and see their payout status. |
| Subscribers | Start a payout when an order is fulfilled (`order.fulfillment_created`), release held payouts on `payment.captured`, reverse on `payment.refunded`. |
| Job | `retry-payouts`, every 30 minutes: retries payouts and reversals that are on hold or failed. |
| Workflows | `updateRazorpaySettingsWorkflow`, `verifyRazorpayCredentialsWorkflow`, `createRazorpayPayoutAccountWorkflow`, `updateRazorpayPayoutDetailsWorkflow` (from `mercur-plugin-razorpay/workflows`). |

> This is a community package, not an official Razorpay, Medusa or Mercur product.

## Install

```bash
npm install mercur-plugin-razorpay
# or: yarn add / pnpm add / bun add
```

Requires Node 20+, Medusa 2.5 or later and Mercur 2.4 or later. It's tested with Medusa 2.22 and Mercur 2.4.

## Configure

Add the plugin, and register its two providers, in `medusa-config.ts`:

```ts
module.exports = defineConfig({
  // ...
  plugins: [
    {
      resolve: "mercur-plugin-razorpay",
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
            resolve: "mercur-plugin-razorpay/providers/razorpay",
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
    {
      resolve: "@mercurjs/core/modules/payout",
      options: {
        providers: [
          {
            resolve: "mercur-plugin-razorpay/providers/razorpay-route",
            id: "razorpay", // pop_razorpay-route_razorpay
            options: {
              runtimeConfig: true,
              keyId: process.env.RAZORPAY_KEY_ID,
              keySecret: process.env.RAZORPAY_KEY_SECRET,
              webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
              directTransfers: false, // see "Payouts and reversals"
            },
          },
        ],
        // Route has no hosted onboarding: sellers use the vendor panel page.
        onboarding: { returnUrl: "https://vendor.example.com/seller/settings/razorpay-payouts" },
      },
    },
  ],
})
```

Then run the plugin's migration:

```bash
npx medusa db:migrate
```

In the admin, open **Settings → Razorpay**, paste the key id, key secret and webhook secret, switch Razorpay on and save. **Test connection** checks the keys with a read-only request. Finally, add Razorpay to your regions (**Settings → Regions → edit → Payment providers**).

Leave out the payout module entry if you only want payments; the vendor screen then has nothing to do.

### Plugin options

| Option | Type | Description |
|---|---|---|
| `encryptionSecret` | `string` | Secret for encrypting saved secrets. **Required in production**, at least 32 random characters: the app won't start without it. In development it falls back to `COOKIE_SECRET`, then a built-in value, with a warning. Generate one with `openssl rand -base64 32`. |
| `envKeysConfigured` | `boolean` | Whether env variables provide keys, for the admin's "using env keys" note. |

### Provider options

Both providers take the same options.

| Option | Description |
|---|---|
| `runtimeConfig` | Read keys saved in the admin. Static keys become optional fallbacks. |
| `keyId` | API key id (`rzp_test_…` / `rzp_live_…`). Public; sent to the storefront. |
| `keySecret` | API key secret. Server-only. |
| `webhookSecret` | Secret set on the Razorpay webhooks. |
| `merchantName` | Business name shown in Checkout (payment provider). |
| `baseUrl` | API origin override (proxy or mock). Default `https://api.razorpay.com`. |
| `timeoutMs` | Request timeout. Default 15000. |
| `directTransfers` | Payout provider only: pay from your balance when a payment can't be transferred from. |

### How admin keys reach the providers

The settings module registers a resolver with both providers at startup. Runtime values override static ones field by field (empty values are ignored), and switching Razorpay off in the admin turns both providers off. Results are cached for 30 seconds per process, and saving in the admin clears the cache.

To use your own storage instead of the admin screen, skip the `plugins` entry and use the hooks from `mercur-plugin-razorpay/lib`:

```ts
import { setRazorpayConfigResolver, invalidateRazorpayConfig } from "mercur-plugin-razorpay/lib"

setRazorpayConfigResolver(async () => {
  const s = await loadSettings() // decrypt here
  return s.enabled
    ? { keyId: s.keyId, keySecret: s.keySecret, webhookSecret: s.webhookSecret }
    : { enabled: false }
})

// after saving new settings
invalidateRazorpayConfig()
```

### Webhooks

In the Razorpay Dashboard → Webhooks, add two webhooks with the same secret (the admin screen shows both URLs):

| URL | Events |
|---|---|
| `https://<backend>/hooks/payment/razorpay_razorpay` | `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid` |
| `https://<backend>/hooks/payout` | `transfer.processed`, `transfer.failed`, `product.route.activated`, `product.route.needs_clarification`, `product.route.under_review` |

Razorpay doesn't accept `localhost` webhook URLs.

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


## Seller payouts with Razorpay Route (Mercur)

The Route payout provider plugs into Mercur's payout module. Each piece maps like this:

- **Seller account:** a Route linked account.
- **Payout:** a transfer from the customer's captured payment to the seller.
- **Reversal (after a refund):** a transfer reversal.

### Onboarding sellers

Razorpay doesn't host an onboarding page for Route, so the plugin's vendor screen (**Settings → Razorpay payouts**) collects the seller's details and calls `POST /vendor/razorpay/payout-account`, which runs `createRazorpayPayoutAccountWorkflow`. Razorpay needs business details, a PAN, a registered address and a bank account.

To build your own flow instead, open the account with the helper first, then register it with Mercur:

```ts
import {
  RazorpayRouteClient,
  openRouteLinkedAccount,
  validateRouteKyc,
} from "mercur-plugin-razorpay/lib"
import { createPayoutAccountWorkflow } from "@mercurjs/core/workflows"

const kyc = validateRouteKyc(body) // throws with every invalid field listed
const data = await openRouteLinkedAccount(new RazorpayRouteClient(keys), kyc, { mercur_seller_id: sellerId })
await createPayoutAccountWorkflow(container).run({ input: { seller_id: sellerId, data } })
```

> **Don't send KYC to `POST /vendor/payout-accounts`.** Mercur stores the `data` of that request on the account row. The provider refuses raw KYC there, so PAN and bank account numbers never reach your database. `openRouteLinkedAccount` returns only ids, the bank's last 4 digits and IFSC.

To correct details later, sellers re-submit the form (`POST /vendor/razorpay/payout-details`). In your own code, call `applyRouteKyc(client, storedData, kyc)` and then Mercur's `syncPayoutAccountWorkflow`.

Account status comes from the Route product's activation status:

| Route product | Mercur account | Payouts |
|---|---|---|
| no bank account yet | `pending` | off |
| `needs_clarification`, `under_review` | `restricted` | off |
| `activated` | `active` | on |
| `suspended` (or account suspended) | `rejected` | off |

### Payouts and reversals

**Payouts:**
- `createPayout` sends `POST /v1/payments/{id}/transfers`. The source is the Medusa payment's `data.id`, which this package's payment provider sets to the Razorpay payment id.
- Each transfer is INR only, and Razorpay requires the payment to be captured.
- Razorpay has no idempotency key for payment transfers. So the provider tags each transfer with Mercur's idempotency key and returns an existing transfer instead of creating a second one.

**Reversals:**
- `reversePayout` sends `POST /v1/transfers/{id}/reversals`, with the same duplicate check.

**Fees:**
- The sum of all transfers plus Razorpay's fee must fit inside the captured amount, so your commission has to cover Razorpay's fees.

**Refunded payments:**
- Razorpay blocks transfers from a payment once a refund has started.
- With `directTransfers: true`, the provider falls back to `POST /v1/transfers` from your balance. Razorpay Support has to enable this on your account.

**Failures (as Mercur sees them):**
- Razorpay 4xx rejections are reported as `refused`, so Mercur retries with a new key.
- Non-INR payouts, and payouts with no Razorpay payment to transfer from, are `final` (aborted).

### Webhook events

The payout webhook (`/hooks/payout`) events map to Mercur actions:

| Razorpay event | Mercur action |
|---|---|
| `transfer.processed` | `payout.paid` (matched by the payout id in the transfer notes) |
| `transfer.failed` | `payout.failed` |
| `product.route.activated` | `account.activated` |
| `product.route.needs_clarification` | `account.restricted` |
| `product.route.under_review` | `account.updated` |

### Eligibility

Razorpay restricts Route to merchants that meet RBI criteria, such as a turnover threshold, and has discontinued it for other accounts. Confirm Route is enabled on your account before going live.

## Helpers

`RazorpayClient`, `verifyPaymentSignature`, `verifyWebhookSignature`, `toSubunits` / `fromSubunits` and `currencyExponent` are exported from `mercur-plugin-razorpay/lib` for your own code.

## Development

```bash
npm install
npm run build        # mercurjs codegen + plugin build into .medusa/server
npm run check-types  # server code, tests, admin and vendor screens
npm test             # vitest; Razorpay is mocked at the HTTP layer
```

To try changes in an app, add the plugin to the app's `package.json` (`"mercur-plugin-razorpay": "workspace:*"` in a monorepo, or `npx medusa plugin:publish` + `npx medusa plugin:add mercur-plugin-razorpay` with yalc), rebuild the plugin after each change and restart the app. In a Bun workspace, use the hoisted linker (`[install] linker = "hoisted"` in `bunfig.toml`) so the plugin and the app share one copy of Medusa.

## License

[MIT](./LICENSE)
