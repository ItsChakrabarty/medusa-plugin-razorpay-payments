/**
 * Keeps seller payouts in step with payments:
 * - `payment.captured`: a payout that was waiting for the capture can go now.
 * - `payment.refunded`: take the seller's share of the refund back (a reversal).
 */
import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import {
  createOrderPayoutsWorkflow,
  createPayoutReversalsWorkflow,
} from "@mercurjs/core/workflows"

/**
 * Finds the orders a payment belongs to, through its payment collection. One
 * cart payment can cover several sellers' orders in a marketplace.
 *
 * @param container - The app container.
 * @param paymentId - Medusa payment id (`pay_...`).
 * @returns The order ids (possibly empty).
 */
export async function orderIdsForPayment(
  container: MedusaContainer,
  paymentId: string
): Promise<string[]> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "payment",
    fields: ["id", "payment_collection.order.id"],
    filters: { id: paymentId },
  })
  const order = (data[0]?.payment_collection as { order?: unknown } | undefined)
    ?.order
  // The link may return one order or a list, depending on how the cart was split.
  const orders = Array.isArray(order) ? order : order ? [order] : []
  return orders
    .map((o) => (o as { id?: string }).id)
    .filter((id): id is string => !!id)
}

/**
 * Runs the payout or reversal pass for the payment's orders. Errors are logged,
 * not thrown, so payout problems never fail the capture or refund.
 *
 * @param args.event - `payment.captured` or `payment.refunded` with the payment `id`.
 * @param args.container - The app container.
 */
export default async function payoutsOnPayment({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  try {
    const orderIds = await orderIdsForPayment(container, event.data.id)
    if (!orderIds.length) {
      return
    }
    if (event.name === "payment.refunded") {
      await createPayoutReversalsWorkflow(container).run({
        input: { order_ids: orderIds },
      })
    } else {
      await createOrderPayoutsWorkflow(container).run({
        input: { order_ids: orderIds },
      })
    }
  } catch (error) {
    logger.error(
      `Payout pass after ${event.name} (${event.data.id}) failed: ${(error as Error).message}`
    )
  }
}

export const config: SubscriberConfig = {
  event: ["payment.captured", "payment.refunded"],
}
