/**
 * Conversion between Medusa amounts (major units, e.g. 499.50 INR) and Razorpay
 * amounts (integer smallest sub-units, e.g. 49950 paise).
 *
 * Razorpay's rules (https://razorpay.com/docs/payments/international-payments):
 * - Most currencies have 2 decimals.
 * - Some have none: the amount is the whole unit.
 * - Some have 3 decimals, and for those the last digit must be 0
 *   (99.991 KWD is sent as 99990).
 */

/** Currencies without a sub-unit: Razorpay amounts are whole units. */
const ZERO_DECIMAL = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
])

/** Currencies with three decimals, where the last digit must be 0. */
const THREE_DECIMAL = new Set(["BHD", "IQD", "JOD", "KWD", "OMR", "TND"])

/**
 * Returns how many decimals Razorpay uses for a currency.
 *
 * @param currency - ISO 4217 code, any case.
 * @returns 0, 2 or 3.
 */
export function currencyExponent(currency: string): 0 | 2 | 3 {
  const code = currency.toUpperCase()
  if (ZERO_DECIMAL.has(code)) return 0
  if (THREE_DECIMAL.has(code)) return 3
  return 2
}

/**
 * Converts a major-unit amount to Razorpay's integer sub-units.
 *
 * Rounding happens at two decimals for three-decimal currencies, which is what
 * makes their last digit 0, as Razorpay requires.
 *
 * @param amount - Amount in major units, e.g. 499.5.
 * @param currency - ISO 4217 code.
 * @returns The integer amount, e.g. 49950.
 * @throws Error when the amount is not a finite, non-negative number.
 */
export function toSubunits(amount: number, currency: string): number {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error(`Invalid amount: ${amount}`)
  }
  switch (currencyExponent(currency)) {
    case 0:
      return Math.round(amount)
    case 3:
      return Math.round(amount * 100) * 10
    default:
      return Math.round(amount * 100)
  }
}

/**
 * Converts Razorpay's integer sub-units back to a major-unit amount.
 *
 * @param subunits - Integer amount from Razorpay, e.g. 49950.
 * @param currency - ISO 4217 code.
 * @returns The amount in major units, e.g. 499.5.
 */
export function fromSubunits(subunits: number, currency: string): number {
  return subunits / 10 ** currencyExponent(currency)
}
