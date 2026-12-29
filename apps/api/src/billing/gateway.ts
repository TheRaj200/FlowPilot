import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { orderId, paymentId } from '@flowpilot/shared/billing'

export type Result = { status: 'created' | 'failed' | 'authorized' } |
  { status: 'paid' | 'refunded'; paymentId: string }

export interface Gateway {
  provider: 'razorpay' | 'demo'
  keyId: string | null
  create(amount: number): Promise<string>
  read(id: string, amount: number): Promise<Result>
  verifyCheckout?(id: string, payment: string, signature: string): boolean
  verifyWebhook?(body: Buffer, signature: string): boolean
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
  async create() { return 'order_' + randomBytes(16).toString('hex') },
  async read() { return { status: 'created' } },
}

function validSignature(key: string, message: Buffer | string, signature: string) {
  if (!/^[0-9a-f]{64}$/i.test(signature)) return false
  const expected = createHmac('sha256', key).update(message).digest()
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'))
}

const settings = z.object({
  RAZORPAY_KEY_ID: z.string().regex(/^rzp_test_[a-zA-Z0-9]+$/),
  RAZORPAY_KEY_SECRET: z.string().trim().min(1),
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().min(1),
})

export function razorpayClient(env: NodeJS.ProcessEnv) {
  const keys = settings.parse(env)
  const auth = Buffer.from(keys.RAZORPAY_KEY_ID + ':' + keys.RAZORPAY_KEY_SECRET).toString('base64')
  return async function request(path: string, body?: object): Promise<unknown> {
    const response = await fetch('https://api.razorpay.com/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000), redirect: 'error',
    }).catch(() => { throw new BillingError('GATEWAY_UNAVAILABLE', 502) })
    if (response.status === 401) throw new BillingError('GATEWAY_AUTH_FAILED', 503)
    if (response.status === 403) throw new BillingError('GATEWAY_ACCESS_DENIED', 503)
    if (!response.ok) throw new BillingError('GATEWAY_UNAVAILABLE', 502)
    return response.json().catch(() => { throw new BillingError('GATEWAY_UNAVAILABLE', 502) })
  }
}

const created = z.object({ id: orderId, amount: z.number().int(), currency: z.literal('INR'), status: z.literal('created') })
const payments = z.object({ items: z.array(z.object({
  id: paymentId, order_id: orderId, amount: z.number().int(), currency: z.literal('INR'),
  status: z.enum(['created', 'authorized', 'captured', 'refunded', 'failed']),
  captured: z.boolean().nullish(), amount_refunded: z.number().int().nonnegative().default(0),
})) })

export function configuredGateway(env: NodeJS.ProcessEnv, local: boolean): Gateway | undefined {
  const parsed = settings.safeParse(env)
  if (!parsed.success) {
    const configured = Object.keys(settings.shape).some(key => env[key])
    if (!configured && local && env.NODE_ENV !== 'production') return demo
    return undefined
  }
  const keys = parsed.data
  if (keys.RAZORPAY_KEY_SECRET === keys.RAZORPAY_WEBHOOK_SECRET) return undefined
  const request = razorpayClient(keys)
  return {
    provider: 'razorpay', keyId: keys.RAZORPAY_KEY_ID,
    async create(amount) {
      const result = created.safeParse(await request('orders', {
        amount, currency: 'INR', receipt: 'fp_' + randomBytes(16).toString('hex'), partial_payment: false,
      }))
      if (!result.success || result.data.amount !== amount) throw new BillingError('PAYMENT_MISMATCH', 502)
      return result.data.id
    },
    async read(id, amount) {
      const result = payments.safeParse(await request('orders/' + orderId.parse(id) + '/payments'))
      if (!result.success || result.data.items.some(p => p.order_id !== id || p.amount !== amount)) {
        throw new BillingError('PAYMENT_MISMATCH', 502)
      }
      const items = result.data.items
      const captured = items.find(p => p.status === 'captured' && p.captured === true)
      const refunded = items.find(p => p.status === 'refunded' || p.amount_refunded >= amount)
      if (refunded) return { status: 'refunded', paymentId: refunded.id }
      if (captured) return { status: 'paid', paymentId: captured.id }
      if (items.some(p => p.status === 'authorized')) return { status: 'authorized' }
      return { status: items.some(p => p.status === 'failed') ? 'failed' : 'created' }
    },
    verifyCheckout: (id, payment, signature) =>
      validSignature(keys.RAZORPAY_KEY_SECRET, id + '|' + payment, signature),
    verifyWebhook: (body, signature) => validSignature(keys.RAZORPAY_WEBHOOK_SECRET, body, signature),
  }
}
