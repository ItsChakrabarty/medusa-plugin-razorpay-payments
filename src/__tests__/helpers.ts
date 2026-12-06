/**
 * Shared test helpers. Razorpay is mocked at the HTTP layer by replacing the
 * global `fetch` with a small router, so the tests cover the real request
 * building and response parsing.
 */
import { vi } from "vitest"
import type { Logger } from "@medusajs/framework/types"

/** One request the code under test made. */
export interface RecordedCall {
  method: string
  /** Path and query, e.g. `/v1/orders`. */
  path: string
  headers: Record<string, string>
  body: Record<string, unknown> | undefined
}

/** A canned response: status plus JSON body. */
type Reply = { status?: number; body?: unknown }

/** Route table: `"METHOD /path"` → reply, or a function computing one. */
type Routes = Record<string, Reply | ((call: RecordedCall) => Reply)>

/**
 * Replaces the global `fetch` with a router that answers from `routes` and
 * records every request. Unknown routes answer 404 so mistakes are loud.
 *
 * @param routes - Replies keyed by `"METHOD /path"`.
 * @returns `calls` (recorded requests) and `fn` (the mock).
 */
export function mockRazorpay(routes: Routes) {
  const calls: RecordedCall[] = []
  const fn = vi.fn(async (url: string | URL, init?: RequestInit) => {
    // Copy headers into a plain object; forEach visits each header once.
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value
    })
    const u = new URL(String(url))
    const call: RecordedCall = {
      method: init?.method ?? "GET",
      path: `${u.pathname}${u.search}`,
      headers,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }
    calls.push(call)
    const route = routes[`${call.method} ${call.path}`]
    const reply =
      typeof route === "function"
        ? route(call)
        : (route ?? {
            status: 404,
            body: { error: { code: "NOT_FOUND", description: "no mock" } },
          })
    return new Response(JSON.stringify(reply.body ?? {}), {
      status: reply.status ?? 200,
      headers: { "Content-Type": "application/json" },
    })
  })
  vi.stubGlobal("fetch", fn)
  return { calls, fn }
}

/** A Medusa logger whose methods are spies. */
export const logger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
} as unknown as Logger &
  Record<"info" | "warn" | "error" | "debug", ReturnType<typeof vi.fn>>

/** Test credentials (not real keys). */
export const KEYS = {
  keyId: "rzp_test_ABC123",
  keySecret: "test_secret_xyz",
  webhookSecret: "whsec_test",
}

/**
 * Builds a Razorpay payment entity for tests.
 *
 * @param overrides - Fields to change from the defaults.
 * @returns A payment of 49950 INR paise on order_1, authorized by default.
 */
export function payment(overrides: Record<string, unknown> = {}) {
  return {
    id: "pay_1",
    entity: "payment",
    amount: 49950,
    currency: "INR",
    status: "authorized",
    order_id: "order_1",
    captured: false,
    amount_refunded: 0,
    notes: [],
    created_at: 1,
    ...overrides,
  }
}

/** Session data as `initiatePayment` returns it for a 499.50 INR cart. */
export const SESSION = {
  razorpay_order_id: "order_1",
  amount: 49950,
  currency: "INR",
  key_id: KEYS.keyId,
  session_id: "payses_1",
}
