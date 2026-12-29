import express, { type RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { User } from '@flowpilot/database/accounts'
import { BillingEvent } from '@flowpilot/database/billing'
import { confirmation, paidPlan, subscriptionId } from '@flowpilot/shared/billing'
import { BusyAccount } from '../account-write.ts'
import { BillingError, type Gateway } from './gateway.ts'
import { begin, billingInfo, reconcile } from './service.ts'

const action = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('checkout'), plan: paidPlan }),
  z.strictObject({ type: z.literal('change'), subscriptionId, plan: paidPlan }),
  z.strictObject({ type: z.literal('cancel'), subscriptionId }),
  z.strictObject({ type: z.literal('refresh'), subscriptionId }),
  z.strictObject({ type: z.literal('demo'), subscriptionId, success: z.boolean() }),
  z.strictObject({ type: z.literal('verify'), response: confirmation }),
])

export function billingRoutes(gateway?: Gateway) {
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
      res.json({ data: await begin(owner, gateway, input.plan) })
    } else if (input.type === 'verify') {
      const proof = input.response
      res.json({ data: await reconcile(owner, gateway, proof.razorpay_subscription_id, {
        type: 'verify', paymentId: proof.razorpay_payment_id, signature: proof.razorpay_signature,
      }) })
    } else {
      res.json({ data: await reconcile(owner, gateway, input.subscriptionId, input) })
    }
  })
  return router
}

const eventBody = z.object({
  event: z.string().max(100),
  payload: z.object({
    subscription: z.object({ entity: z.object({ id: subscriptionId }) }).optional(),
    payment: z.object({ entity: z.object({
      subscription_id: subscriptionId.nullish(), invoice_id: z.string().nullish(),
    }) }).optional(),
  }),
})

export function webhook(gateway: Gateway | undefined, ready: () => boolean): RequestHandler {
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
    if (!event.startsWith('subscription.') && event !== 'payment.failed') return void res.sendStatus(204)

    const eventId = req.get('X-Razorpay-Event-Id') || createHash('sha256').update(req.body).digest('hex')
    if (eventId.length > 160) return void res.sendStatus(400)
    const row = await BillingEvent.findOneAndUpdate({ _id: eventId },
      { $setOnInsert: { event } }, { upsert: true, returnDocument: 'after' })
    if (row.processedAt) return void res.sendStatus(204)
    const payment = payload.payment?.entity
    const id = payload.subscription?.entity.id ?? payment?.subscription_id ??
      (payment?.invoice_id ? await gateway.invoiceSubscription?.(payment.invoice_id) : undefined)
    const owner = id && await User.findOne({ 'billing.subscriptionId': id, 'billing.provider': gateway.provider }).select('_id')
    if (id && owner) {
      try {
        await reconcile(owner.id, gateway, id, { type: 'webhook', failed: event === 'payment.failed' })
      } catch (error) {
        if (error instanceof BusyAccount) return void res.sendStatus(503)
        throw error
      }
    }
    await BillingEvent.updateOne({ _id: eventId }, { $set: { processedAt: new Date(), subscriptionId: id } })
    res.sendStatus(204)
  }
}
