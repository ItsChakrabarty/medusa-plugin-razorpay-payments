/**
 * Signature checks for Razorpay. Both use HMAC-SHA256 with a hex digest and are
 * compared in constant time, so the check can't be used to guess a valid
 * signature byte by byte.
 */
import crypto from "crypto"

/**
 * Computes a hex HMAC-SHA256.
 *
 * @param message - The signed content.
 * @param secret - The HMAC key.
 * @returns Lower-case hex digest.
 */
function hmacHex_(message: string | Buffer, secret: string): string {
  return crypto.createHmac("sha256", secret).update(message).digest("hex")
}

/**
 * Compares two hex strings in constant time.
 *
 * @param expected - The signature we computed.
 * @param received - The signature we were given.
 * @returns `true` only when both are the same length and equal.
 */
function safeEqualHex_(expected: string, received: string): boolean {
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(received, "utf8")
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/**
 * Verifies the signature Razorpay Checkout returns after a successful payment:
 * `HMAC_SHA256(order_id + "|" + razorpay_payment_id, key_secret)`.
 *
 * Use the order id stored on the server, not the one returned by Checkout.
 *
 * @param orderId - The Razorpay order id the server created.
 * @param paymentId - `razorpay_payment_id` from Checkout.
 * @param signature - `razorpay_signature` from Checkout.
 * @param keySecret - The API key secret.
 * @returns `true` when the signature matches.
 */
export function verifyPaymentSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string
): boolean {
  if (!orderId || !paymentId || !signature || !keySecret) {
    return false
  }
  return safeEqualHex_(
    hmacHex_(`${orderId}|${paymentId}`, keySecret),
    signature
  )
}

/**
 * Verifies a webhook: `X-Razorpay-Signature` must equal
 * `HMAC_SHA256(raw request body, webhook secret)`.
 *
 * The body must be the exact bytes Razorpay sent; re-serialised JSON won't match.
 *
 * @param rawBody - Raw request body.
 * @param signature - Value of the `X-Razorpay-Signature` header.
 * @param webhookSecret - Secret set on the webhook in the Razorpay Dashboard.
 * @returns `true` when the signature matches.
 */
export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signature: string | undefined,
  webhookSecret: string
): boolean {
  if (!rawBody || !signature || !webhookSecret) {
    return false
  }
  return safeEqualHex_(hmacHex_(rawBody, webhookSecret), signature)
}
