/**
 * Admin page: Settings → Razorpay.
 *
 * Lets an operator enter the Razorpay API keys and webhook secret, turn Razorpay
 * on or off, copy the webhook URL and test the connection. Secrets are
 * write-only: the API returns only a masked hint, and a blank field means
 * "keep the saved value".
 *
 * It works in both Medusa's admin and the Mercur admin. Data flows through the
 * plugin's typed client (`razorpayApi`, built on Medusa's JS SDK), and all text
 * comes from `src/admin/i18n/en.json` under `razorpay`. Seller-payout setup
 * (a second webhook URL and a note) only shows when the API reports that
 * `mercur-plugin-razorpay-payouts` is installed.
 */
import { useEffect, useState, type ReactNode } from "react"

import {
  Badge,
  Button,
  Container,
  Heading,
  Input,
  Label,
  StatusBadge,
  Switch,
  Text,
  toast,
} from "@medusajs/ui"
import { CreditCard } from "@medusajs/icons"
import type { RouteConfig } from "@mercurjs/dashboard-sdk"
import type { AdminRazorpayFeatures } from "../../../../api/admin/razorpay/types"
import type { RazorpaySettingsView } from "../../../../modules/razorpay-settings/types"
import { backendUrl, razorpayApi } from "../../../lib/client"
import { usePluginT } from "../../../lib/i18n"

/** Provider id segment of Medusa's payment webhook route for this provider. */
const WEBHOOK_PATH = "/hooks/payment/razorpay_razorpay"

/** Mercur's payout webhook route, used by Razorpay Route seller payouts (mercur-plugin-razorpay-payouts). */
const PAYOUT_WEBHOOK_PATH = "/hooks/payout"

/**
 * Sidebar entry under Settings. The label is an i18n key in the default
 * namespace. Mercur lists it under the "Payments" group declared in
 * `_navigation.ts`; Medusa's admin ignores `group` and lists it under Extensions.
 */
export const config: RouteConfig = {
  label: "razorpay.title",
  icon: CreditCard,
  translationNs: "translation",
  group: "payments",
}

/** Breadcrumb shown in the top bar. */
export const handle = {
  breadcrumb: () => "Razorpay",
}

/** Settings as returned by `GET /admin/razorpay/settings`. */
type Settings = RazorpaySettingsView

/** Status of one write-only secret in the settings. */
type SecretStatus = Settings["key_secret"]

/** Editable state of the page. Secret fields start blank; blank means "keep". */
type Form = {
  enabled: boolean
  key_id: string
  key_secret: string
  clear_key_secret: boolean
  webhook_secret: string
  clear_webhook_secret: boolean
  merchant_name: string
}

/**
 * Turns the API's settings into editable form state.
 *
 * @param s - Settings from the API.
 * @returns Initial form state with blank secret fields.
 */
function toForm(s: Settings): Form {
  return {
    enabled: s.enabled,
    key_id: s.key_id ?? "",
    key_secret: "",
    clear_key_secret: false,
    webhook_secret: "",
    clear_webhook_secret: false,
    merchant_name: s.merchant_name ?? "",
  }
}

/**
 * Extracts a displayable message from a client error.
 *
 * @param e - Error thrown by the client (the JS SDK's FetchError carries the backend's message).
 * @param fallback - Text when the error has none.
 * @returns The message.
 */
function errorMessage(e: unknown, fallback: string): string {
  return (e as { message?: string })?.message || fallback
}

/**
 * The settings page. Loads the settings on mount, keeps an editable copy, saves
 * everything in one request, and offers a connection test.
 *
 * States: loading, load error (with retry), and loaded.
 */
export default function RazorpaySettingsPage() {
  const t = usePluginT()
  const [settings, setSettings] = useState<Settings | null>(null)
  /** Companion plugins installed in the app; decides which setup to show. */
  const [features, setFeatures] = useState<AdminRazorpayFeatures>({
    route_payouts: false,
  })
  const [form, setForm] = useState<Form | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verifyResult, setVerifyResult] = useState<string | null>(null)
  /** Incremented by Retry to load the settings again. */
  const [reloadKey, setReloadKey] = useState(0)

  // Load the settings on mount and on every retry. State is only set in the
  // promise callbacks, and not at all once the page has unmounted.
  useEffect(() => {
    let cancelled = false
    razorpayApi
      .getSettings()
      .then(({ settings, features }) => {
        if (cancelled) return
        setSettings(settings)
        setFeatures(features)
        setForm(toForm(settings))
        setLoadError(null)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setLoadError(errorMessage(e, t("razorpay.genericError")))
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey, t])

  /** Retry after a failed load. */
  const retry = () => {
    setLoadError(null)
    setReloadKey((k) => k + 1)
  }

  /**
   * Applies a change to the form.
   *
   * @param patch - Fields to change.
   */
  const update = (patch: Partial<Form>) =>
    setForm((f) => (f ? { ...f, ...patch } : f))

  /** Saves all settings. Blank secrets are sent as `undefined`, meaning "keep". */
  const save = async () => {
    if (!form) return
    setSaving(true)
    try {
      const { settings, features } = await razorpayApi.saveSettings({
        enabled: form.enabled,
        key_id: form.key_id.trim() || null,
        key_secret: form.key_secret || undefined,
        clear_key_secret: form.clear_key_secret || undefined,
        webhook_secret: form.webhook_secret || undefined,
        clear_webhook_secret: form.clear_webhook_secret || undefined,
        merchant_name: form.merchant_name.trim() || null,
      })
      setSettings(settings)
      setFeatures(features)
      setForm(toForm(settings))
      setVerifyResult(null)
      toast.success(t("razorpay.saved"))
    } catch (e) {
      toast.error(errorMessage(e, t("razorpay.genericError")))
    } finally {
      setSaving(false)
    }
  }

  /** Asks the backend to test the saved keys against Razorpay. */
  const verify = async () => {
    setVerifying(true)
    setVerifyResult(null)
    try {
      const res = await razorpayApi.verify()
      const message = t("razorpay.verify.success", {
        mode:
          res.mode === "live" ? t("razorpay.modeLive") : t("razorpay.modeTest"),
        keyId: res.key_id,
      })
      setVerifyResult(message)
      toast.success(message)
    } catch (e) {
      toast.error(errorMessage(e, t("razorpay.genericError")))
    } finally {
      setVerifying(false)
    }
  }

  /**
   * Copies a webhook URL to the clipboard.
   *
   * @param url - The URL to copy.
   */
  const copyWebhookUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      toast.success(t("razorpay.webhook.copied"))
    } catch (e) {
      toast.error(errorMessage(e, t("razorpay.genericError")))
    }
  }

  /** Public backend origin, without a trailing slash (same one the API calls use). */
  const backend = backendUrl()
  /** Medusa's payment webhook route for this provider. */
  const webhookUrl = `${backend}${WEBHOOK_PATH}`
  /** Mercur's payout webhook route (Route transfers and linked accounts). */
  const payoutWebhookUrl = `${backend}${PAYOUT_WEBHOOK_PATH}`

  if (loadError) {
    return (
      <Container className="px-6 py-4">
        <Heading>{t("razorpay.title")}</Heading>
        <Text size="small" className="text-ui-fg-error mt-2">
          {t("razorpay.loadError", { message: loadError })}
        </Text>
        <Button
          size="small"
          variant="secondary"
          className="mt-4"
          onClick={retry}
        >
          {t("razorpay.retry")}
        </Button>
      </Container>
    )
  }

  if (!settings || !form) {
    return (
      <Container className="px-6 py-4">
        <Text size="small" className="text-ui-fg-subtle">
          {t("razorpay.loading")}
        </Text>
      </Container>
    )
  }

  // Ready when on and a key id plus a readable key secret exist (saved or from env).
  const hasKeys =
    (!!settings.key_id &&
      settings.key_secret.set &&
      !settings.key_secret.unreadable) ||
    settings.env_fallback
  const status =
    !settings.enabled && settings.configured
      ? "off"
      : hasKeys
        ? "ready"
        : "incomplete"

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <div className="flex items-center justify-between px-6 py-4">
          <div>
            <div className="flex items-center gap-x-2">
              <Heading>{t("razorpay.title")}</Heading>
              {settings.mode && (
                <Badge
                  size="2xsmall"
                  color={settings.mode === "live" ? "green" : "orange"}
                >
                  {settings.mode === "live"
                    ? t("razorpay.modeLive")
                    : t("razorpay.modeTest")}
                </Badge>
              )}
              {settings.env_fallback && !settings.key_secret.set && (
                <Badge size="2xsmall">{t("razorpay.usingEnvKeys")}</Badge>
              )}
            </div>
            <Text size="small" className="text-ui-fg-subtle">
              {t("razorpay.description")}
            </Text>
          </div>
          <div className="flex items-center gap-x-3">
            <StatusBadge
              color={
                status === "ready"
                  ? "green"
                  : status === "incomplete"
                    ? "orange"
                    : "grey"
              }
            >
              {status === "ready"
                ? t("razorpay.statusReady")
                : status === "incomplete"
                  ? t("razorpay.statusIncomplete")
                  : t("razorpay.statusOff")}
            </StatusBadge>
            <Label size="small" htmlFor="razorpay-enabled">
              {form.enabled ? t("razorpay.on") : t("razorpay.off")}
            </Label>
            <Switch
              id="razorpay-enabled"
              checked={form.enabled}
              onCheckedChange={(v) => update({ enabled: v })}
            />
          </div>
        </div>
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-subtle">
            {t("razorpay.regionsNote")}
          </Text>
        </div>
      </Container>

      <Container className="divide-y p-0">
        <div className="px-6 py-4">
          <Heading level="h2">{t("razorpay.keys.title")}</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            {t("razorpay.keys.description")}
          </Text>
        </div>
        <div className="grid grid-cols-1 gap-4 px-6 py-4 md:grid-cols-2">
          <Field
            label={t("razorpay.keys.keyId")}
            hint={t("razorpay.keys.keyIdHint")}
          >
            <Input
              value={form.key_id}
              placeholder="rzp_test_XXXXXXXXXXXXXX"
              autoComplete="off"
              onChange={(e) => update({ key_id: e.target.value })}
            />
          </Field>
          <SecretField
            label={t("razorpay.keys.keySecret")}
            status={settings.key_secret}
            envFallback={settings.env_fallback}
            value={form.key_secret}
            clearing={form.clear_key_secret}
            onChange={(value) =>
              update({ key_secret: value, clear_key_secret: false })
            }
            onToggleClear={() =>
              update({
                clear_key_secret: !form.clear_key_secret,
                key_secret: "",
              })
            }
          />
          <SecretField
            label={t("razorpay.keys.webhookSecret")}
            status={settings.webhook_secret}
            envFallback={false}
            value={form.webhook_secret}
            clearing={form.clear_webhook_secret}
            onChange={(value) =>
              update({ webhook_secret: value, clear_webhook_secret: false })
            }
            onToggleClear={() =>
              update({
                clear_webhook_secret: !form.clear_webhook_secret,
                webhook_secret: "",
              })
            }
          />
          <Field
            label={t("razorpay.keys.merchantName")}
            hint={t("razorpay.keys.merchantNameHint")}
          >
            <Input
              value={form.merchant_name}
              onChange={(e) => update({ merchant_name: e.target.value })}
            />
          </Field>
        </div>
      </Container>

      <div className="flex justify-end">
        <Button onClick={() => void save()} isLoading={saving}>
          {t("razorpay.save")}
        </Button>
      </div>

      <Container className="divide-y p-0">
        <div className="px-6 py-4">
          <Heading level="h2">{t("razorpay.webhook.title")}</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            {t("razorpay.webhook.description")}
          </Text>
        </div>
        <div className="flex flex-col gap-y-4 px-6 py-4">
          {/* Payments always; seller payouts only when the payouts plugin is installed. */}
          {[
            {
              key: "payments",
              label: t("razorpay.webhook.url"),
              hint: t("razorpay.webhook.urlHint"),
              url: webhookUrl,
            },
            ...(features.route_payouts
              ? [
                  {
                    key: "payouts",
                    label: t("razorpay.webhook.payoutUrl"),
                    hint: t("razorpay.webhook.payoutUrlHint"),
                    url: payoutWebhookUrl,
                  },
                ]
              : []),
          ].map((hook) => (
            <Field key={hook.key} label={hook.label} hint={hook.hint}>
              <div className="flex gap-x-2">
                <Input value={hook.url} readOnly className="flex-1" />
                <Button
                  size="small"
                  variant="secondary"
                  type="button"
                  onClick={() => void copyWebhookUrl(hook.url)}
                >
                  {t("razorpay.webhook.copy")}
                </Button>
              </div>
            </Field>
          ))}
        </div>
        {features.route_payouts && (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-subtle">
              {t("razorpay.payouts.note")}
            </Text>
          </div>
        )}
      </Container>

      <Container className="divide-y p-0">
        <div className="px-6 py-4">
          <Heading level="h2">{t("razorpay.verify.title")}</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            {t("razorpay.verify.description")}
          </Text>
        </div>
        <div className="flex items-center justify-between px-6 py-4">
          <Text size="small" className="text-ui-fg-subtle">
            {verifyResult ?? " "}
          </Text>
          <Button
            size="small"
            variant="secondary"
            onClick={() => void verify()}
            isLoading={verifying}
          >
            {t("razorpay.verify.button")}
          </Button>
        </div>
      </Container>
    </div>
  )
}

/**
 * A labelled form field with an optional hint below it.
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

/**
 * A write-only secret input: a password field that starts blank, a hint that
 * explains what is saved, and a Remove/Keep toggle when a value is saved.
 *
 * @param props.label - Field label.
 * @param props.status - Saved status from the API (set, hint, unreadable).
 * @param props.envFallback - Whether the server has an env value to fall back to.
 * @param props.value - Newly typed value (blank keeps the saved one).
 * @param props.clearing - Whether the saved value is marked for removal.
 * @param props.onChange - Called with the newly typed value.
 * @param props.onToggleClear - Toggles removal of the saved value.
 */
function SecretField(props: {
  label: string
  status: SecretStatus
  envFallback: boolean
  value: string
  clearing: boolean
  onChange: (value: string) => void
  onToggleClear: () => void
}) {
  const t = usePluginT()
  const {
    label,
    status,
    envFallback,
    value,
    clearing,
    onChange,
    onToggleClear,
  } = props

  // Explain what is saved, most important first.
  let hint = t("razorpay.keys.secretNone")
  if (status.unreadable) hint = t("razorpay.keys.secretUnreadable")
  else if (clearing) hint = t("razorpay.keys.secretWillBeRemoved")
  else if (status.set)
    hint = t("razorpay.keys.secretSaved", { hint: status.hint ?? "" })
  else if (envFallback) hint = t("razorpay.keys.secretFromEnv")

  return (
    <Field label={label} hint={hint}>
      <div className="flex gap-x-2">
        {/* Password input with autocomplete off: the browser must not save secrets. */}
        <Input
          type="password"
          autoComplete="off"
          value={value}
          placeholder={
            status.set
              ? (status.hint ?? "••••")
              : t("razorpay.keys.secretPlaceholder")
          }
          onChange={(e) => onChange(e.target.value)}
          className="flex-1"
        />
        {status.set && (
          <Button
            size="small"
            variant="secondary"
            type="button"
            onClick={onToggleClear}
          >
            {clearing ? t("razorpay.keys.keep") : t("razorpay.keys.remove")}
          </Button>
        )}
      </div>
    </Field>
  )
}
