/**
 * Vendor page: Settings → Razorpay payouts.
 *
 * Razorpay Route has no hosted onboarding, so sellers enter their business, PAN,
 * address and bank details here:
 * - No payout account yet → the form creates one through
 *   `POST /vendor/razorpay/payout-account`, which opens the Razorpay linked
 *   account first and stores only safe details (not Mercur's generic endpoint,
 *   which would store the PAN and account number on the account row).
 * - Account exists → the page shows its status and requirements, and the form
 *   re-submits details through `POST /vendor/razorpay/payout-details`.
 *
 * PAN and the full account number are only sent, never displayed back: the API
 * returns the bank's last 4 digits and IFSC only. All text comes from
 * `src/i18n/en.json` under `razorpayPayouts`.
 */
import { useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import {
  Button,
  Container,
  Heading,
  Input,
  Label,
  Select,
  StatusBadge,
  Text,
  toast,
} from "@medusajs/ui"
import { CurrencyDollar } from "@medusajs/icons"
import type { RouteConfig } from "@mercurjs/dashboard-sdk"
import type { InferClientOutput } from "@mercurjs/client"

import { client } from "../../../lib/client"

/** Sidebar entry under Settings. The label is an i18n key in the default namespace. */
export const config: RouteConfig = {
  label: "razorpayPayouts.title",
  icon: CurrencyDollar,
  translationNs: "translation",
}

/** Breadcrumb shown in the top bar. */
export const handle = {
  breadcrumb: () => "Razorpay payouts",
}

/** Business types Razorpay accepts (kept local so no server code is bundled). */
const BUSINESS_TYPES = [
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
] as const

/** The seller's payout account, from `GET /vendor/payout-accounts` (scoped to the seller). */
type MyAccount = InferClientOutput<
  typeof client.vendor.payoutAccounts.query
>["payout_accounts"][number]

/** What the provider stores on the account (safe fields only). */
type AccountData = {
  razorpay_account_id?: string
  legal_business_name?: string
  business_type?: string
  contact_name?: string
  email?: string
  bank?: { last4?: string; ifsc?: string; beneficiary_name?: string }
  requirements?: Array<{ field?: string | null; description?: string | null }>
  last_error?: string
}

/** Flat form state; converted to Razorpay's nested shape on submit. */
type Form = {
  legal_business_name: string
  business_type: string
  contact_name: string
  email: string
  phone: string
  business_pan: string
  gst: string
  street1: string
  street2: string
  city: string
  state: string
  postal_code: string
  owner_name: string
  owner_pan: string
  account_number: string
  ifsc: string
  beneficiary_name: string
}

/** An empty form; sensitive fields always start blank. */
const EMPTY_FORM: Form = {
  legal_business_name: "",
  business_type: "proprietorship",
  contact_name: "",
  email: "",
  phone: "",
  business_pan: "",
  gst: "",
  street1: "",
  street2: "",
  city: "",
  state: "",
  postal_code: "",
  owner_name: "",
  owner_pan: "",
  account_number: "",
  ifsc: "",
  beneficiary_name: "",
}

/**
 * Converts the flat form to the KYC shape the API and provider expect.
 * Optional fields are omitted when blank.
 *
 * @param f - Form state.
 * @returns The KYC payload.
 */
function toKyc(f: Form) {
  return {
    legal_business_name: f.legal_business_name.trim(),
    business_type: f.business_type,
    contact_name: f.contact_name.trim(),
    email: f.email.trim(),
    phone: f.phone.trim(),
    ...(f.business_pan.trim() ? { business_pan: f.business_pan.trim() } : {}),
    ...(f.gst.trim() ? { gst: f.gst.trim() } : {}),
    address: {
      street1: f.street1.trim(),
      ...(f.street2.trim() ? { street2: f.street2.trim() } : {}),
      city: f.city.trim(),
      state: f.state.trim(),
      postal_code: f.postal_code.trim(),
    },
    stakeholder: { name: f.owner_name.trim(), pan: f.owner_pan.trim() },
    bank: {
      account_number: f.account_number.trim(),
      ifsc: f.ifsc.trim(),
      beneficiary_name: f.beneficiary_name.trim(),
    },
  }
}

/**
 * Extracts a displayable message from a client error.
 *
 * @param e - Error thrown by the typed client (carries the backend's message).
 * @param fallback - Text when the error has none.
 * @returns The message.
 */
function errorMessage(e: unknown, fallback: string): string {
  return (e as { message?: string })?.message || fallback
}

/**
 * The page. Loads the seller's payout account (flags and stored data), shows its
 * status, and offers the create or update form.
 *
 * States: loading, load error (with retry), no account (create form), account
 * (status + update form).
 */
export default function RazorpayPayoutsPage() {
  const { t } = useTranslation()
  const [account, setAccount] = useState<MyAccount | null>(null)
  const [data, setData] = useState<AccountData>({})
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [form, setForm] = useState<Form>(EMPTY_FORM)
  const [submitting, setSubmitting] = useState(false)
  /** Incremented to reload after a retry or a successful submit. */
  const [reloadKey, setReloadKey] = useState(0)

  // Load the seller's payout account (a seller has at most one). State is set
  // only in the promise callbacks, and not at all once the page has unmounted.
  useEffect(() => {
    let cancelled = false
    client.vendor.payoutAccounts
      .query()
      .then((list) => {
        if (cancelled) return
        const mine = list.payout_accounts?.[0] ?? null
        const stored = (mine?.data ?? {}) as AccountData
        setAccount(mine)
        setData(stored)
        // Prefill the non-sensitive fields Razorpay already has.
        setForm((f) => ({
          ...f,
          legal_business_name:
            stored.legal_business_name ?? f.legal_business_name,
          business_type: stored.business_type ?? f.business_type,
          contact_name: stored.contact_name ?? f.contact_name,
          email: stored.email ?? f.email,
          beneficiary_name: stored.bank?.beneficiary_name ?? f.beneficiary_name,
          ifsc: stored.bank?.ifsc ?? f.ifsc,
        }))
        setLoadError(null)
        setLoaded(true)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setLoadError(errorMessage(e, t("razorpayPayouts.genericError")))
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey, t])

  /** Reload after a failed load. */
  const retry = () => {
    setLoadError(null)
    setReloadKey((k) => k + 1)
  }

  /**
   * Updates one form field.
   *
   * @param key - Field name.
   * @returns An input change handler.
   */
  const bind = (key: keyof Form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  /**
   * Creates the payout account (first time) or re-submits details (later).
   * Sensitive fields are cleared afterwards so they don't stay in memory.
   */
  const submit = async () => {
    setSubmitting(true)
    try {
      if (account) {
        await client.vendor.razorpay.payoutDetails.mutate(toKyc(form))
        toast.success(t("razorpayPayouts.form.updated"))
      } else {
        await client.vendor.razorpay.payoutAccount.mutate(toKyc(form))
        toast.success(t("razorpayPayouts.form.created"))
      }
      setForm((f) => ({
        ...f,
        owner_pan: "",
        business_pan: "",
        account_number: "",
      }))
      setReloadKey((k) => k + 1)
    } catch (e) {
      toast.error(errorMessage(e, t("razorpayPayouts.genericError")))
    } finally {
      setSubmitting(false)
    }
  }

  if (loadError) {
    return (
      <Container className="px-6 py-4">
        <Heading>{t("razorpayPayouts.title")}</Heading>
        <Text size="small" className="text-ui-fg-error mt-2">
          {t("razorpayPayouts.loadError", { message: loadError })}
        </Text>
        <Button
          size="small"
          variant="secondary"
          className="mt-4"
          onClick={retry}
        >
          {t("razorpayPayouts.retry")}
        </Button>
      </Container>
    )
  }

  if (!loaded) {
    return (
      <Container className="px-6 py-4">
        <Text size="small" className="text-ui-fg-subtle">
          {t("razorpayPayouts.loading")}
        </Text>
      </Container>
    )
  }

  const status = account?.status ?? "none"
  const statusColor =
    status === "active"
      ? "green"
      : status === "rejected"
        ? "red"
        : status === "none"
          ? "grey"
          : "orange"

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <div className="flex items-center justify-between px-6 py-4">
          <div>
            <Heading>{t("razorpayPayouts.title")}</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              {t("razorpayPayouts.description")}
            </Text>
          </div>
          <StatusBadge color={statusColor}>
            {t(`razorpayPayouts.status.${status}`)}
          </StatusBadge>
        </div>
        {account && (
          <div className="flex flex-col gap-y-2 px-6 py-4">
            <Text size="small">
              {account.status === "active"
                ? t("razorpayPayouts.status.payoutsOn")
                : t("razorpayPayouts.status.payoutsOff")}
            </Text>
            {data.bank?.last4 && (
              <Text size="small" className="text-ui-fg-subtle">
                {t("razorpayPayouts.status.bank", {
                  last4: data.bank.last4,
                  ifsc: data.bank.ifsc ?? "",
                })}
              </Text>
            )}
            {!!data.requirements?.length && (
              <div>
                <Text size="small" weight="plus">
                  {t("razorpayPayouts.status.requirements")}
                </Text>
                <ul className="text-ui-fg-subtle list-disc pl-5 text-sm">
                  {/* One line per outstanding Razorpay requirement. */}
                  {data.requirements.map((r, i) => (
                    <li key={`${r.field ?? "req"}-${i}`}>
                      {r.description || r.field}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data.last_error && (
              <Text size="small" className="text-ui-fg-error">
                {t("razorpayPayouts.status.lastError", {
                  message: data.last_error,
                })}
              </Text>
            )}
            {data.razorpay_account_id && (
              <Text size="xsmall" className="text-ui-fg-muted">
                {t("razorpayPayouts.status.account", {
                  id: data.razorpay_account_id,
                })}
              </Text>
            )}
          </div>
        )}
      </Container>

      <Container className="divide-y p-0">
        <div className="px-6 py-4">
          <Heading level="h2">
            {account
              ? t("razorpayPayouts.form.updateTitle")
              : t("razorpayPayouts.form.createTitle")}
          </Heading>
          <Text size="small" className="text-ui-fg-subtle">
            {account
              ? t("razorpayPayouts.form.updateHint")
              : t("razorpayPayouts.privacy")}
          </Text>
        </div>

        <Section title={t("razorpayPayouts.form.business")}>
          <Field label={t("razorpayPayouts.form.legalBusinessName")}>
            <Input
              value={form.legal_business_name}
              onChange={bind("legal_business_name")}
            />
          </Field>
          <Field label={t("razorpayPayouts.form.businessType")}>
            <Select
              value={form.business_type}
              onValueChange={(v) =>
                setForm((f) => ({ ...f, business_type: v }))
              }
            >
              <Select.Trigger>
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                {/* One option per Razorpay business type. */}
                {BUSINESS_TYPES.map((type) => (
                  <Select.Item key={type} value={type}>
                    {t(`razorpayPayouts.businessTypes.${type}`)}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </Field>
          <Field label={t("razorpayPayouts.form.contactName")}>
            <Input value={form.contact_name} onChange={bind("contact_name")} />
          </Field>
          <Field label={t("razorpayPayouts.form.email")}>
            <Input type="email" value={form.email} onChange={bind("email")} />
          </Field>
          <Field label={t("razorpayPayouts.form.phone")}>
            <Input
              value={form.phone}
              placeholder="+91 98765 43210"
              onChange={bind("phone")}
            />
          </Field>
          <Field
            label={t("razorpayPayouts.form.businessPan")}
            hint={t("razorpayPayouts.form.businessPanHint")}
          >
            <Input
              value={form.business_pan}
              autoComplete="off"
              onChange={bind("business_pan")}
            />
          </Field>
          <Field label={t("razorpayPayouts.form.gst")}>
            <Input value={form.gst} onChange={bind("gst")} />
          </Field>
        </Section>

        <Section title={t("razorpayPayouts.form.address")}>
          <Field label={t("razorpayPayouts.form.street1")}>
            <Input value={form.street1} onChange={bind("street1")} />
          </Field>
          <Field label={t("razorpayPayouts.form.street2")}>
            <Input value={form.street2} onChange={bind("street2")} />
          </Field>
          <Field label={t("razorpayPayouts.form.city")}>
            <Input value={form.city} onChange={bind("city")} />
          </Field>
          <Field label={t("razorpayPayouts.form.state")}>
            <Input
              value={form.state}
              placeholder="Karnataka"
              onChange={bind("state")}
            />
          </Field>
          <Field label={t("razorpayPayouts.form.postalCode")}>
            <Input
              value={form.postal_code}
              placeholder="560001"
              onChange={bind("postal_code")}
            />
          </Field>
        </Section>

        <Section title={t("razorpayPayouts.form.owner")}>
          <Field label={t("razorpayPayouts.form.ownerName")}>
            <Input value={form.owner_name} onChange={bind("owner_name")} />
          </Field>
          <Field label={t("razorpayPayouts.form.ownerPan")}>
            {/* PAN is sensitive: no autocomplete, and cleared after submit. */}
            <Input
              value={form.owner_pan}
              autoComplete="off"
              onChange={bind("owner_pan")}
            />
          </Field>
        </Section>

        <Section title={t("razorpayPayouts.form.bank")}>
          <Field label={t("razorpayPayouts.form.accountNumber")}>
            {/* Account number is sensitive: no autocomplete, and cleared after submit. */}
            <Input
              value={form.account_number}
              autoComplete="off"
              onChange={bind("account_number")}
            />
          </Field>
          <Field label={t("razorpayPayouts.form.ifsc")}>
            <Input
              value={form.ifsc}
              placeholder="HDFC0001234"
              onChange={bind("ifsc")}
            />
          </Field>
          <Field label={t("razorpayPayouts.form.beneficiaryName")}>
            <Input
              value={form.beneficiary_name}
              onChange={bind("beneficiary_name")}
            />
          </Field>
        </Section>

        <div className="flex items-center justify-between px-6 py-4">
          <Text size="xsmall" className="text-ui-fg-subtle">
            {t("razorpayPayouts.privacy")}
          </Text>
          <Button onClick={() => void submit()} isLoading={submitting}>
            {account
              ? t("razorpayPayouts.form.submitUpdate")
              : t("razorpayPayouts.form.submitCreate")}
          </Button>
        </div>
      </Container>
    </div>
  )
}

/**
 * A titled group of form fields in a two-column grid.
 *
 * @param props.title - Group heading.
 * @param props.children - The fields.
 */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="px-6 py-4">
      <Text size="small" weight="plus" className="mb-3">
        {title}
      </Text>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{children}</div>
    </div>
  )
}

/**
 * A labelled field with an optional hint.
 *
 * @param props.label - Field label.
 * @param props.hint - Help text under the control.
 * @param props.children - The input control.
 */
function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-y-2">
      <Label size="small" weight="plus">
        {label}
      </Label>
      {children}
      {hint && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {hint}
        </Text>
      )}
    </div>
  )
}
