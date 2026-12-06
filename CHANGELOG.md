# Changelog

## 0.1.1

- Security: the settings module now refuses to start in production unless `encryptionSecret` is set and at least 32 characters long. Before, it silently fell back to `COOKIE_SECRET` or a built-in value that is public in this repository, so saved keys could be decrypted by anyone with a database copy. Development keeps the fallbacks, with a warning.
- New export `resolveEncryptionSecret` (in `lib/secret-crypto`).

## 0.1.0

- First release, as a Medusa plugin (`mercur-plugin-razorpay`).
- Payment provider (`mercur-plugin-razorpay/providers/razorpay`): orders, server-side payment verification, capture (auto-capture aware), full and partial refunds, and webhooks verified with `X-Razorpay-Signature`.
- Currency sub-unit conversion for 0-, 2- and 3-decimal currencies.
- Payment session data includes `id` (the Razorpay payment id), so Mercur can transfer from the payment.
- Razorpay Route payout provider for Mercur (`mercur-plugin-razorpay/providers/razorpay-route`): linked-account onboarding, transfers from payments with duplicate protection, an optional direct-transfer fallback, reversals and Route webhooks. It refuses raw KYC in `createAccount`, so PAN and bank account numbers aren't stored.
- Settings module that stores the key secret and webhook secret encrypted (AES-256-GCM) and feeds the keys to both providers at runtime.
- Admin API (`/admin/razorpay/settings`, `/admin/razorpay/verify`) and a **Settings → Razorpay** screen for the Mercur admin panel.
- Vendor API (`/vendor/razorpay/payout-account`, `/vendor/razorpay/payout-details`) and a **Settings → Razorpay payouts** screen for the Mercur vendor panel.
- Subscribers that start, release and reverse seller payouts, and a `retry-payouts` job every 30 minutes.
- `RazorpayClient`, signature helpers, Route helpers and runtime-config hooks exported from `mercur-plugin-razorpay/lib`.
