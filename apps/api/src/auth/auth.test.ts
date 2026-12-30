import { randomBytes } from 'node:crypto'
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import request, { type Response } from 'supertest'
import { Session, User } from '@flowpilot/database/accounts'
import { BillingOrder } from '@flowpilot/database/billing'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { binary } from '../../../../scripts/mongo.ts'
import { createApp } from '../app.ts'
import { MailError } from '../mail/brevo.ts'
import { oauthSignIn } from './accounts.ts'

const origin = 'http://127.0.0.1:5173'
const secret = randomBytes(48).toString('hex')
const details = { email: 'test@example.org', password: 'a local test password' }
const headers = { Origin: origin, 'X-FlowPilot': 'web' }
const path = '/api/v1/auth/'
const adminPath = '/api/v1/admin/users'
let server: MongoMemoryServer
let app: ReturnType<typeof createApp>
let resetToken: string | undefined

beforeAll(async () => {
  server = await MongoMemoryServer.create({ binary, instance: { ip: '127.0.0.1' } })
  await connectDatabase(server.getUri('flowpilot_test'))
}, 180_000)

afterAll(async () => {
  await disconnectDatabase()
  await server?.stop()
})

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Session.deleteMany({})])
  resetToken = undefined
  app = createApp(undefined, { origin, secret, sendReset: async (_, token) => { resetToken = token } })
})

const post = (route: string, body = {}, cookies = '') =>
  request(app).post(path + route).set(headers).set('Cookie', cookies).send(body)
const session = (cookies: string) => request(app).get(path + 'session').set('Cookie', cookies)
function cookies(res: Response): string[] {
  const headers = res.headers['set-cookie']
  return Array.isArray(headers) ? headers : []
}
const jar = (res: Response) => cookies(res).map(item => item.split(';')[0]).join('; ')

describe('account lifecycle with isolated MongoDB', () => {
  it('creates a normalized Free account, storing only hashes and sending HttpOnly cookies', async () => {
    const result = await post('signup', { ...details, email: ' TEST@example.org ' }).expect(201)
    expect(result.body.data).toEqual({ id: expect.any(String), email: details.email, role: 'user', plan: 'Free' })
    const stored = await User.findById(result.body.data.id).select('+passwordHash').orFail()
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/)
    const saved = await Session.findOne().select('+refreshHash').orFail()
    expect(saved.refreshHash).toHaveLength(64)
    expect(jar(result)).not.toContain(saved.refreshHash)
    expect(cookies(result)).toHaveLength(2)
    for (const value of cookies(result)) expect(value).toMatch(/HttpOnly; SameSite=Lax/)
    const me = await session(jar(result)).expect('Cache-Control', 'no-store').expect(200)
    expect(me.body.data).toEqual(result.body.data)
    await post('signup', details).expect(409)
  })

  it('rejects role injection, cross-origin requests, missing headers, malformed input and weak passwords', async () => {
    await post('signup', { ...details, role: 'admin' }).expect(400)
    await post('signup', { ...details, plan: 'Pro' }).expect(400)
    await post('signup', details).set('Origin', 'https://elsewhere.example').expect(403)
    await request(app).post(path + 'signup').send(details).expect(403)
    await request(app).post(path + 'signup').set(headers).type('json').send('{').expect(400)
    await post('signup', { ...details, password: 'short' }).expect(400)
    expect(await User.countDocuments()).toBe(0)
  })

  it('keeps development-only accounts out of a hosted deployment sharing the same database', async () => {
    await post('signup', details).expect(201)
    await User.updateOne({ email: details.email }, { role: 'admin', developmentOnly: true })
    const local = await post('login', details).expect(200)
    const remote = 'https://app.example.org'
    const hosted = createApp(undefined, { origin: remote, secret })
    await request(hosted).post(path + 'login').set({ ...headers, Origin: remote }).send(details).expect(401)
    await request(hosted).get(adminPath).set('Cookie', local.headers['set-cookie']).expect(401)
  })

  it('rejects wrong credentials and limits repeated attempts', async () => {
    await post('signup', details).expect(201)
    const wrong = await post('login', { ...details, password: 'wrong password' }).expect(401)
    const missing = await post('login', { ...details, email: 'unknown@example.org' }).expect(401)
    expect(missing.body).toEqual(wrong.body)
    for (let i = 0; i < 17; i++) await post('login').expect(400)
    await post('login', details).expect(429)
  })

  it('rotates refresh tokens, revokes the reused family and keeps a separate login alive', async () => {
    const first = jar(await post('signup', details).expect(201))
    const separate = jar(await post('login', details).expect(200))
    const rotated = jar(await post('refresh', {}, first).expect(200))
    expect(rotated).not.toEqual(first)
    expect((await session(rotated)).body.data.email).toBe(details.email)
    await post('refresh', {}, first).expect(401)
    expect((await session(rotated)).body.data).toBeNull()
    await post('refresh', {}, rotated).expect(401)
    expect((await session(separate)).body.data.email).toBe(details.email)
  })

  it('makes both tokens unusable on logout and rejects expired sessions before TTL cleanup', async () => {
    const first = jar(await post('signup', details))
    await post('logout', {}, first).expect(204)
    expect((await session(first)).body.data).toBeNull()
    await post('refresh', {}, first).expect(401)
    const second = jar(await post('login', details))
    await Session.updateMany({}, { $set: { expiresAt: new Date(0) } })
    expect((await session(second)).body.data).toBeNull()
    await post('refresh', {}, second).expect(401)
  })

  it('reports an IP block before issuing tokens and gives identical responses for unknown emails', async () => {
    await post('signup', details).expect(201)
    const sendReset = vi.fn()
    const verifyMail = vi.fn().mockRejectedValue(new MailError('MAIL_IP_BLOCKED', 'Blocked'))
    app = createApp(undefined, { origin, secret, sendReset, verifyMail })
    const known = await post('forgot', { email: details.email }).expect(503)
    const unknown = await post('forgot', { email: 'nobody@example.org' }).expect(503)
    expect(known.body).toEqual({ error: { code: 'MAIL_IP_BLOCKED' } })
    expect(unknown.body).toEqual(known.body)
    expect(sendReset).not.toHaveBeenCalled()
    expect(await User.countDocuments({ resetHash: { $exists: true } })).toBe(0)
    const remote = 'https://flowpilot.example'
    const hosted = createApp(undefined, { origin: remote, secret, sendReset, verifyMail })
    await request(hosted).post(path + 'forgot').set({ ...headers, Origin: remote })
      .send({ email: details.email }).expect(503, { error: { code: 'MAIL_UNAVAILABLE' } })
  })

  it('keeps the earlier link usable if delivery fails, with details only for the signed-in owner', async () => {
    const owner = jar(await post('signup', details))
    await post('forgot', { email: details.email }).expect(202, { data: { delivery: 'email' } })
    const sendReset = vi.fn().mockRejectedValue(new MailError('MAIL_UNAVAILABLE', 'Send failed'))
    app = createApp(undefined, { origin, secret, sendReset })
    await post('forgot', { email: details.email }, owner).expect(503, { error: { code: 'MAIL_UNAVAILABLE' } })
    const anonymous = await post('forgot', { email: details.email }).expect(202)
    const unknown = await post('forgot', { email: 'nobody@example.org' }).expect(202)
    expect(anonymous.body).toEqual(unknown.body)
    await post('reset', { token: resetToken, password: 'updated password' }).expect(204)
  })

  it('uses the file hint only for the explicit local inbox and never returns a token', async () => {
    const sendReset = vi.fn()
    app = createApp(undefined, { origin, secret, sendReset, resetDelivery: 'file' })
    await post('signup', details).expect(201)
    await post('forgot', { email: details.email }).expect(202, { data: { delivery: 'file' } })
    expect(sendReset).toHaveBeenCalledOnce()
  })

  it('accepts a reset link once even under concurrent requests and invalidates other sessions', async () => {
    const first = jar(await post('signup', details))
    const second = jar(await post('login', details))
    const unknown = await post('forgot', { email: 'unknown@example.org' }).expect(202)
    expect(resetToken).toBeUndefined()
    const known = await post('forgot', { email: details.email }).expect(202)
    expect(known.text).toEqual(unknown.text)
    expect(resetToken).toHaveLength(43)
    const next = { token: resetToken, password: 'a new password' }
    const attempts = await Promise.all([post('reset', next), post('reset', next)])
    expect(attempts.map(r => r.status).sort()).toEqual([204, 400])
    expect((await session(first)).body.data).toBeNull()
    await post('refresh', {}, second).expect(401)
    await post('login', details).expect(401)
    await post('login', { ...details, password: next.password }).expect(200)
  })

  it('supersedes old links and enforces expiry', async () => {
    await post('signup', details).expect(201)
    await post('forgot', { email: details.email })
    const previous = resetToken
    await post('forgot', { email: details.email })
    await post('reset', { token: previous, password: details.password }).expect(400)
    await User.updateMany({}, { $set: { resetExpiresAt: new Date(0) } })
    await post('reset', { token: resetToken, password: details.password }).expect(400)
  })

  it('checks admin privileges on the server and revokes disabled users immediately', async () => {
    const user = await post('signup', details)
    const admin = await post('signup', { ...details, email: 'admin@example.org' })
    await User.updateOne({ _id: admin.body.data.id }, { $set: { role: 'admin' } })
    await request(app).get(adminPath).expect(401)
    await request(app).get(adminPath).set('Cookie', jar(user)).expect(403)
    const list = await request(app).get(adminPath).set('Cookie', jar(admin)).expect(200)
    expect(list.body.data).toHaveLength(2)
    expect(list.text).not.toContain('passwordHash')
    const paged = await request(app).get(adminPath + '?page=1&limit=1&q=example&status=Active').set('Cookie', jar(admin)).expect(200)
    expect(paged.body.data).toHaveLength(1)
    expect(paged.body.meta).toMatchObject({ page: 1, limit: 1, total: 2, totalPages: 2 })
    const disable = (id: string, cookie: string) => request(app)
      .post(adminPath + '/' + id + '/disable').set(headers).set('Cookie', cookie).send({})
    await disable(admin.body.data.id, jar(admin)).expect(403)
    await disable(user.body.data.id, jar(user)).expect(403)
    await disable(user.body.data.id, jar(admin)).expect(204)
    expect((await session(jar(user))).body.data).toBeNull()
    await post('refresh', {}, jar(user)).expect(401)
    await post('login', details).expect(401)
    await request(app).post(adminPath + '/' + user.body.data.id + '/enable').set(headers).set('Cookie', jar(admin)).send({}).expect(204)
    const restored = await post('login', details).expect(200)
    await BillingOrder.create({
      _id: 'ord_test_1', ownerId: user.body.data.id, provider: 'demo', status: 'paid', open: false, paidAt: new Date(),
      offer: { id: 'Pro', name: 'Pro', amount: 49900, version: 1, siteLimit: 10, minInterval: 60, ai: true, priority: false, visible: true },
    })
    await request(app).get('/api/v1/admin/overview').set('Cookie', jar(restored)).expect(403)
    const overview = await request(app).get('/api/v1/admin/overview').set('Cookie', jar(admin)).expect(200)
    expect(overview.body.data.earnings).toMatchObject({ totalRevenue: 49900, monthRevenue: 49900, paidOrders: 1, refundedOrders: 0 })
    expect(overview.body.data.daily).toHaveLength(7)
    expect(overview.body.data.recentOrders[0]).toMatchObject({ id: 'ord_test_1', email: details.email, plan: 'Pro', amount: 49900 })
  })

  it('updates authenticated profile details and password while invalidating other sessions', async () => {
    const first = jar(await post('signup', details).expect(201))
    const other = jar(await post('login', details).expect(200))
    const profile = await request(app).patch('/api/v1/auth/profile').set(headers).set('Cookie', first)
      .send({ name: 'Raj Admin', email: 'raj.updated@example.org' }).expect(200)
    expect(profile.body.data).toMatchObject({ name: 'Raj Admin', email: 'raj.updated@example.org' })
    await request(app).post('/api/v1/auth/password').set(headers).set('Cookie', first)
      .send({ currentPassword: 'wrong password', newPassword: 'brand new password' }).expect(401)
    const rotated = jar(await request(app).post('/api/v1/auth/password').set(headers).set('Cookie', first)
      .send({ currentPassword: details.password, newPassword: 'brand new password' }).expect(200))
    expect((await session(rotated)).body.data.email).toBe('raj.updated@example.org')
    expect((await session(other)).body.data).toBeNull()
  })

  it('creates OAuth accounts without passwords, links existing emails, and protects state callbacks', async () => {
    const providers = await request(app).get('/api/v1/auth/providers').expect(200)
    expect(providers.body.data).toEqual({ google: false, github: false })

    const unconfigured = await request(app).get('/api/v1/auth/google').expect(302)
    expect(unconfigured.headers.location).toBe(`${origin}/login?oauthError=unavailable`)

    const oauthApp = createApp(undefined, {
      secret,
      origin,
      oauth: {
        google: { clientID: 'g-id', clientSecret: 'g-sec' },
        github: { clientID: 'gh-id', clientSecret: 'gh-sec' },
      },
    })
    const configured = await request(oauthApp).get('/api/v1/auth/providers').expect(200)
    expect(configured.body.data).toEqual({ google: true, github: true })

    const start = await request(oauthApp).get('/api/v1/auth/google?plan=Pro').expect(302)
    expect(start.headers.location).toContain('accounts.google.com')
    expect(String(start.headers['set-cookie'])).toContain('fp_oauth_state=')

    const badCallback = await request(oauthApp).get('/api/v1/auth/google/callback?state=tampered').expect(302)
    expect(badCallback.headers.location).toBe(`${origin}/login?oauthError=invalid_state`)

    const created = await oauthSignIn({ provider: 'google', providerId: 'g-123', email: 'oauth@example.org', name: 'OAuth User' })
    expect(created.ok).toBe(true)
    await post('login', { email: 'oauth@example.org', password: details.password }).expect(401)

    const linked = await oauthSignIn({ provider: 'github', providerId: 'gh-456', email: 'oauth@example.org' })
    expect(linked.ok && linked.user.id).toBe(created.ok ? created.user.id : '')

    await User.updateOne({ email: 'oauth@example.org' }, { $set: { disabledAt: new Date() } })
    const blocked = await oauthSignIn({ provider: 'google', providerId: 'g-123', email: 'oauth@example.org' })
    expect(blocked).toEqual({ ok: false, code: 'disabled' })

    // Linking OAuth onto a previously password-only account clears its unverified password so old credentials cannot sign in.
    const takeoverEmail = 'takeover@example.org'
    await post('signup', { email: takeoverEmail, password: details.password }).expect(201)
    const promoted = await oauthSignIn({ provider: 'google', providerId: 'g-999', email: takeoverEmail })
    expect(promoted.ok).toBe(true)
    await post('login', { email: takeoverEmail, password: details.password }).expect(401)
  })
})
