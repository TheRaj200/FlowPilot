import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import request from 'supertest'
import { AuditRun } from '@flowpilot/database/audits'
import { User } from '@flowpilot/database/accounts'
import { Website } from '@flowpilot/database/websites'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { WebsiteError } from '@flowpilot/network/website'
import { binary } from '../../../../scripts/mongo.ts'
import { processOne } from '../../../worker/src/runner.ts'
import { processSuggestions } from '../../../worker/src/ai/runner.ts'
import { gemini, SuggestionError, type Advisor } from '../../../worker/src/ai/gemini.ts'
import { crawl } from '../../../worker/src/crawl.ts'
import { createApp } from '../app.ts'

vi.mock(import('@flowpilot/network/website'), async original => ({
  ...await original(), verifyWebsite: vi.fn().mockResolvedValue(undefined),
}))

const origin = 'http://127.0.0.1:5173'
const headers = { Origin: origin, 'X-FlowPilot': 'web' }
const app = createApp(undefined, { secret: randomBytes(32).toString('hex'), origin })
const owner = request.agent(app)
const other = request.agent(app)
const path = '/api/v1/websites'
let server: MongoMemoryServer
let runs: string
let siteId: string

beforeAll(async () => {
  server = await MongoMemoryServer.create({ binary, instance: { ip: '127.0.0.1' } })
  await connectDatabase(server.getUri('reports_test'))
  for (const [agent, email] of [[owner, 'a@example.org'], [other, 'b@example.org']] as const) {
    await agent.post('/api/v1/auth/signup').set(headers).send({ email, password: 'isolated test login' }).expect(201)
  }
}, 180_000)

beforeEach(async () => {
  await Promise.all([Website.deleteMany({}), AuditRun.deleteMany({})])
  await User.updateMany({}, { plan: 'Free', disabledAt: null })
  const res = await owner.post(path).set(headers)
    .send({ url: 'https://www.apple.com/?private=value', intervalMinutes: 1440 }).expect(201)
  siteId = res.body.data.id
  runs = path + '/' + siteId + '/runs'
})
afterAll(async () => {
  await disconnectDatabase()
  await server?.stop()
})

const run = () => owner.post(runs).set(headers).send({})
const execute = async (input: string) => crawl(input, async (href, options) => {
  const url = new URL(href)
  await options.before(url, new AbortController().signal)
  const file = url.pathname !== '/'
  return { url, status: file ? 404 : 200, responseMs: 100, type: file ? 'text/plain' : 'text/html',
    body: Buffer.from('<title>Audit fixture</title><h1>Home</h1>') }
}, 0)

it('queues once, keeps reports private and saves the report outside the request', async () => {
  const queued = await owner.get(runs).expect(200)
  expect(queued.body.data.runs).toHaveLength(1)
  expect(queued.body.data.runs[0].status).toBe('queued')
  expect((await run().expect(202)).body.data.id).toBe(queued.body.data.runs[0].id)
  const claim = vi.fn(execute)
  await Promise.all([processOne(claim), processOne(claim)])
  expect(claim).toHaveBeenCalledTimes(1)
  const list = await owner.get(runs).expect(200)
  const first = list.body.data.runs[0]
  expect(first.status).toBe('completed')
  expect(first.report).toBeUndefined()
  const response = await owner.get(runs + '/' + first.id).expect(200)
  expect(response.body.data.report.score).toBe(first.score)
  expect(response.body.data.report.pages[0].title).toBe('Audit fixture')
  expect(response.text).not.toContain('private=value')
  await request(app).get(runs).expect(401)
  await other.get(runs).expect(404)
  await other.get(runs + '/' + first.id).expect(404)
  await other.post(runs).set(headers).send({}).expect(404)
  await run().expect(409)
})

it('retains a failed run with a readable reason and can process a later due slot', async () => {
  await processOne(async () => { throw new WebsiteError('ROBOTS_BLOCKED') })
  const failed = await AuditRun.findOne().orFail()
  expect(failed.error).toMatch(/robots/)
  expect(failed.score).toBeUndefined()
  expect(failed.report).toBeUndefined()
  await Website.updateOne({ _id: siteId }, { nextRunAt: new Date(Date.now() - 60_000) })
  await run().expect(202)
  await processOne(execute)
  const list = await owner.get(runs)
  expect(list.body.data.runs.map((row: {status: string}) => row.status)).toEqual(['completed', 'failed'])
})

it('shows a scheduled retry to the owner without exposing locks or allowing the button to bypass the wait', async () => {
  await processOne(async () => { throw new WebsiteError('HTTP_429', '90') })
  const list = await owner.get(runs).expect(200)
  const [pending] = list.body.data.runs
  expect(pending).toMatchObject({ attempts: 1, status: 'queued', error: 'HTTP 429' })
  expect(pending.leaseToken).toBeUndefined()
  expect(pending.leaseUntil).toBeUndefined()
  expect(Date.parse(pending.retryAt) - Date.parse(pending.retries[0].at)).toBe(90_000)
  const dashboard = (await owner.get(path).expect(200)).body.data[0]
  expect(dashboard).toMatchObject({ active: 'queued', retryAt: pending.retryAt, nextRunAt: list.body.data.nextRunAt })
  expect((await run().expect(202)).body.data.id).toBe(pending.id)
  expect(await processOne(execute)).toBe(false)
  await AuditRun.updateOne({ _id: pending.id }, { retryAt: new Date(0) })
  await processOne(execute)
  const saved = (await owner.get(runs + '/' + pending.id).expect(200)).body.data
  expect(saved).toMatchObject({ attempts: 2, status: 'completed', retryAt: null, error: null })
  expect(saved.retries).toEqual(pending.retries)
  expect((await owner.get(path)).body.data[0].active).toBeNull()
})

it('does not fetch paused sites and reclaims an expired worker lease', async () => {
  await Website.updateOne({ _id: siteId }, { paused: true })
  const fetch = vi.fn(execute)
  await processOne(fetch)
  expect(fetch).not.toHaveBeenCalled()
  await run().expect(403)
  await Website.updateOne({ _id: siteId }, { paused: false, nextRunAt: new Date(1) })
  const result = await run().expect(202)
  await AuditRun.updateOne({ _id: result.body.data.id }, { status: 'running', leaseUntil: new Date(0), leaseToken: 'old' })
  await processOne(fetch)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect((await AuditRun.findById(result.body.data.id))?.status).toBe('completed')
})

it('paginates earlier runs without gaps when a new run arrives', async () => {
  const site = await Website.findById(siteId).orFail()
  const record = (n: number) => ({
    ownerId: site.ownerId, websiteId: site.id, scheduledFor: new Date(n), status: 'failed' as const,
    url: 'https://www.apple.com/', error: 'Website did not respond.',
  })
  const earlier = await AuditRun.insertMany(Array.from({ length: 12 }, (_, i) => ({
    ...record(11 - i), createdAt: new Date(1000),
  })))
  const first = (await owner.get(runs).expect(200)).body.data
  expect(first.runs[0].status).toBe('queued')
  expect(first.runs[1].id).toBe(earlier[0].id)
  expect(first.runs).toHaveLength(10)
  expect(first.hasMore).toBe(true)
  const added = await AuditRun.create(record(12))
  const older = (await owner.get(runs + '?before=' + first.runs.at(-1).id).expect(200)).body.data
  expect(older.hasMore).toBe(false)
  const ids = [...first.runs, ...older.runs].map(row => row.id)
  expect(ids).toHaveLength(13)
  expect(new Set(ids).size).toBe(13)
  expect(ids.slice(1)).toEqual(earlier.map(row => row.id))
  expect(ids).not.toContain(added.id)
  await owner.get(runs + '?before=invalid').expect(404)
})

it('rejects a late result from a worker whose lease has been reassigned', async () => {
  await processOne(async () => {
    await AuditRun.updateOne({ websiteId: siteId }, { leaseUntil: new Date(0) })
    expect(await processOne(execute)).toBe(true)
    throw new WebsiteError('SITE_TIMEOUT')
  })
  expect(await AuditRun.countDocuments({ websiteId: siteId })).toBe(1)
  const done = await AuditRun.findOne({ websiteId: siteId }).orFail()
  expect(done.status).toBe('completed')
  expect(done.error).toBeUndefined()
  expect(done.report.pages[0].title).toBe('Audit fixture')
})

const advisor: Advisor = {
  model: 'test fixture',
  suggest: async input => [{
    issueId: input.findings[0].issueId, headline: 'Describe the page',
    action: 'Write a concise summary in the meta description.',
    verify: 'Inspect the document head for a description.',
  }],
}
const setPlan = (plan: 'Business' | 'Pro' | 'Free') => User.updateOne({ email: 'a@example.org' }, { plan })

it('keeps Free reports AI-free, permits an upgrade and blocks another owner and a subsequent downgrade', async () => {
  await processOne(execute)
  expect(await processSuggestions(advisor)).toBe(false)
  const saved = await AuditRun.findOne().orFail()
  expect(saved.ai).toBeUndefined()
  const url = runs + '/' + saved.id
  const generate = () => owner.post(url + '/suggestions').set(headers).send({})
  expect((await owner.get(url)).body.data.suggestions).toBeNull()
  await generate().expect(403)
  await User.updateMany({}, { plan: 'Pro' })
  await other.post(url + '/suggestions').set(headers).send({}).expect(404)
  expect((await owner.get(url)).body.data.suggestions.status).toBe('available')
  await generate().expect(202)
  await generate().expect(202)
  await processSuggestions(advisor)
  const ready = await owner.get(url).expect(200)
  expect(ready.body.data.suggestions).toMatchObject({ status: 'ready', attempts: 1 })
  expect(ready.body.data.suggestions.items[0].headline).toBe('Describe the page')
  expect(ready.text).not.toContain('leaseToken')
  expect((await owner.get(runs)).text).not.toContain('Describe the page')
  await setPlan('Free')
  const free = await owner.get(url).expect(200)
  expect(free.body.data.report).toEqual(saved.report)
  expect(free.body.data.suggestions).toBeNull()
  expect(free.text).not.toContain('Describe the page')
})

it.each(['Pro', 'Business'] as const)('saves the %s report before dispatch, with a single AI winner', async plan => {
  await setPlan(plan)
  const crawlOnce = vi.fn(execute)
  await processOne(crawlOnce)
  const saved = await AuditRun.findOne().orFail()
  expect(saved.ai?.status).toBe('queued')
  expect(saved.status).toBe('completed')
  const suggest = vi.fn(advisor.suggest)
  const worker = { ...advisor, suggest }
  await Promise.all([processSuggestions(worker), processSuggestions(worker)])
  expect(suggest).toHaveBeenCalledTimes(1)
  expect(await processSuggestions(worker)).toBe(false)
  expect(crawlOnce).toHaveBeenCalledTimes(1)
  const final = await AuditRun.findById(saved.id).orFail()
  expect(final.ai?.items).toHaveLength(1)
  expect(final.report).toEqual(saved.report)
  expect(final.finishedAt).toEqual(saved.finishedAt)
  expect(final.attempts).toBe(1)
})

it('retries only the AI stage on quota and invalid output, then allows a manual recovery', async () => {
  await setPlan('Pro')
  await processOne(execute)
  const original = await AuditRun.findOne().orFail()
  const url = runs + '/' + original.id
  const throttle = new SuggestionError('Request limit.', true, '75')
  const suggest = vi.fn(advisor.suggest).mockRejectedValueOnce(throttle)
    .mockResolvedValueOnce([{ issueId: 'issue-888' }]).mockRejectedValueOnce(new SuggestionError('Timed out.', true))
  const start = Date.now()
  await processSuggestions({ ...advisor, suggest })
  let saved = (await owner.get(url).expect(200)).body.data
  expect(saved.status).toBe('completed')
  expect(saved.suggestions.status).toBe('queued')
  expect(Date.parse(saved.suggestions.retryAt)).toBeGreaterThanOrEqual(start + 75_000)
  expect(await processSuggestions(advisor)).toBe(false)
  for (let i = 0; i < 2; i++) {
    await AuditRun.updateOne({ _id: original.id }, { 'ai.retryAt': new Date(0) })
    await processSuggestions({ ...advisor, suggest })
  }
  saved = (await owner.get(url).expect(200)).body.data
  expect(saved.suggestions).toMatchObject({ status: 'failed', attempts: 3, items: [] })
  expect(saved.report).toEqual(original.report)
  await owner.post(url + '/suggestions').set(headers).send({}).expect(202)
  await processSuggestions(advisor)
  const done = await AuditRun.findOne().orFail()
  expect(done.ai?.status).toBe('ready')
  expect(done.attempts).toBe(1)
  expect(done.report).toEqual(original.report)
  expect(await AuditRun.countDocuments()).toBe(1)
})

it('removes AI work when eligibility changes before dispatch or while waiting for a response', async () => {
  await setPlan('Business')
  await processOne(execute)
  await setPlan('Free')
  const suggest = vi.fn(advisor.suggest)
  await processSuggestions({ ...advisor, suggest })
  expect(suggest).not.toHaveBeenCalled()
  expect((await AuditRun.findOne())?.ai).toBeUndefined()
  await setPlan('Pro')
  await AuditRun.updateOne({}, { ai: { status: 'queued' } })
  await processSuggestions({ ...advisor, suggest: async input => {
    await User.updateOne({ email: 'a@example.org' }, { disabledAt: new Date() })
    return advisor.suggest(input)
  } })
  expect((await AuditRun.findOne())?.ai).toBeUndefined()
})

it('discards a late AI response after a replacement worker has recovered the lease', async () => {
  await setPlan('Business')
  await processOne(execute)
  await processSuggestions({ model: 'expired', suggest: async input => {
    await AuditRun.updateOne({}, { 'ai.leaseUntil': new Date(0) })
    await processSuggestions(advisor)
    return advisor.suggest(input)
  } })
  expect((await AuditRun.findOne())?.ai?.model).toBe(advisor.model)
})

it('keeps the saved score accessible without a provider key', async () => {
  await setPlan('Pro')
  await processOne(execute)
  await processSuggestions(gemini(undefined))
  const row = await AuditRun.findOne().orFail()
  expect(row.ai?.status).toBe('failed')
  expect(row.status).toBe('completed')
  expect(row.score).toBe(row.report.score)
})

it('spends no AI quota for an audit with no findings or for a failed crawl', async () => {
  await setPlan('Pro')
  await processOne(async input => crawl(input, async (href, options) => {
    const url = new URL(href)
    await options.before(url, new AbortController().signal)
    const policy = url.pathname === '/robots.txt'
    const html = '<title>Sample</title><meta name="description" content="Home">' +
      '<h1>Home</h1><div itemtype="https://schema.org/Organization"></div>'
    return { url, status: 200, responseMs: 90, type: policy ? 'text/plain' : 'text/html',
      body: Buffer.from(policy ? 'User-agent: *' : url.pathname === '/sitemap.xml' ? '<urlset></urlset>' : html) }
  }, 0))
  const clean = await AuditRun.findOne().orFail()
  expect(clean.ai).toMatchObject({ status: 'ready', attempts: 0, items: [] })
  expect(clean.score).toBe(100)
  await Website.updateOne({ _id: siteId }, { nextRunAt: new Date(0) })
  await run().expect(202)
  await processOne(async () => { throw new WebsiteError('ROBOTS_BLOCKED') })
  expect((await AuditRun.findOne({ status: 'failed' }).orFail()).ai).toBeUndefined()
  expect(await processSuggestions(advisor)).toBe(false)
})
