import { z } from 'zod'

export const paidPlan = z.enum(['Pro', 'Business'])
export type PaidPlan = z.infer<typeof paidPlan>
export const monthlyINR = { Free: 0, Pro: 499, Business: 1299 } as const
export const subscriptionId = z.string().regex(/^sub_[a-zA-Z0-9]{1,64}$/)
export const state = z.enum(['created', 'authenticated', 'active', 'pending', 'halted', 'paused',
  'cancelled', 'completed', 'expired', 'failed'])
export type SubscriptionState = z.infer<typeof state>
export function ended(status: SubscriptionState) {
  return status === 'cancelled' || status === 'completed' || status === 'expired'
}

export const billingView = z.object({
  provider: z.enum(['demo', 'razorpay', 'unavailable']),
  plan: z.enum(['Free', 'Pro', 'Business']),
  subscription: z.object({
    subscriptionId, plan: paidPlan, status: state, currentEnd: z.iso.datetime().nullable(),
  }).nullable(),
})
export type BillingView = z.infer<typeof billingView>
export const checkout = z.object({ plan: paidPlan, subscriptionId, keyId: z.string().startsWith('rzp_test_').nullable() })
export type Checkout = z.infer<typeof checkout>
export const confirmation = z.strictObject({
  razorpay_payment_id: z.string().regex(/^pay_[a-zA-Z0-9]{1,64}$/),
  razorpay_subscription_id: subscriptionId,
  razorpay_signature: z.string().regex(/^[a-fA-F0-9]{64}$/),
})
