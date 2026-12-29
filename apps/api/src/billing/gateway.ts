import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { DemoSubscription } from '@flowpilot/database/billing'
import { monthlyINR, state, subscriptionId, type PaidPlan, type SubscriptionState } from '@flowpilot/shared/billing'

export type Snapshot = {
  subscriptionId: string
  plan: PaidPlan
  status: SubscriptionState
  currentEnd: Date | null
}

export interface Gateway {
  provider: 'razorpay' | 'demo'
  keyId: string | null
  create(plan: PaidPlan): Promise<Snapshot>
  read(id: string): Promise<Snapshot>
  change(id: string, plan: PaidPlan): Promise<void>
  cancel(id: string): Promise<void>
  simulate?(id: string, success: boolean): Promise<void>
  verifyCheckout?(id: string, paymentId: string, signature: string): boolean
  verifyWebhook?(body: Buffer, signature: string): boolean
  invoiceSubscription?(id: string): Promise<string | undefined>
}

export class BillingError extends Error {
  status: number
  constructor(code: string, status = 409) {
    super(code)
    this.status = status
  }
}

export const demo: Gateway = {
  provider: 'demo', keyId: null,
  async create(plan) {
    const id = 'sub_' + randomBytes(16).toString('hex')
    await DemoSubscription.create({ _id: id, plan, status: 'created' })
    return this.read(id)
  },
  async read(id) {
    const row = await DemoSubscription.findById(id)
    if (!row) throw new BillingError('BILLING_UNAVAILABLE', 503)
    return { subscriptionId: id, plan: row.plan, status: row.status, currentEnd: row.currentEnd ?? null }
  },
  async simulate(id, success) {
    const result = await DemoSubscription.updateOne({ _id: id, status: { $in: ['created', 'failed'] } },
      { $set: { status: success ? 'active' : 'failed', currentEnd: success ? new Date(Date.now() + 30 * 86400_000) : null } })
    if (!result.matchedCount) throw new BillingError('BILLING_CHANGED')
  },
  async change(id, plan) {
    await DemoSubscription.updateOne({ _id: id, status: 'active' }, { $set: { plan } })
  },
  async cancel(id) {
    await DemoSubscription.updateOne({ _id: id }, { $set: { status: 'cancelled' } })
  },
}

function validSignature(key: string, message: Buffer | string, signature: string) {
  if (!/^[0-9a-f]{64}$/i.test(signature)) return false
  const expected = createHmac('sha256', key).update(message).digest()
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'))
}

const remote = z.object({
  id: subscriptionId, plan_id: z.string(), status: state, paid_count: z.number().int().nonnegative(),
  current_end: z.number().int().nullable(),
})
export const testCredentials = z.object({
  RAZORPAY_KEY_ID: z.string().regex(/^rzp_test_[a-zA-Z0-9]+$/),
  RAZORPAY_KEY_SECRET: z.string().trim().min(1),
})
export const planId = z.string().regex(/^plan_[a-zA-Z0-9]+$/)
const settings = testCredentials.extend({
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().min(1),
  RAZORPAY_PRO_PLAN_ID: planId,
  RAZORPAY_BUSINESS_PLAN_ID: planId,
})

export function razorpayClient(env: NodeJS.ProcessEnv) {
  const keys = testCredentials.parse(env)
  const auth = Buffer.from(keys.RAZORPAY_KEY_ID + ':' + keys.RAZORPAY_KEY_SECRET).toString('base64')

  async function request(path: string, method = 'GET', body?: object) {
    const response = await fetch('https://api.razorpay.com/v1/' + path, {
      method, headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(6000), redirect: 'error',
    }).catch(() => { throw new BillingError('GATEWAY_UNAVAILABLE', 502) })
    if (response.status === 401) throw new BillingError('GATEWAY_AUTH_FAILED', 503)
    if (response.status === 403) throw new BillingError('GATEWAY_ACCESS_DENIED', 503)
    if (method === 'PATCH' && response.status === 400) throw new BillingError('CHANGE_UNAVAILABLE')
    if (!response.ok) throw new BillingError('GATEWAY_UNAVAILABLE', 502)
    return response.json().catch(() => { throw new BillingError('GATEWAY_UNAVAILABLE', 502) })
  }

  async function checkPlan(plan: PaidPlan, id: string) {
    const data = await request('plans/' + planId.parse(id))
    if (data?.id !== id || data.period !== 'monthly' || data.interval !== 1 ||
        data.item?.currency !== 'INR' || data.item.amount !== monthlyINR[plan] * 100) {
      throw new BillingError('PLAN_MISMATCH', 503)
    }
  }
  return { request, checkPlan }
}

export function configuredGateway(env: NodeJS.ProcessEnv, local: boolean): Gateway | undefined {
  const parsed = settings.safeParse(env)
  if (!parsed.success) {
    const configured = Object.keys(settings.shape).some(key => env[key])
    if (!configured && local && env.NODE_ENV !== 'production') return demo
    return undefined
  }
  const keys = parsed.data
  const ids = { Pro: keys.RAZORPAY_PRO_PLAN_ID, Business: keys.RAZORPAY_BUSINESS_PLAN_ID }
  if (ids.Pro === ids.Business || keys.RAZORPAY_KEY_SECRET === keys.RAZORPAY_WEBHOOK_SECRET) return undefined
  const { request, checkPlan } = razorpayClient(keys)

  function snapshot(data: unknown): Snapshot {
    const result = remote.safeParse(data)
    if (!result.success) throw new BillingError('GATEWAY_UNAVAILABLE', 502)
    const sub = result.data
    const plan = sub.plan_id === ids.Pro ? 'Pro' : sub.plan_id === ids.Business ? 'Business' : null
    if (!plan) throw new BillingError('PLAN_MISMATCH', 503)
    return {
      subscriptionId: sub.id, plan,
      status: sub.status === 'active' && sub.paid_count === 0 ? 'authenticated' : sub.status,
      currentEnd: sub.current_end ? new Date(sub.current_end * 1000) : null,
    }
  }

  return {
    provider: 'razorpay', keyId: keys.RAZORPAY_KEY_ID,
    async create(plan) {
      await checkPlan(plan, ids[plan])
      const sub = snapshot(await request('subscriptions', 'POST', {
        plan_id: ids[plan], total_count: 12, quantity: 1, customer_notify: false,
        expire_by: Math.floor(Date.now() / 1000) + 3600,
      }))
      if (sub.plan !== plan) throw new BillingError('PLAN_MISMATCH', 503)
      return sub
    },
    async read(id) {
      const sub = snapshot(await request('subscriptions/' + subscriptionId.parse(id)))
      if (sub.subscriptionId !== id) throw new BillingError('BILLING_CHANGED')
      // Recheck before granting access even for subscriptions changed outside FlowPilot.
      if (sub.status === 'active') await checkPlan(sub.plan, ids[sub.plan])
      return sub
    },
    async change(id, plan) {
      await checkPlan(plan, ids[plan])
      await request('subscriptions/' + subscriptionId.parse(id), 'PATCH', { plan_id: ids[plan], schedule_change_at: 'now' })
    },
    async cancel(id) {
      await request('subscriptions/' + subscriptionId.parse(id) + '/cancel', 'POST', { cancel_at_cycle_end: false })
    },
    verifyCheckout: (id, paymentId, signature) =>
      validSignature(keys.RAZORPAY_KEY_SECRET, paymentId + '|' + id, signature),
    verifyWebhook: (body, signature) => validSignature(keys.RAZORPAY_WEBHOOK_SECRET, body, signature),
    async invoiceSubscription(id) {
      if (!/^inv_[a-zA-Z0-9]+$/.test(id)) return
      const result = subscriptionId.safeParse((await request('invoices/' + id)).subscription_id)
      return result.data
    },
  }
}
