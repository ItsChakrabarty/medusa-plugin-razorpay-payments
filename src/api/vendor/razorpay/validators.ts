/**
 * Request validation for the vendor Razorpay routes, applied in
 * `src/api/middlewares.ts`. Mirrors `validateRouteKyc` in the provider package,
 * so most mistakes are caught here with field-level messages.
 */
import { z } from "@medusajs/framework/zod"
import { ROUTE_BUSINESS_TYPES } from "../../../lib"

/** Trimmed, required text. */
const required = (max: number) => z.string().trim().min(1).max(max)

/**
 * Seller KYC for Razorpay Route. PAN and the bank account number are forwarded
 * to Razorpay and not stored by the app.
 */
export const VendorRazorpayPayoutDetails = z.object({
  legal_business_name: z.string().trim().min(4).max(200),
  business_type: z.enum(ROUTE_BUSINESS_TYPES as [string, ...string[]]),
  contact_name: z.string().trim().min(4).max(255),
  email: z.email(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{8,20}$/, "Use a phone number like +91 98765 43210"),
  category: z.string().trim().max(100).optional(),
  subcategory: z.string().trim().max(100).optional(),
  address: z.object({
    street1: required(100),
    street2: z.string().trim().max(100).optional(),
    city: required(100),
    state: z.string().trim().min(2).max(32),
    postal_code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "Use a 6-digit PIN code"),
  }),
  business_pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([A-Z]{3}[CHFATBJGLP][A-Z]\d{4}[A-Z])?$/, "Not a valid PAN")
    .optional(),
  gst: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, "Not a valid GSTIN")
    .optional(),
  stakeholder: z.object({
    name: required(255),
    pan: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}P[A-Z]\d{4}[A-Z]$/, "Not a valid personal PAN"),
  }),
  bank: z.object({
    account_number: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{5,20}$/, "5 to 20 letters or digits"),
    ifsc: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Not a valid IFSC"),
    beneficiary_name: required(120),
  }),
})

export type VendorRazorpayPayoutDetailsType = z.infer<
  typeof VendorRazorpayPayoutDetails
>
