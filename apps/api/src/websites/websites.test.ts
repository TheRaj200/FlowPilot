import { randomBytes } from 'node:crypto'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest'
import request from 'supertest'
import { User, Session } from '@flowpilot/database/accounts'
import { AuditRun } from '@flowpilot/database/audits'
import { Website } from '@flowpilot/database/websites'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { WebsiteError, verifyWebsite } from '@flowpilot/network/website'
import { binary } from '../../../../scripts/mongo.ts'
import { createApp } from '../app.ts'

vi.mock(import('@flowpilot/network/website'), async original => ({
  ...await original(), verifyWebsite: vi.fn(),
}))

const origin = 'http://127.0.0.1:5173'
const headers = { Origin: origin, 'X-FlowPilot': 'web' }
const path = '/api/v1/websites'
const apple = { url: 'www.apple.com', intervalMinutes: 1440 }
const microsoft = { url: 'https://www.microsoft.com/', intervalMinutes: 1440 }
let db: MongoMemoryServer
let app: ReturnType<typeof createApp>
let owner: ReturnType<typeof request.agent>
let stranger: ReturnType<typeof request.agent>

beforeAll(async () => {
  db = await MongoMemoryServer.create({ binary, instance: { ip: '127.0.0.1' } })
  await connectDatabase(db.getUri('website_test'))
}, 180_000)

beforeEach(async () => {
  await Promise.all([AuditRun.deleteMany({}), Website.deleteMany({}), User.deleteMany({}), Session.deleteMany({})])
  vi.mocked(verifyWebsite).mockReset().mockResolvedValue(undefined)
  app = createApp(undefined, { origin, secret: randomBytes(32).toString('hex') })
  owner = request.agent(app)
  stranger = request.agent(app)
  for (const [client, email] of [[owner, 'owner@example.org'], [stranger, 'other@example.org']] as const) {
    await client.post('/api/v1/auth/signup').set(headers).send({ email, password: 'temporary test login' }).expect(201)
  }
})

afterAll(async () => {
  await disconnectDatabase()
  await db?.stop()
})

async function setPlan(plan: string) {
  await User.updateOne({ email: 'owner@example.org' }, { $set: { plan } })
}

const add = (data: object) => owner.post(path).set(headers).send(data)
const edit = (id: string, data: object) => owner.patch(path + '/' + id).set(headers).send(data)
const list = async () => (await owner.get(path).expect(200)).body.data

describe('website management on standalone MongoDB', () => {
  it('keeps the previous score during a new run and hides it after a URL change', async () => {
    const { body: { data } } = await add(apple).expect(201)
    const first = await AuditRun.findOne({ websiteId: data.id }).orFail()
    const finishedAt = new Date()
    await AuditRun.updateOne({ _id: first.id }, { status: 'completed', score: 0, report: { version: 1 }, finishedAt })
    await AuditRun.create({ _id: '000000000000000000000001', ownerId: first.ownerId, websiteId: first.websiteId, url: first.url,
      scheduledFor: new Date(first.scheduledFor.getTime() + 86400000), status: 'queued' })
    expect(await list()).toMatchObject([{ active: 'queued', score: 0, limited: true, lastRunAt: finishedAt.toISOString() }])
    expect(await stranger.get(path).then(response => response.body.data)).toEqual([])
    await edit(data.id, { ...microsoft, version: 0 }).expect(200)
    expect((await list())[0]).not.toHaveProperty('score')
  })

  it('shows failures without implying a zero score and keeps the summary scoped to the owner', async () => {
    const { body: { data } } = await add(apple).expect(201)
    const finishedAt = new Date()
    await AuditRun.updateOne({ websiteId: data.id }, { status: 'failed', finishedAt })
    const other = await User.findOne({ email: 'other@example.org' }).orFail()
    await AuditRun.create({ ownerId: other.id, websiteId: data.id, url: data.url,
      status: 'completed', score: 95, finishedAt, scheduledFor: new Date(1234) })
    expect(await list()).toMatchObject([{ score: null, lastRunAt: finishedAt.toISOString() }])
  })

  it('measures a changed interval from the previous start, even after a pause and resume', async () => {
    await setPlan('Business')
    const { body: { data } } = await add({ ...apple, intervalMinutes: 15 }).expect(201)
    const lastStartedAt = new Date(Date.now() - 10_000)
    await Website.updateOne({ _id: data.id }, {
      lastStartedAt, nextRunAt: new Date(lastStartedAt.getTime() + 900_000),
    })
    await edit(data.id, { ...apple, version: 0 }).expect(200)
    await edit(data.id, { paused: true, version: 1 }).expect(200)
    await edit(data.id, { paused: false, version: 2 }).expect(200)
    const next = async () => (await Website.findById(data.id).orFail()).nextRunAt.getTime()
    expect(await next()).toBe(lastStartedAt.getTime() + 86_400_000)
    await edit(data.id, { ...apple, intervalMinutes: 60, version: 3 }).expect(200)
    expect(await next()).toBe(lastStartedAt.getTime() + 3_600_000)
  })

  it('requires authentication, scopes reads and updates by owner and rejects forged inputs', async () => {
    await request(app).get(path).expect(401)
    await owner.post(path).send(apple).expect(403)
    await add({ ...apple, plan: 'Business' }).expect(400)
    await add({ ...apple, ownerId: 'override' }).expect(400)
    const { body: { data } } = await add(apple).expect(201)
    expect(data).toMatchObject({ url: 'https://www.apple.com/', paused: false, version: 0 })
    expect(data.ownerId).toBeUndefined()
    expect((await stranger.get(path)).body.data).toEqual([])
    await stranger.patch(path + '/' + data.id).set(headers).send({ paused: true, version: 0 }).expect(404)
    expect(await list()).toEqual([data])
  })

  it('rejects hourly Free requests on create and edit before contacting the website', async () => {
    await add({ ...apple, intervalMinutes: 60 }).expect(403)
    expect(verifyWebsite).not.toHaveBeenCalled()
    const { body: { data } } = await add(apple).expect(201)
    await edit(data.id, { ...apple, intervalMinutes: 60, version: 0 }).expect(403)
    expect(await list()).toEqual([data])
  })

  it('enforces the last available slot with racing requests and keeps a paused site in the quota', async () => {
    const two = await Promise.all([add(apple), add(microsoft)])
    expect(two.map(response => response.status).sort()).toEqual([201, 409])
    expect(await Website.countDocuments()).toBe(1)
    const [site] = await list()
    await edit(site.id, { paused: true, version: 0 }).expect(200)
    await add({ ...apple, url: 'https://react.dev/' }).expect(409)
  })

  it('preserves a site on failed verification, retries resume and detects stale edits', async () => {
    vi.mocked(verifyWebsite).mockRejectedValueOnce(new WebsiteError('DOMAIN_NOT_FOUND'))
    const failed = await add(apple).expect(422)
    expect(failed.body.error.code).toBe('DOMAIN_NOT_FOUND')
    expect(await list()).toEqual([])
    const { body: { data } } = await add(apple).expect(201)
    const updated = await edit(data.id, { ...microsoft, version: 0 }).expect(200)
    expect(updated.body.data).toMatchObject({ ...microsoft, version: 1 })
    await edit(data.id, { paused: true, version: 0 }).expect(409)
    await edit(data.id, { paused: true, version: 1 }).expect(200)
    vi.mocked(verifyWebsite).mockRejectedValueOnce(new WebsiteError('SITE_TIMEOUT'))
    await edit(data.id, { paused: false, version: 2 }).expect(422)
    expect((await list())[0].paused).toBe(true)
    await edit(data.id, { paused: false, version: 2 }).expect(200)
    expect((await list())[0]).toMatchObject({ paused: false, version: 3 })
  })

  it('deduplicates canonical URLs on create and edit', async () => {
    await setPlan('Pro')
    await add(apple).expect(201)
    await add({ ...apple, url: 'https://WWW.APPLE.COM/#top' }).expect(409)
    const second = await add(microsoft).expect(201)
    await edit(second.body.data.id, { ...apple, version: 0 }).expect(409)
    expect(await list()).toHaveLength(2)
  })

  it('limits bursts per user without blocking another account', async () => {
    for (let i = 0; i < 30; i++) await add({}).expect(400)
    await add(apple).expect(429)
    await stranger.post(path).set(headers).send(apple).expect(201)
  })

  it('allows ten hourly Pro sites and additional 15-minute Business sites', async () => {
    await setPlan('Pro')
    await add({ ...apple, intervalMinutes: 15 }).expect(403)
    for (let i = 0; i < 10; i++) {
      await add({ url: 'https://www.apple.com/store?test=' + i, intervalMinutes: 60 }).expect(201)
    }
    await add(microsoft).expect(409)
    await setPlan('Business')
    await add({ ...microsoft, intervalMinutes: 15 }).expect(201)
    expect(await list()).toHaveLength(11)
  })

  it('deletes a website with its runs, enforces owner scope and reuses the freed slot', async () => {
    await setPlan('Pro')
    const first = (await add(apple).expect(201)).body.data
    const second = (await add(microsoft).expect(201)).body.data
    await stranger.delete(path + '/' + first.id).set(headers).expect(404)
    await owner.delete(path + '/' + first.id).set(headers).expect(200)
    expect(await AuditRun.countDocuments({ websiteId: first.id })).toBe(0)
    const replacement = (await add({ url: 'https://react.dev/', intervalMinutes: 60 }).expect(201)).body.data
    expect(await list()).toHaveLength(2)
    expect((await Website.findById(replacement.id).orFail()).slot).toBe(1)
    expect((await Website.findById(second.id).orFail()).slot).toBe(2)
    const paged = (await owner.get(path + '?page=1&limit=1&q=react').expect(200)).body
    expect(paged.data).toHaveLength(1)
    expect(paged.meta).toMatchObject({ page: 1, limit: 1, total: 1, totalPages: 1, allCount: 2 })
  })
})
