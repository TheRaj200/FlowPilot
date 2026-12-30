import { z } from 'zod'
import { planSchema, plans } from './plans.ts'

export const offerId = z.string().regex(/^(Free|Pro|Business|plan_[a-f0-9]{24})$/)
export const revision = z.number().int().positive()
export const offer = planSchema.extend({
  id: offerId, version: revision, amount: z.number().int().min(0).max(10000000), visible: z.boolean(),
})
export const offerInput = offer.omit({ id: true, version: true }).extend({
  name: z.string().trim().min(2).max(30).regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} &+.-]*$/u),
  amount: z.number().int().min(100).max(10000000),
  siteLimit: z.number().int().min(1).max(100000).nullable(),
}).strict()
export type Offer = z.infer<typeof offer>
export type OfferInput = z.infer<typeof offerInput>
// Price amounts are integer paise. These defaults only apply until an administrator saves a change.
export const defaults: Offer[] = plans.map((plan, index) => ({
  ...plan, id: plan.name, amount: [0, 49900, 129900][index], version: 1, visible: true,
}))
export const orderId = z.string().regex(/^order_[a-zA-Z0-9]{1,64}$/)
export const paymentId = z.string().regex(/^pay_[a-zA-Z0-9]{1,64}$/)
export const confirmation = z.strictObject({
  razorpay_payment_id: paymentId, razorpay_order_id: orderId,
  razorpay_signature: z.string().regex(/^[a-fA-F0-9]{64}$/),
})
export const checkout = z.object({
  offer, orderId, keyId: z.string().startsWith('rzp_test_').nullable(),
})
export type Checkout = z.infer<typeof checkout>
export const renewalWindow = 7 * 86400000
export function isUpgrade(current: Offer, next: Offer) {
  const sites = current.siteLimit ?? Infinity
  const offered = next.siteLimit ?? Infinity
  return next.id !== current.id && offered >= sites && next.minInterval <= current.minInterval &&
    (!current.ai || next.ai) && (!current.priority || next.priority) &&
    (offered > sites || next.minInterval < current.minInterval || (!current.ai && next.ai) || (!current.priority && next.priority))
}

export const receipt = z.object({
  orderId, paymentId: z.string().nullable(), plan: z.string(), amount: z.number().int(),
  status: z.enum(['paid', 'refunded']), provider: z.enum(['demo', 'razorpay']),
  paidAt: z.iso.datetime(), endsAt: z.iso.datetime().nullable(),
})
export type Receipt = z.infer<typeof receipt>
export const billingView = z.object({
  provider: z.enum(['demo', 'razorpay', 'unavailable']),
  plan: z.string(), catalog: offer.array(),
  receipts: receipt.array().optional(),
  usage: z.object({ sites: z.number(), active: z.number() }).optional(),
  membership: z.object({ orderId, offer, endsAt: z.iso.datetime(), endRequested: z.boolean().optional() }).nullable(),
  pending: z.object({ orderId, offer, status: z.enum(['created', 'failed', 'authorized']) }).nullable(),
})
export type BillingView = z.infer<typeof billingView>
