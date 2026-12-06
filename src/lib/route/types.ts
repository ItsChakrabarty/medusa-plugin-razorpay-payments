/**
 * Types for Razorpay Route seller payouts.
 *
 * Two groups:
 * - The payout-provider contract, mirroring Mercur's `IPayoutProvider` from
 *   `@mercurjs/types` structurally, so this package needs no Mercur dependency.
 * - Razorpay Route API entities, named after Razorpay's own fields.
 */
import type { BigNumberInput } from "@medusajs/framework/types"

// ---- Mercur payout-provider contract (structural copy) ----------------------------

/** Account statuses Mercur understands (`PayoutAccountStatus`). */
export type PayoutAccountStatusValue =
  "pending" | "active" | "restricted" | "rejected"

/** Payout statuses Mercur understands (`PayoutStatus`). */
export type PayoutStatusValue =
  "pending" | "on_hold" | "processing" | "paid" | "failed" | "aborted"

/** Webhook actions Mercur understands (`PayoutWebhookAction`). */
export type PayoutWebhookActionValue =
  | "not_supported"
  | "account.updated"
  | "account.activated"
  | "account.restricted"
  | "account.rejected"
  | "payout.paid"
  | "payout.failed"
  | "payout.reversed"

/** Per-call hints from Mercur, today only an idempotency key. */
export interface PayoutProviderContext {
  idempotency_key?: string
  [key: string]: unknown
}

/** Reference to a provider account: its provider id and stored data. */
export interface PayoutAccountRef {
  id: string
  data: Record<string, unknown>
}

/** What Mercur stores about an account's outstanding requirements. */
export interface PayoutAccountRequirements {
  currently_due: string[]
  past_due: string[]
  pending_verification: string[]
}

/** Result of `createAccount` / `retrieveAccount`. */
export interface PayoutAccountOutput {
  id: string
  status: PayoutAccountStatusValue
  payouts_enabled: boolean
  charges_enabled: boolean
  details_submitted: boolean
  disabled_reason: string | null
  requirements: PayoutAccountRequirements
  data: Record<string, unknown>
}

/** Input of `createAccount`. `data` carries the seller's KYC from the vendor form. */
export interface PayoutCreateAccountInput {
  context?: PayoutProviderContext
  data?: Record<string, unknown>
  country?: string
  business_type?: "individual" | "company"
  business_profile?: {
    name?: string | null
    url?: string | null
    support_email?: string | null
    support_phone?: string | null
  }
  metadata?: Record<string, string>
}

/** Input of `retrieveAccount` and `deleteAccount`. */
export interface PayoutAccountInput {
  context?: PayoutProviderContext
  account: PayoutAccountRef
}

/** Input of `createOnboarding`. */
export interface PayoutOnboardingInput extends PayoutAccountInput {
  refresh_url: string
  return_url: string
}

/** Result of `createOnboarding`: where to send the seller. */
export interface PayoutLinkOutput {
  url: string
  expires_at?: Date | null
  data: Record<string, unknown>
}

/** Input of `createPayout`. Amounts are in major units (e.g. 499.50 INR). */
export interface PayoutCreateInput {
  context?: PayoutProviderContext
  account: PayoutAccountRef
  amount: BigNumberInput
  currency_code: string
  /** The Medusa payment the order was paid with; `data.id` is the Razorpay payment id. */
  source_payment?: { id: string; data: Record<string, unknown> } | null
  group?: string | null
  metadata?: Record<string, string>
}

/** Input of `reversePayout`: the payout's provider id and data, and the amount to take back. */
export interface PayoutReverseInput {
  context?: PayoutProviderContext
  payout: { id: string; data: Record<string, unknown> }
  amount: BigNumberInput
  currency_code: string
  metadata?: Record<string, string>
}

/** Result of `createPayout` / `reversePayout`. */
export interface PayoutOutput {
  id: string
  status: PayoutStatusValue
  data: Record<string, unknown>
}

/** Raw webhook as Mercur's `/hooks/payout` route passes it. */
export interface PayoutWebhookInput {
  data: Record<string, unknown>
  rawData: string | Buffer
  headers: Record<string, unknown>
}

/** Result of `getWebhookActionAndData`. */
export interface PayoutWebhookResult {
  action: PayoutWebhookActionValue
  data?: { id: string; payout_id?: string; status_reason?: string }
}

// ---- Seller KYC, as collected by the vendor form ------------------------------------

/** Razorpay linked-account business types. */
export type RouteBusinessType =
  | "individual"
  | "proprietorship"
  | "partnership"
  | "private_limited"
  | "public_limited"
  | "llp"
  | "ngo"
  | "trust"
  | "society"
  | "not_yet_registered"
  | "educational_institutes"
  | "other"

/**
 * Everything Razorpay needs to open a Route linked account. Sent by the vendor
 * form in `data` of `POST /vendor/payout-accounts`. PAN and the full bank account
 * number are passed to Razorpay and never stored by the provider.
 */
export interface RouteKycInput {
  legal_business_name: string
  business_type: RouteBusinessType
  contact_name: string
  email: string
  /** Phone with or without country code. */
  phone: string
  /** Razorpay profile category, e.g. `ecommerce`. */
  category: string
  /** Razorpay profile subcategory, e.g. `ecommerce_marketplace`. */
  subcategory: string
  address: {
    street1: string
    street2?: string
    city: string
    /** Indian state name or code, e.g. `KARNATAKA` or `KA`. */
    state: string
    /** 6-digit PIN code. */
    postal_code: string
  }
  /** Business PAN (optional for individuals and proprietors). */
  business_pan?: string
  gst?: string
  stakeholder: {
    /** Name as on the PAN card. */
    name: string
    /** Personal PAN (4th character `P`). */
    pan: string
  }
  bank: {
    account_number: string
    ifsc: string
    beneficiary_name: string
  }
}

// ---- Razorpay Route API entities ------------------------------------------------------

/** A linked account (`acc_...`). */
export interface RouteAccount {
  id: string
  type?: string
  status?: "created" | "suspended" | string
  email?: string
  legal_business_name?: string
  business_type?: string
  notes?: Record<string, string> | unknown[]
}

/** A stakeholder (`sth_...`). */
export interface RouteStakeholder {
  id: string
  entity: "stakeholder"
  name?: string
}

/** Route product activation states. */
export type RouteActivationStatus =
  | "requested"
  | "needs_clarification"
  | "under_review"
  | "activated"
  | "suspended"

/** One outstanding requirement on a product configuration. */
export interface RouteRequirement {
  field_reference?: string
  resolution_url?: string
  status?: string
  reason_code?: string
  description?: string
}

/** A Route product configuration (`acc_prd_...`). */
export interface RouteProduct {
  id: string
  product_name: string
  activation_status: RouteActivationStatus
  account_id?: string
  requirements?: RouteRequirement[]
  active_configuration?: {
    settlements?: {
      account_number?: string | null
      ifsc_code?: string | null
      beneficiary_name?: string | null
    }
  }
}

/** Transfer states. */
export type RouteTransferStatus =
  | "created"
  | "pending"
  | "processed"
  | "failed"
  | "reversed"
  | "partially_reversed"

/** A transfer (`trf_...`). */
export interface RouteTransfer {
  id: string
  entity: "transfer"
  status: RouteTransferStatus
  source?: string
  recipient: string
  amount: number
  currency: string
  amount_reversed?: number
  notes?: Record<string, string> | unknown[]
  on_hold?: boolean
  recipient_settlement_id?: string | null
  processed_at?: number | null
  error?: {
    code?: string | null
    description?: string | null
    reason?: string | null
  } | null
  created_at: number
}

/** A transfer reversal (`rvrsl_...`). */
export interface RouteReversal {
  id: string
  entity: "reversal"
  transfer_id: string
  amount: number
  currency: string
  notes?: Record<string, string> | unknown[]
  created_at: number
}

/** Options of the Route payout provider, set in `medusa-config.ts`. */
export interface RazorpayRouteOptions {
  keyId?: string
  keySecret?: string
  webhookSecret?: string
  /**
   * Read keys at runtime through `setRazorpayConfigResolver` (the same resolver
   * the payment provider uses), so admin-saved keys work for payouts too.
   */
  runtimeConfig?: boolean
  /**
   * Fall back to direct transfers (`POST /v1/transfers`) when a payment can't be
   * transferred from (e.g. it has a refund). Needs Razorpay Support to enable
   * direct transfers on your account. Default false.
   */
  directTransfers?: boolean
  /** API origin override (proxy or mock). Default `https://api.razorpay.com`. */
  baseUrl?: string
  /** Request timeout in ms. Default 15000. */
  timeoutMs?: number
}
