/**
 * Starts a seller payout when an order is fulfilled.
 *
 * Mercur's `createOrderPayoutsWorkflow` decides whether the order is ready (fully
 * fulfilled, payment captured, seller account active). If not, the payout is put
 * `on_hold`, and the `retry-payouts` job decides again later. Running it twice is
 * safe: an order gets at most one payout.
 */
import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { createOrderPayoutsWorkflow } from "@mercurjs/core/workflows"

/**
 * Runs a payout pass for the fulfilled order. Errors are logged, not thrown, so
 * a payout problem never fails the fulfillment itself.
 *
 * @param args.event - `order.fulfillment_created` with `order_id`.
 * @param args.container - The app container.
 */
export default async function payoutsOnFulfillment({
  event,
  container,
}: SubscriberArgs<{ order_id: string }>) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  try {
    const { result } = await createOrderPayoutsWorkflow(container).run({
      input: { order_ids: [event.data.order_id] },
    })
    logger.info(
      `Payouts for order ${event.data.order_id}: ${JSON.stringify(result?.counts ?? {})}`
    )
  } catch (error) {
    logger.error(
      `Payout pass for order ${event.data.order_id} failed: ${(error as Error).message}`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.fulfillment_created",
}
