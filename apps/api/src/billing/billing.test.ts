import { plusMonth } from './service.ts'
import { expireDue } from '@flowpilot/database/membership'
import { enqueueDue } from '../../../worker/src/queue.ts'
import { createHmac, randomBytes } from 'node:crypto'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { User, Session } from '@flowpilot/database/accounts'
import { AuditRun } from '@flowpilot/database/audits'
import { BillingEvent, BillingOrder, BillingPlan } from '@flowpilot/database/billing'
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
}
const razorpay = configuredGateway(keys, false)!
const id = 'order_fixture'
const start = (plan = 'Pro', version = 1) => ({ type: 'checkout', plan, version })
const paid = (orderId: string) => ({ type: 'demo', orderId, success: true })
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
  await Promise.all([BillingEvent.deleteMany({}), BillingOrder.deleteMany({}), BillingPlan.deleteMany({}), Website.deleteMany({}), AuditRun.deleteMany({}),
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


const hook = '/api/v1/webhooks/razorpay'
function provider() {
  const payment = { id: 'pay_test', order_id: id, amount: 49900, currency: 'INR', captured: true, status: 'captured' }
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url.startsWith('https://api.razorpay.com/v1/orders')).toBe(true)
    if (init.method === 'POST') return Response.json({ ...JSON.parse(String(init.body)), id, status: 'created' })
    return Response.json({ items: [payment] })
  })
  vi.stubGlobal('fetch', fetch)
  return { payment, fetch }
}

function sign(secret: string, body: string) {
  return createHmac('sha256', secret).update(body).digest('hex')
}
const proof = {
  razorpay_payment_id: 'pay_test', razorpay_order_id: id,
  razorpay_signature: sign(keys.RAZORPAY_KEY_SECRET, id + '|pay_test'),
}
function event(app: ReturnType<typeof createApp>, name: string, eventId: string, tamper = false) {
  const body = JSON.stringify({ event: name, payload: { payment: { entity: { order_id: id } } } }, null, 2)
  const signature = sign(keys.RAZORPAY_WEBHOOK_SECRET, body)
  return request(app).post(hook).type('json')
    .set('x-razorpay-event-id', eventId).set('x-razorpay-signature', signature).send(tamper ? body + ' ' : body)
}

describe('one-month orders', () => {
  it('restricts local simulation and requires a separate webhook secret', () => {
    expect(configuredGateway({}, true)).toBe(demo)
    expect(configuredGateway({}, false)).toBeUndefined()
    expect(configuredGateway({ NODE_ENV: 'production' }, true)).toBeUndefined()
    expect(configuredGateway({ RAZORPAY_KEY_ID: keys.RAZORPAY_KEY_ID }, true)).toBeUndefined()
    expect(configuredGateway({ ...keys, RAZORPAY_KEY_ID: 'rzp_live_fixture' }, true)).toBeUndefined()
    expect(configuredGateway({ ...keys, RAZORPAY_WEBHOOK_SECRET: keys.RAZORPAY_KEY_SECRET }, true)).toBeUndefined()
    expect(razorpay.provider).toBe('razorpay')
  })

  it('requires authentication and a version, rejects forged amounts and isolates orders', async () => {
    const { app, post, client, get } = await fixture(demo)
    await request(app).get(path).expect(401)
    await client.post(path).send(start()).expect(403)
    await post({ type: 'checkout', plan: 'Pro' }).expect(400)
    await post({ ...start(), amount: 1 }).expect(400)
    await post(start('Free')).expect(409)
    const { orderId } = (await post(start()).expect(200)).body.data
    expect((await post(start())).body.data.orderId).toBe(orderId)
    const other = await fixture(demo, 'other@example.org')
    await other.post(paid(orderId)).expect(409)
    await post({ ...paid(orderId), success: false }).expect(200)
    expect(await get()).toMatchObject({ plan: 'Free', pending: { status: 'failed' } })
    await post(paid(orderId)).expect(200)
    expect((await get()).plan).toBe('Pro')
    expect((await get()).receipts).toMatchObject([{ orderId, amount: 49900, status: 'paid', plan: 'Pro' }])
    expect((await other.get()).receipts).toEqual([])
    expect((await other.get()).plan).toBe('Free')
    await post(paid(orderId)).expect(409)
  })

  it('blocks renewal after a scheduled switch until the owner explicitly undoes it', async () => {
    const { post, get, ownerId } = await fixture(demo)
    const orderId = (await post(start())).body.data.orderId
    await post(paid(orderId)).expect(200)
    await User.updateOne({ _id: ownerId }, { 'membership.endsAt': new Date(Date.now() + 86400000) })
    await post({ type: 'cancel', orderId }).expect(200)
    const res = await post(start()).expect(409)
    expect(res.body.error.code).toBe('END_SCHEDULED')
    expect((await get()).plan).toBe('Pro')
    expect(await BillingOrder.countDocuments()).toBe(1)
    await post({ type: 'undo', orderId }).expect(200)
    await post(start()).expect(200)
  })

  it('serializes concurrent starts', async () => {
    const { post } = await fixture(demo)
    const responses = await Promise.all([post(start()), post(start())])
    expect(responses.some(r => r.status === 200)).toBe(true)
    expect(await BillingOrder.countDocuments()).toBe(1)
  })

  it.each([false, true])('downgrades forty sites to one daily schedule with initial manual pause = %s', async manual => {
    const { post, get, ownerId } = await fixture(demo)
    const first = (await post(start())).body.data.orderId
    await post(paid(first)).expect(200)
    const orderId = (await post(start('Business'))).body.data.orderId
    await post(paid(orderId)).expect(200)
    expect((await get()).plan).toBe('Business')
    const lastStartedAt = new Date()
    await Website.insertMany(Array.from({ length: 40 }, (_, i) => ({
      lastStartedAt, nextRunAt: new Date(lastStartedAt.getTime() + 900_000),
      ownerId, slot: i + 1, url: 'https://www.apple.com/?test=' + i, paused: manual && i === 0, intervalMinutes: 15,
    })))
    await post(start('Pro')).expect(409)
    await post({ type: 'cancel', orderId }).expect(200)
    expect((await get()).membership.endRequested).toBe(true)
    expect((await get()).plan).toBe('Business')
    expect(await Website.countDocuments({ intervalMinutes: 15 })).toBe(40)
    await post({ type: 'undo', orderId }).expect(200)
    expect((await get()).membership.endRequested).toBe(false)
    await post({ type: 'cancel', orderId }).expect(200)
    await User.updateOne({ _id: ownerId }, { 'membership.endsAt': new Date(0) })
    await expireDue()
    expect((await get()).plan).toBe('Free')
    expect(await Website.countDocuments({ intervalMinutes: 1440 })).toBe(40)
    expect(await Website.countDocuments({ nextRunAt: new Date(lastStartedAt.getTime() + 86_400_000) })).toBe(40)
    expect(await Website.countDocuments({ paused: true })).toBe(39)
    expect((await Website.findOne({ paused: false }))?.slot).toBe(manual ? 2 : 1)
    expect((await Website.findOne({ slot: 1 }))?.pausedByPlan).toBe(false)
    expect(await Website.countDocuments({ pausedByPlan: true })).toBe(manual ? 38 : 39)
    const next = (await post(start('Pro'))).body.data.orderId
    await post({ type: 'demo', orderId: next, success: true }).expect(200)
    await post({ type: 'cancel', orderId }).expect(409)
    expect((await get()).plan).toBe('Pro')
    expect(await Website.countDocuments({ paused: false })).toBe(1)
  })

  it('revokes pending AI leases at scheduled expiry while keeping the underlying audit', async () => {
    const { post, ownerId } = await fixture(demo)
    const orderId = (await post(start('Business'))).body.data.orderId
    await post({ type: 'demo', success: true, orderId }).expect(200)
    const site = await Website.create({ ownerId, slot: 1, url: 'https://www.apple.com/', intervalMinutes: 15 })
    const row = await AuditRun.create({ ownerId, websiteId: site.id, url: site.url, scheduledFor: new Date(),
      status: 'completed', score: 84, ai: { status: 'running', leaseToken: 'expired' } })
    await post({ type: 'cancel', orderId }).expect(200)
    expect((await AuditRun.findById(row.id))?.ai?.status).toBe('running')
    await User.updateOne({ _id: ownerId }, { 'membership.endsAt': new Date(0) })
    await expireDue()
    const after = await AuditRun.findById(row.id).orFail()
    expect(after.ai).toBeUndefined()
    expect(after.score).toBe(84)
    expect(after.status).toBe('completed')
  })


  it('grants only after valid proof and capture of the exact server price', async () => {
    const { payment } = provider()
    const { post, get } = await fixture(razorpay)
    const response = await post(start()).expect(200)
    expect(response.text).not.toContain(keys.RAZORPAY_KEY_SECRET)
    await post(paid(id)).expect(403)
    const verify = (data = proof) => post({ type: 'verify', response: data })
    await verify({ ...proof, razorpay_signature: '0'.repeat(64) }).expect(400)
    await verify({ ...proof, razorpay_order_id: 'order_other' }).expect(409)
    payment.amount = 499
    await verify().expect(502)
    payment.amount = 49900
    payment.status = 'authorized'
    await verify().expect(200)
    expect(await get()).toMatchObject({ plan: 'Free', pending: { status: 'authorized' } })
    payment.status = 'captured'
    await verify().expect(200)
    expect((await get()).plan).toBe('Pro')
    const end = (await get()).membership.endsAt
    await verify().expect(200)
    expect((await get()).membership.endsAt).toBe(end)
  })

  it('checks raw bytes, deduplicates webhooks, handles retries, refunds and late events', async () => {
    const { payment, fetch } = provider()
    const { app, post, get } = await fixture(razorpay)
    await post(start()).expect(200)
    await event(app, 'order.paid', 'bad', true).expect(400)
    expect(await BillingEvent.countDocuments()).toBe(0)
    payment.status = 'failed'
    await event(app, 'payment.failed', 'initial').expect(204)
    expect((await get()).pending.status).toBe('failed')
    payment.status = 'captured'
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
    await event(app, 'order.paid', 'retry').expect(502)
    expect((await BillingEvent.findById('retry'))?.processedAt).toBeUndefined()
    await event(app, 'order.paid', 'retry').expect(204)
    const calls = fetch.mock.calls.length
    await event(app, 'order.paid', 'retry').expect(204)
    expect(fetch).toHaveBeenCalledTimes(calls)
    await event(app, 'payment.failed', 'late').expect(204)
    expect((await get()).plan).toBe('Pro')
    payment.status = 'refunded'
    await event(app, 'refund.processed', 'refund').expect(204)
    payment.status = 'captured'
    await event(app, 'payment.captured', 'old').expect(204)
    expect((await get()).plan).toBe('Free')
  })

  it('rejects oversized and encoded webhook bodies', async () => {
    const { app } = await fixture(razorpay)
    await request(app).post(hook).type('json').send(' '.repeat(128 * 1024 + 1)).expect(413)
    await request(app).post(hook).type('json').set('Content-Encoding', 'gzip').send('{}').expect(415)
    expect(await BillingEvent.countDocuments()).toBe(0)
  })

  it('keeps access on failed renewal and adds one calendar month on success', async () => {
    const { post, get, ownerId } = await fixture(demo)
    await post(paid((await post(start())).body.data.orderId)).expect(200)
    await post(start()).expect(409)
    expect(await BillingOrder.countDocuments()).toBe(1)
    await User.updateOne({ _id: ownerId }, { 'membership.endsAt': new Date(Date.now() + 86400000) })
    const end = (await get()).membership.endsAt
    const next = (await post(start())).body.data.orderId
    await post({ ...paid(next), success: false }).expect(200)
    expect((await get()).membership.endsAt).toBe(end)
    await post(paid(next)).expect(200)
    expect((await get()).membership.endsAt).toBe(plusMonth(new Date(end)).toISOString())
    expect(plusMonth(new Date('2028-01-31T10:00:00Z')).toISOString()).toBe('2028-02-29T10:00:00.000Z')
  })

  it('automatically expires access without a browser or a new charge', async () => {
    const { post, get, ownerId } = await fixture(demo)
    await post(paid((await post(start())).body.data.orderId))
    await User.updateOne({ _id: ownerId }, { 'membership.endsAt': new Date(0) })
    await expireDue()
    expect(await get()).toMatchObject({ plan: 'Free', membership: null })
    expect(await BillingOrder.countDocuments()).toBe(1)
  })
})

const adminPath = '/api/v1/admin/plans'
const custom = { name: 'Studio', amount: 34950, siteLimit: 4, minInterval: 60, ai: false, priority: true, visible: true }
async function admin() {
  const info = await fixture(demo, 'admin@example.org')
  await User.updateOne({ _id: info.ownerId }, { role: 'admin' })
  const create = (input: object) => info.client.post(adminPath).set(headers).send(input)
  const edit = (key: string, input: object) => info.client.patch(adminPath + '/' + key).set(headers).send(input)
  return { ...info, create, edit }
}

describe('admin pricing', () => {
  it('checks admin role and rejects invalid amounts, reserved names and invalid limits', async () => {
    const { client } = await fixture(demo)
    await client.get(adminPath).expect(403)
    await client.post(adminPath).set(headers).send(custom).expect(403)
    const { create } = await admin()
    for (const amount of [0, -1, 500.5, 10000001]) await create({ ...custom, amount }).expect(400)
    await create({ ...custom, name: 'pro' }).expect(409)
    await create({ ...custom, siteLimit: 0 }).expect(400)
    await create({ ...custom, minInterval: 1 }).expect(400)
    await create(custom).expect(201)
    await create({ ...custom, name: 'studio' }).expect(409)
  })

  it('changes a default price, preserves required benefits and rejects a stale tab', async () => {
    const { edit, app } = await admin()
    const change = { ...custom, name: 'Pro', version: 1, siteLimit: 10, ai: true, priority: false }
    await edit('Pro', { ...change, siteLimit: 100 }).expect(400)
    await edit('Free', change).expect(400)
    await edit('Pro', change).expect(200)
    await edit('Pro', change).expect(409)
    const rows = (await request(app).get('/api/v1/plans')).body.data
    expect(rows[1]).toMatchObject({ id: 'Pro', amount: 34950, version: 2 })
  })

  it('uses the saved amount in paise, locks an open quote and hides archived plans', async () => {
    const { create, edit } = await admin()
    const { id: key } = (await create(custom).expect(201)).body.data[1]
    const { fetch } = provider()
    const { post } = await fixture(razorpay)
    await post(start(key)).expect(200)
    const payload = JSON.parse(String(fetch.mock.calls[0][1].body))
    expect(payload).toMatchObject({ amount: custom.amount, currency: 'INR', partial_payment: false })
    expect(payload.receipt.length).toBeLessThanOrEqual(40)
    await edit(key, { ...custom, amount: 59900, version: 1 }).expect(200)
    expect((await post(start(key))).body.data.offer.amount).toBe(custom.amount)
    const other = await fixture(demo, 'fresh@example.org')
    await other.post(start(key)).expect(409)
    await edit(key, { ...custom, visible: false, version: 2 }).expect(200)
    await other.post(start(key, 3)).expect(409)
    expect((await other.get()).catalog).toHaveLength(3)
  })

  it('applies custom limits to the session, API, queue and purchased snapshot', async () => {
    const { create, edit } = await admin()
    const { id: key } = (await create(custom).expect(201)).body.data[1]
    const { post, ownerId, client, get } = await fixture(demo)
    const { orderId } = (await post(start(key))).body.data
    await post(paid(orderId)).expect(200)
    await edit(key, { ...custom, siteLimit: 1, amount: 99000, version: 1 }).expect(200)
    expect((await get()).membership.offer).toMatchObject(custom)
    const session = await client.get('/api/v1/auth/session')
    expect(session.body.data.planEndsAt).toBe((await get()).membership.endsAt)
    expect(session.body.data).not.toHaveProperty('membership')
    expect(session.body.data.entitlements).toMatchObject({ name: 'Studio', siteLimit: 4, ai: false })
    await client.post('/api/v1/websites').set(headers).send({ url: 'https://www.apple.com/', intervalMinutes: 15 }).expect(403)
    const site = await Website.create({ ownerId, slot: 1, url: 'https://www.apple.com/', intervalMinutes: 60 })
    await enqueueDue()
    expect(await AuditRun.countDocuments({ websiteId: site._id })).toBe(1)
    await User.updateOne({ _id: ownerId }, { 'membership.endsAt': new Date(0) })
    const expired = await client.get('/api/v1/auth/session')
    expect(expired.body.data.plan).toBe('Free')
    expect(expired.body.data).not.toHaveProperty('planEndsAt')
    expect((await Website.findById(site._id))?.intervalMinutes).toBe(1440)
  })
})
