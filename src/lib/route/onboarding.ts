/**
 * Seller onboarding for Razorpay Route.
 *
 * Razorpay has no hosted onboarding page for linked accounts, so the platform
 * collects KYC (business details, PAN, address, bank account) and submits it
 * through four API calls: create account → stakeholder → request Route product →
 * set settlement bank account. This file validates that input and performs the
 * calls, so the same code serves first-time setup and later corrections.
 */
import type { RazorpayRouteClient } from "./client"
import type { RouteBusinessType, RouteKycInput, RouteProduct } from "./types"

/** Business types Razorpay accepts for linked accounts. */
export const ROUTE_BUSINESS_TYPES: RouteBusinessType[] = [
  "individual",
  "proprietorship",
  "partnership",
  "private_limited",
  "public_limited",
  "llp",
  "ngo",
  "trust",
  "society",
  "not_yet_registered",
  "educational_institutes",
  "other",
]

/** Personal PAN: 5 letters, 4 digits, 1 letter; the 4th character is `P`. */
const PERSONAL_PAN = /^[A-Z]{3}P[A-Z]\d{4}[A-Z]$/
/** Business PAN: same shape, 4th character one of C H F A T B J G L P. */
const BUSINESS_PAN = /^[A-Z]{3}[CHFATBJGLP][A-Z]\d{4}[A-Z]$/
/** Indian Financial System Code: 4 letters, a zero, 6 letters or digits. */
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/
/** 15-character GSTIN. */
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

/**
 * Narrows an unknown value to a plain object.
 *
 * @param value - Any value.
 * @returns The value as an object, or `{}` when it isn't one.
 */
function asRecord_(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/**
 * Checks and normalises seller KYC (trims, upper-cases PAN/IFSC/GST, keeps only
 * phone digits). It never echoes PAN or account numbers in error messages.
 *
 * @param data - Untrusted input, e.g. `data` from `POST /vendor/payout-accounts`.
 * @returns The validated KYC.
 * @throws Error listing every invalid or missing field.
 */
export function validateRouteKyc(data: unknown): RouteKycInput {
  const d = asRecord_(data)
  const addr = asRecord_(d.address)
  const holder = asRecord_(d.stakeholder)
  const bank = asRecord_(d.bank)
  const problems: string[] = []

  /**
   * Reads a trimmed string field and records it as missing when empty.
   *
   * @param value - Raw value.
   * @param name - Field name for the error message.
   * @param required - Whether an empty value is a problem.
   * @returns The trimmed string ("" when missing).
   */
  const text = (value: unknown, name: string, required = true): string => {
    const v = typeof value === "string" ? value.trim() : ""
    if (required && !v) problems.push(`${name} is required`)
    return v
  }

  const kyc: RouteKycInput = {
    legal_business_name: text(d.legal_business_name, "legal_business_name"),
    business_type: text(d.business_type, "business_type") as RouteBusinessType,
    contact_name: text(d.contact_name, "contact_name"),
    email: text(d.email, "email"),
    phone: text(d.phone, "phone").replace(/\D/g, ""),
    category: text(d.category, "category", false) || "ecommerce",
    subcategory:
      text(d.subcategory, "subcategory", false) || "ecommerce_marketplace",
    address: {
      street1: text(addr.street1, "address.street1"),
      street2: text(addr.street2, "address.street2", false) || undefined,
      city: text(addr.city, "address.city"),
      state: text(addr.state, "address.state").toUpperCase(),
      postal_code: text(addr.postal_code, "address.postal_code"),
    },
    business_pan:
      text(d.business_pan, "business_pan", false).toUpperCase() || undefined,
    gst: text(d.gst, "gst", false).toUpperCase() || undefined,
    stakeholder: {
      name: text(holder.name, "stakeholder.name"),
      pan: text(holder.pan, "stakeholder.pan").toUpperCase(),
    },
    bank: {
      account_number: text(bank.account_number, "bank.account_number").replace(
        /\s/g,
        ""
      ),
      ifsc: text(bank.ifsc, "bank.ifsc").toUpperCase(),
      beneficiary_name: text(bank.beneficiary_name, "bank.beneficiary_name"),
    },
  }

  // Format checks, only for values that are present (missing ones are already reported).
  if (kyc.business_type && !ROUTE_BUSINESS_TYPES.includes(kyc.business_type)) {
    problems.push("business_type is not a Razorpay business type")
  }
  if (kyc.legal_business_name && kyc.legal_business_name.length < 4) {
    problems.push("legal_business_name needs at least 4 characters")
  }
  if (kyc.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(kyc.email)) {
    problems.push("email is not valid")
  }
  // Accept 10-digit Indian numbers with or without the 91 country code.
  if (kyc.phone.length === 12 && kyc.phone.startsWith("91")) {
    kyc.phone = kyc.phone.slice(2)
  }
  if (kyc.phone && (kyc.phone.length < 8 || kyc.phone.length > 15)) {
    problems.push("phone must have 8 to 15 digits")
  }
  if (kyc.address.postal_code && !/^\d{6}$/.test(kyc.address.postal_code)) {
    problems.push("address.postal_code must be a 6-digit PIN code")
  }
  if (kyc.stakeholder.pan && !PERSONAL_PAN.test(kyc.stakeholder.pan)) {
    problems.push("stakeholder.pan is not a valid personal PAN")
  }
  if (kyc.business_pan && !BUSINESS_PAN.test(kyc.business_pan)) {
    problems.push("business_pan is not a valid PAN")
  }
  if (kyc.gst && !GSTIN.test(kyc.gst)) {
    problems.push("gst is not a valid GSTIN")
  }
  if (kyc.bank.ifsc && !IFSC.test(kyc.bank.ifsc)) {
    problems.push("bank.ifsc is not a valid IFSC")
  }
  if (
    kyc.bank.account_number &&
    !/^[A-Za-z0-9]{5,20}$/.test(kyc.bank.account_number)
  ) {
    problems.push("bank.account_number must be 5 to 20 letters or digits")
  }

  if (problems.length) {
    throw new Error(`Invalid Razorpay payout details: ${problems.join("; ")}.`)
  }
  return kyc
}

/**
 * Builds the linked-account body from KYC.
 *
 * @param kyc - Validated KYC.
 * @param notes - Notes to attach, e.g. the Mercur payout account id.
 * @returns The body for `POST /v2/accounts`.
 */
export function linkedAccountBody(
  kyc: RouteKycInput,
  notes: Record<string, string> = {}
): Record<string, unknown> {
  // Razorpay's legal_info accepts PAN and GST; omit the object when neither is given.
  const legalInfo = {
    ...(kyc.business_pan ? { pan: kyc.business_pan } : {}),
    ...(kyc.gst ? { gst: kyc.gst } : {}),
  }
  return {
    email: kyc.email,
    phone: kyc.phone,
    type: "route",
    legal_business_name: kyc.legal_business_name,
    business_type: kyc.business_type,
    contact_name: kyc.contact_name,
    profile: {
      category: kyc.category,
      subcategory: kyc.subcategory,
      addresses: {
        registered: {
          street1: kyc.address.street1,
          ...(kyc.address.street2 ? { street2: kyc.address.street2 } : {}),
          city: kyc.address.city,
          state: kyc.address.state,
          postal_code: kyc.address.postal_code,
          country: "IN",
        },
      },
    },
    ...(Object.keys(legalInfo).length ? { legal_info: legalInfo } : {}),
    ...(Object.keys(notes).length ? { notes } : {}),
  }
}

/** Ids and safe-to-store details of an onboarded seller. No PAN, no full account number. */
export interface RouteAccountData extends Record<string, unknown> {
  razorpay_account_id: string
  stakeholder_id?: string
  product_id?: string
  activation_status?: string
  legal_business_name?: string
  business_type?: string
  contact_name?: string
  email?: string
  bank?: { last4: string; ifsc: string; beneficiary_name: string }
  /** Onboarding steps that still need to run (set when a step failed). */
  pending_steps?: string[]
  /** Last error from an onboarding step, for the vendor panel. */
  last_error?: string
}

/**
 * Submits (or re-submits) KYC for an existing linked account: updates the account
 * details, creates or updates the stakeholder, requests the Route product if
 * needed and sets the settlement bank account.
 *
 * Each step runs even if an earlier one fails, so as much as possible is saved;
 * failed steps are listed in `pending_steps` and the first error in `last_error`.
 *
 * @param client - Route client.
 * @param current - Stored data of the account (at least `razorpay_account_id`).
 * @param kyc - Validated KYC.
 * @param opts.skipAccountUpdate - Skip the account PATCH (right after creation).
 * @returns Updated stored data and the latest product configuration, if any.
 */
export async function applyRouteKyc(
  client: RazorpayRouteClient,
  current: RouteAccountData,
  kyc: RouteKycInput,
  opts: { skipAccountUpdate?: boolean } = {}
): Promise<{ data: RouteAccountData; product?: RouteProduct }> {
  const data: RouteAccountData = {
    ...current,
    legal_business_name: kyc.legal_business_name,
    business_type: kyc.business_type,
    contact_name: kyc.contact_name,
    email: kyc.email,
    pending_steps: [],
    last_error: undefined,
  }
  let product: RouteProduct | undefined

  /**
   * Runs one onboarding step, recording failure instead of throwing.
   *
   * @param name - Step name for `pending_steps`.
   * @param fn - The API call(s) of the step.
   */
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (error) {
      data.pending_steps!.push(name)
      data.last_error ??= (error as Error).message
    }
  }

  if (!opts.skipAccountUpdate) {
    await step("account", async () => {
      // The account type and email can't change after creation; send the rest.
      const { email: _email, type: _type, ...body } = linkedAccountBody(kyc)
      void _email
      void _type
      await client.updateLinkedAccount(data.razorpay_account_id, body)
    })
  }

  await step("stakeholder", async () => {
    const body = {
      name: kyc.stakeholder.name,
      email: kyc.email,
      kyc: { pan: kyc.stakeholder.pan },
    }
    if (data.stakeholder_id) {
      await client.updateStakeholder(
        data.razorpay_account_id,
        data.stakeholder_id,
        body
      )
    } else {
      data.stakeholder_id = (
        await client.createStakeholder(data.razorpay_account_id, body)
      ).id
    }
  })

  await step("product", async () => {
    if (!data.product_id) {
      product = await client.requestRouteProduct(data.razorpay_account_id)
      data.product_id = product.id
    }
  })

  if (data.product_id) {
    await step("bank", async () => {
      product = await client.updateRouteSettlements(
        data.razorpay_account_id,
        data.product_id!,
        {
          account_number: kyc.bank.account_number,
          ifsc_code: kyc.bank.ifsc,
          beneficiary_name: kyc.bank.beneficiary_name,
        }
      )
      // Keep only what identifies the account to the seller, never the full number.
      data.bank = {
        last4: kyc.bank.account_number.slice(-4),
        ifsc: kyc.bank.ifsc,
        beneficiary_name: kyc.bank.beneficiary_name,
      }
    })
  } else {
    data.pending_steps!.push("bank")
  }

  if (product) {
    data.activation_status = product.activation_status
  }
  if (!data.pending_steps!.length) {
    delete data.pending_steps
    delete data.last_error
  }
  return { data, product }
}

/**
 * Opens a Route linked account for a seller from their KYC: creates the account,
 * then runs {@link applyRouteKyc} (stakeholder, Route product, bank account).
 *
 * Call this before Mercur's `createPayoutAccount` and pass the returned data
 * there. The KYC stays in memory: the result holds only ids and safe details
 * (bank last 4 digits and IFSC, never PAN or the full account number).
 *
 * If a step after the account exists fails, the result still carries the
 * `razorpay_account_id`, with `pending_steps` and `last_error`, so the seller can finish
 * later instead of creating a duplicate account.
 *
 * @param client - Route client.
 * @param kyc - Validated KYC (see {@link validateRouteKyc}).
 * @param notes - Notes for the account, e.g. `{ mercur_seller_id }`.
 * @returns Safe data to store on the payout account.
 * @throws Error when Razorpay refuses to create the account (nothing was created).
 */
export async function openRouteLinkedAccount(
  client: RazorpayRouteClient,
  kyc: RouteKycInput,
  notes: Record<string, string> = {}
): Promise<RouteAccountData> {
  let accountId: string
  try {
    accountId = (
      await client.createLinkedAccount(linkedAccountBody(kyc, notes))
    ).id
  } catch (error) {
    throw new Error(
      `Could not create the Razorpay linked account: ${(error as Error).message}`
    )
  }
  const { data } = await applyRouteKyc(
    client,
    { razorpay_account_id: accountId },
    kyc,
    {
      skipAccountUpdate: true,
    }
  )
  return data
}
