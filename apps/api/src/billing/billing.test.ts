import { createHmac, randomBytes } from 'node:crypto'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { User, Session } from '@flowpilot/database/accounts'
import { AuditRun } from '@flowpilot/database/audits'
import { BillingEvent, DemoSubscription } from '@flowpilot/database/billing'
import { Website } from '@flowpilot/database/websites'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { binary } from '../../../../scripts/mongo.ts'
import { createApp } from '../app.ts'
import { demo, configuredGateway, type Gateway } from './gateway.ts'

const auth = { origin: 'http://127.0.0.1:5173', secret: randomBytes(32).toString('hex') }
const headers = { Origin: auth.origin, 'X-FlowPilot': 'web' }
const path = '/api/v1/billing'
const keys = {
  RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: randomBytes(32).toString('hex'),
  RAZORPAY_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
  RAZORPAY_PRO_PLAN_ID: 'plan_pro', RAZORPAY_BUSINESS_PLAN_ID: 'plan_business',
}
const razorpay = configuredGateway(keys, false)!
const id = 'sub_fixture'
let server: MongoMemoryServer
beforeAll(async () => {
  server = await MongoMemoryServer.create({ binary, instance: { ip: '127.0.0.1' } })
  await connectDatabase(server.getUri('billing_test'))
}, 180_000)

afterAll(async () => {
  await disconnectDatabase()
  await server?.stop()
})
beforeEach(async () => {
  await Promise.all([BillingEvent.deleteMany({}), DemoSubscription.deleteMany({}), Website.deleteMany({}), AuditRun.deleteMany({}),
    User.deleteMany({}), Session.deleteMany({})])
})
afterEach(() => { vi.unstubAllGlobals() })

async function fixture(gateway: Gateway, email = 'owner@example.org') {
  const app = createApp(undefined, auth, gateway)
  const client = request.agent(app)
  const signUp = await client.post('/api/v1/auth/signup').set(headers)
    .send({ email, password: 'test account password' }).expect(201)
  const post = (body: object) => client.post(path).set(headers).send(body)
  const get = async () => (await client.get(path).expect(200)).body.data
  return { post, get, app, client, ownerId: signUp.body.data.id }
}

function provider() {
  const subscription = { id, status: 'created', paid_count: 0, plan_id: 'plan_pro', current_end: null }
  const plan = { id: 'plan_pro', item: { currency: 'INR', amount: 49900 }, period: 'monthly', interval: 1 }
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url.startsWith('https://api.razorpay.com/v1/')).toBe(true)
    if (url.endsWith('/plans/plan_business')) {
      return Response.json({ ...plan, id: 'plan_business', item: { currency: 'INR', amount: 129900 } })
    }
    if (url.includes('/plans/')) return Response.json(plan)
    if (url.endsWith('/cancel')) subscription.status = 'cancelled'
    if (init.method === 'PATCH') subscription.plan_id = JSON.parse(String(init.body)).plan_id
    return Response.json(subscription)
  })
  vi.stubGlobal('fetch', fetch)
  return { subscription, plan, fetch }
}

function sign(secret: string, body: string) {
  return createHmac('sha256', secret).update(body).digest('hex')
}

function event(app: ReturnType<typeof createApp>, name: string, eventId: string, tamper = false) {
  const body = JSON.stringify({ event: name, payload: { subscription: { entity: { id, status: 'active' } } } }, null, 2)
  const signature = sign(keys.RAZORPAY_WEBHOOK_SECRET, body)
  return request(app).post('/api/v1/webhooks/razorpay').type('json')
    .set('x-razorpay-event-id', eventId).set('x-razorpay-signature', signature).send(tamper ? body + ' ' : body)
}

describe('subscription billing', () => {
  it('never enables local simulation in production, on partial credentials or with live keys', () => {
    expect(configuredGateway({}, true)).toBe(demo)
    expect(configuredGateway({}, false)).toBeUndefined()
    expect(configuredGateway({ NODE_ENV: 'production' }, true)).toBeUndefined()
    expect(configuredGateway({ RAZORPAY_KEY_ID: keys.RAZORPAY_KEY_ID }, true)).toBeUndefined()
    expect(configuredGateway({ ...keys, RAZORPAY_KEY_ID: 'rzp_live_notallowed' }, true)).toBeUndefined()
    expect(razorpay.provider).toBe('razorpay')
  })

  it('requires a session, rejects forged amounts and isolates checkout ownership', async () => {
    const { app, post, client, get } = await fixture(demo)
    await request(app).get(path).expect(401)
    await client.post(path).send({ type: 'checkout', plan: 'Pro' }).expect(403)
    await post({ type: 'checkout', plan: 'Pro', amount: 1 }).expect(400)
    const start = { type: 'checkout', plan: 'Pro' }
    const response = await post(start).expect(200)
    const subscriptionId = response.body.data.subscriptionId
    expect((await post(start)).body.data.subscriptionId).toBe(subscriptionId)
    const other = await fixture(demo, 'other@example.org')
    await other.post({ type: 'demo', subscriptionId, success: true }).expect(409)
    await post({ type: 'demo', subscriptionId, success: false }).expect(200)
    expect(await get()).toMatchObject({ plan: 'Free', subscription: { status: 'failed' } })
    await post({ type: 'demo', subscriptionId, success: true }).expect(200)
    expect((await get()).plan).toBe('Pro')
    expect((await other.get()).plan).toBe('Free')
    await post({ type: 'demo', subscriptionId, success: true }).expect(409)
  })

  it('prevents two concurrent subscription attempts from creating two checkouts', async () => {
    const { post } = await fixture(demo)
    const start = () => post({ type: 'checkout', plan: 'Business' })
    const result = await Promise.all([start(), start()])
    expect(result.some(row => row.status === 200)).toBe(true)
    expect(await DemoSubscription.countDocuments()).toBe(1)
  })

  it.each([false, true])('downgrades forty sites to one daily schedule with initial manual pause = %s', async manual => {
    const { post, get, ownerId } = await fixture(demo)
    const subscriptionId = (await post({ type: 'checkout', plan: 'Pro' })).body.data.subscriptionId
    await post({ type: 'demo', success: true, subscriptionId }).expect(200)
    await post({ type: 'change', plan: 'Business', subscriptionId }).expect(200)
    expect((await get()).plan).toBe('Business')
    const lastStartedAt = new Date()
    await Website.insertMany(Array.from({ length: 40 }, (_, i) => ({
      lastStartedAt, nextRunAt: new Date(lastStartedAt.getTime() + 900_000),
      ownerId, slot: i + 1, url: 'https://www.apple.com/?test=' + i, paused: manual && i === 0, intervalMinutes: 15,
    })))
    await post({ type: 'cancel', subscriptionId }).expect(200)
    expect((await get()).plan).toBe('Free')
    expect(await Website.countDocuments({ intervalMinutes: 1440 })).toBe(40)
    expect(await Website.countDocuments({ nextRunAt: new Date(lastStartedAt.getTime() + 86_400_000) })).toBe(40)
    expect(await Website.countDocuments({ paused: true })).toBe(39)
    expect((await Website.findOne({ paused: false }))?.slot).toBe(manual ? 2 : 1)
    expect((await Website.findOne({ slot: 1 }))?.pausedByPlan).toBe(false)
    expect(await Website.countDocuments({ pausedByPlan: true })).toBe(manual ? 38 : 39)
    const next = (await post({ type: 'checkout', plan: 'Pro' })).body.data.subscriptionId
    await post({ type: 'demo', subscriptionId: next, success: true }).expect(200)
    await post({ type: 'cancel', subscriptionId }).expect(409)
    expect((await get()).plan).toBe('Pro')
    expect(await Website.countDocuments({ paused: false })).toBe(1)
  })

  it('revokes pending AI leases on cancellation while keeping the underlying audit', async () => {
    const { post, ownerId } = await fixture(demo)
    const subscriptionId = (await post({ type: 'checkout', plan: 'Business' })).body.data.subscriptionId
    await post({ type: 'demo', success: true, subscriptionId }).expect(200)
    const site = await Website.create({ ownerId, slot: 1, url: 'https://www.apple.com/', intervalMinutes: 15 })
    const row = await AuditRun.create({ ownerId, websiteId: site.id, url: site.url, scheduledFor: new Date(),
      status: 'completed', score: 84, ai: { status: 'running', leaseToken: 'expired' } })
    await post({ type: 'cancel', subscriptionId }).expect(200)
    const after = await AuditRun.findById(row.id).orFail()
    expect(after.ai).toBeUndefined()
    expect(after.score).toBe(84)
    expect(after.status).toBe('completed')
  })

  it('checks Razorpay pricing, callback identity, signature and current paid status', async () => {
    const { plan, subscription } = provider()
    const { post, get } = await fixture(razorpay)
    plan.item.amount = 499
    await post({ type: 'checkout', plan: 'Pro' }).expect(503)
    plan.item.amount = 49900
    const checkout = await post({ type: 'checkout', plan: 'Pro' }).expect(200)
    expect(checkout.body.data.keyId).toBe(keys.RAZORPAY_KEY_ID)
    expect(checkout.text).not.toContain(keys.RAZORPAY_KEY_SECRET)
    await post({ type: 'demo', subscriptionId: id, success: true }).expect(403)
    const proof = { razorpay_payment_id: 'pay_abc', razorpay_subscription_id: id,
      razorpay_signature: sign(keys.RAZORPAY_KEY_SECRET, 'pay_abc|' + id) }
    await post({ type: 'verify', response: { ...proof, razorpay_signature: '0'.repeat(64) } }).expect(400)
    await post({ type: 'verify', response: { ...proof, razorpay_subscription_id: 'sub_other' } }).expect(409)
    await post({ type: 'verify', response: proof }).expect(200)
    expect((await get()).plan).toBe('Free')
    subscription.status = 'active'
    await post({ type: 'verify', response: proof }).expect(200)
    expect(await get()).toMatchObject({ plan: 'Free', subscription: { status: 'authenticated' } })
    subscription.paid_count = 1
    plan.item.amount = 499
    await post({ type: 'verify', response: proof }).expect(503)
    expect((await get()).plan).toBe('Free')
    plan.item.amount = 49900
    await post({ type: 'verify', response: proof }).expect(200)
    expect((await get()).plan).toBe('Pro')
    await post({ type: 'cancel', subscriptionId: id }).expect(200)
    expect((await get()).plan).toBe('Free')
  })

  it('validates the raw webhook, deduplicates events and handles failed, changed and late charges', async () => {
    const { subscription, fetch } = provider()
    const { app, post, get } = await fixture(razorpay)
    await post({ type: 'checkout', plan: 'Pro' }).expect(200)
    await event(app, 'subscription.charged', 'bad', true).expect(400)
    expect(await BillingEvent.countDocuments()).toBe(0)
    await event(app, 'payment.failed', 'initial').expect(204)
    expect(await get()).toMatchObject({ plan: 'Free', subscription: { status: 'failed' } })
    subscription.status = 'active'
    subscription.paid_count = 1
    await event(app, 'subscription.charged', 'paid').expect(204)
    const hits = fetch.mock.calls.length
    await event(app, 'subscription.charged', 'paid').expect(204)
    expect(fetch).toHaveBeenCalledTimes(hits)
    expect((await get()).plan).toBe('Pro')
    subscription.plan_id = 'plan_business'
    await event(app, 'subscription.updated', 'changed').expect(204)
    expect((await get()).plan).toBe('Business')
    subscription.status = 'pending'
    await event(app, 'subscription.pending', 'unpaid').expect(204)
    expect((await get()).plan).toBe('Free')
    subscription.status = 'cancelled'
    await event(app, 'subscription.cancelled', 'cancelled').expect(204)
    await event(app, 'subscription.charged', 'late').expect(204)
    expect(await get()).toMatchObject({ plan: 'Free', subscription: { status: 'cancelled' } })
  })

  it('rejects oversized and encoded webhook bodies before processing any event', async () => {
    const { app } = await fixture(razorpay)
    const hook = () => request(app).post('/api/v1/webhooks/razorpay').type('json')
    await hook().send(' '.repeat(128 * 1024 + 1)).expect(413)
    await hook().set('Content-Encoding', 'gzip').send('{}').expect(415)
    expect(await BillingEvent.countDocuments()).toBe(0)
  })

  it('resolves invoice-only failures and deduplicates a redelivery without an event ID', async () => {
    const { fetch } = provider()
    const { app, post, get } = await fixture(razorpay)
    await post({ type: 'checkout', plan: 'Pro' }).expect(200)
    const body = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { invoice_id: 'inv_test' } } } })
    const deliver = () => request(app).post('/api/v1/webhooks/razorpay').type('json')
      .set('x-razorpay-signature', sign(keys.RAZORPAY_WEBHOOK_SECRET, body)).send(body)
    fetch.mockResolvedValueOnce(Response.json({ subscription_id: id }))
    await deliver().expect(204)
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/invoices/inv_test'))).toBe(true)
    expect(await get()).toMatchObject({ plan: 'Free', subscription: { status: 'failed' } })
    const calls = fetch.mock.calls.length
    await deliver().expect(204)
    expect(fetch).toHaveBeenCalledTimes(calls)
    expect(await BillingEvent.countDocuments()).toBe(1)
  })

  it('retries an unprocessed webhook after provider failure', async () => {
    const { subscription, fetch } = provider()
    const { app, post, get } = await fixture(razorpay)
    await post({ type: 'checkout', plan: 'Pro' }).expect(200)
    subscription.status = 'active'
    subscription.paid_count = 1
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
    await event(app, 'subscription.activated', 'retry').expect(502)
    expect((await BillingEvent.findById('retry'))?.processedAt).toBeUndefined()
    await event(app, 'subscription.activated', 'retry').expect(204)
    expect((await get()).plan).toBe('Pro')
    expect(await BillingEvent.countDocuments()).toBe(1)
  })

  it('keeps the current tier when Razorpay rejects an immediate plan change', async () => {
    const { subscription, fetch, plan } = provider()
    const { post, get } = await fixture(razorpay)
    await post({ type: 'checkout', plan: 'Pro' }).expect(200)
    subscription.status = 'active'
    subscription.paid_count = 1
    await post({ type: 'refresh', subscriptionId: id }).expect(200)
    plan.id = 'plan_business'
    plan.item.amount = 129900
    fetch.mockResolvedValueOnce(Response.json(plan)).mockResolvedValueOnce(new Response(null, { status: 400 }))
    const change = { type: 'change', plan: 'Business', subscriptionId: id }
    const failed = await post(change).expect(409)
    expect(failed.body.error.code).toBe('CHANGE_UNAVAILABLE')
    expect((await get()).plan).toBe('Pro')
    await post(change).expect(200)
    expect((await get()).plan).toBe('Business')
  })
})
