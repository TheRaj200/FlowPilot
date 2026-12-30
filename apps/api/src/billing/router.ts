import express, { type RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { BillingEvent, BillingOrder } from '@flowpilot/database/billing'
import { confirmation, offerId, orderId, revision } from '@flowpilot/shared/billing'
import { BusyAccount } from '../account-write.ts'
import { BillingError, type Gateway } from './gateway.ts'
import { begin, billingInfo, reconcile } from './service.ts'
import type { SendPurchase } from '../mail/brevo.ts'

const action = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('checkout'), plan: offerId, version: revision }),
  z.strictObject({ type: z.literal('cancel'), orderId }),
  z.strictObject({ type: z.literal('undo'), orderId }),
  z.strictObject({ type: z.literal('discard'), orderId }),
  z.strictObject({ type: z.literal('refresh'), orderId }),
  z.strictObject({ type: z.literal('demo'), orderId, success: z.boolean() }),
  z.strictObject({ type: z.literal('verify'), response: confirmation }),
])

export function billingRoutes(gateway?: Gateway, sendPurchase?: SendPurchase) {
  const router = express.Router()
  router.get('/', async (_req, res) => {
    res.json({ data: await billingInfo(res.locals.actor.id, gateway) })
  })
  const limit = rateLimit({
    windowMs: 60_000, limit: 24, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.actor.id,
    message: { error: { code: 'BILLING_RATE_LIMIT' } },
  })
  router.post('/', limit, async (req, res) => {
    if (!gateway) throw new BillingError('BILLING_UNAVAILABLE', 503)
    const parsed = action.safeParse(req.body)
    if (!parsed.success) throw new BillingError('INVALID_BILLING', 400)
    const input = parsed.data
    const owner = res.locals.actor.id
    if (input.type === 'checkout') {
      return void res.json({ data: await begin(owner, gateway, input.plan, input.version) })
    }
    if (input.type === 'verify') {
      const proof = input.response
      await reconcile(owner, gateway, proof.razorpay_order_id, {
        type: 'verify', paymentId: proof.razorpay_payment_id, signature: proof.razorpay_signature,
      }, sendPurchase)
    } else {
      await reconcile(owner, gateway, input.orderId, input, sendPurchase)
    }
    res.json({ data: await billingInfo(owner, gateway) })
  })
  return router
}

const eventBody = z.object({
  event: z.string().max(100),
  payload: z.object({
    order: z.object({ entity: z.object({ id: orderId }) }).optional(),
    payment: z.object({ entity: z.object({ order_id: orderId.nullish() }) }).optional(),
    refund: z.object({ entity: z.object({ payment_id: z.string() }) }).optional(),
  }),
})

export function webhook(gateway: Gateway | undefined, ready: () => boolean, sendPurchase?: SendPurchase): RequestHandler {
  return async (req, res) => {
    if (!ready() || gateway?.provider !== 'razorpay') return void res.sendStatus(503)
    if (!Buffer.isBuffer(req.body) || !gateway.verifyWebhook?.(req.body, req.get('X-Razorpay-Signature') ?? '')) {
      return void res.sendStatus(400)
    }
    let json: unknown
    try { json = JSON.parse(req.body.toString('utf8')) } catch { return void res.sendStatus(400) }
    const parsed = eventBody.safeParse(json)
    if (!parsed.success) return void res.sendStatus(400)
    const { event, payload } = parsed.data
    if (!['order.paid', 'payment.captured', 'payment.failed', 'refund.processed'].includes(event)) return void res.sendStatus(204)
    const eventId = req.get('X-Razorpay-Event-Id') || createHash('sha256').update(req.body).digest('hex')
    if (eventId.length > 160) return void res.sendStatus(400)
    const row = await BillingEvent.findOneAndUpdate({ _id: eventId },
      { $setOnInsert: { event } }, { upsert: true, returnDocument: 'after' })
    if (row.processedAt) return void res.sendStatus(204)
    const id = payload.order?.entity.id ?? payload.payment?.entity.order_id
    const paymentId = payload.refund?.entity.payment_id
    const order = id ? await BillingOrder.findById(id) : paymentId && await BillingOrder.findOne({ paymentId })
    if (order && order.provider === 'razorpay') {
      try {
        await reconcile(String(order.ownerId), gateway, order.id, { type: 'webhook', failed: event === 'payment.failed' }, sendPurchase)
      } catch (error) {
        if (error instanceof BusyAccount) return void res.sendStatus(503)
        throw error
      }
    }
    await BillingEvent.updateOne({ _id: eventId }, { $set: { processedAt: new Date(), orderId: id } })
    res.sendStatus(204)
  }
}
