import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { User } from '@flowpilot/database/accounts'
import { AuditRun, queueAudit } from '@flowpilot/database/audits'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { Website } from '@flowpilot/database/websites'
import { WebsiteError } from '@flowpilot/network/website'
import type { Plan } from '@flowpilot/shared/plans'
import { binary } from '../../../scripts/mongo.ts'
import { enqueueDue } from './queue.ts'
import { processOne } from './runner.ts'
import { crawl } from './crawl.ts'

let db: MongoMemoryServer
beforeAll(async () => {
  db = await MongoMemoryServer.create({ binary, instance: { ip: '127.0.0.1' } })
  await connectDatabase(db.getUri('scheduler_test'))
}, 180_000)
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Website.deleteMany({}), AuditRun.deleteMany({})])
})
afterAll(async () => {
  await disconnectDatabase()
  await db?.stop()
})

async function add(plan: Plan['name'], intervalMinutes: number, due = 1) {
  const owner = await User.create({ email: plan + due + '@example.org', plan, passwordHash: 'no login' })
  return Website.create({
    ownerId: owner.id, slot: 1, url: 'https://www.apple.com/' + due,
    intervalMinutes, nextRunAt: new Date(due),
  })
}

const sample = (url: string) => crawl(url, async (href, options) => {
  const target = new URL(href)
  await options.before(target, new AbortController().signal)
  const policy = target.pathname === '/robots.txt'
  return { url: target, status: 200, responseMs: 32, type: policy ? 'text/plain' : 'text/html',
    body: Buffer.from(policy ? 'User-agent: *' : '<title>Sample</title><h1>Home</h1>') }
}, 0)

it.each([['Business', 15], ['Pro', 60], ['Free', 1440]] as const)(
  'coalesces missed %s slots and reserves the full interval from the actual start', async (name, minutes) => {
    const site = await add(name, minutes)
    await Promise.all([enqueueDue(), enqueueDue(), queueAudit(site)])
    expect(await AuditRun.countDocuments()).toBe(1)
    await processOne(sample)
    const updated = await Website.findById(site._id).orFail()
    expect(updated.nextRunAt.getTime() - updated.lastStartedAt!.getTime()).toBe(minutes * 60_000)
    await enqueueDue(new Date(updated.nextRunAt.getTime() - 1))
    expect(await AuditRun.countDocuments()).toBe(1)
    await enqueueDue(updated.nextRunAt)
    await enqueueDue(updated.nextRunAt)
    expect(await AuditRun.countDocuments()).toBe(2)
    const next = await AuditRun.findOne({ status: 'queued' }).orFail()
    expect(next.scheduledFor).toEqual(updated.nextRunAt)
    expect(await processOne(sample)).toBe(false)
  },
)

it('uses the current plan for priority, then picks the oldest ready job', async () => {
  const oldest = await add('Free', 1440, 10)
  const wasBusiness = await add('Business', 60, 20)
  const promoted = await add('Pro', 60, 30)
  await enqueueDue()
  await User.updateOne({ _id: wasBusiness.ownerId }, { plan: 'Pro' })
  await User.updateOne({ _id: promoted.ownerId }, { plan: 'Business' })
  const execute = vi.fn(sample)
  for (let i = 0; i < 3; i++) await processOne(execute)
  expect(execute.mock.calls.map(([url]) => url)).toEqual([promoted.url, oldest.url, wasBusiness.url])
})

it('filters paused, disabled, unsupported and future schedules and rechecks after enqueue', async () => {
  const paused = await add('Free', 1440, 1)
  const disabled = await add('Free', 1440, 2)
  await add('Pro', 15, 3)
  await add('Business', 15, Date.now() + 60_000)
  const active = await add('Business', 15, 4)
  await Website.updateOne({ _id: paused.id }, { paused: true })
  await User.updateOne({ _id: disabled.ownerId }, { disabledAt: new Date() })
  await enqueueDue()
  expect(await AuditRun.countDocuments()).toBe(1)
  await User.updateOne({ _id: active.ownerId }, { plan: 'Free' })
  const execute = vi.fn(sample)
  await processOne(execute)
  await enqueueDue()
  expect(execute).not.toHaveBeenCalled()
  expect(await AuditRun.countDocuments({ status: 'failed' })).toBe(1)
  expect(await AuditRun.countDocuments({ status: 'queued' })).toBe(0)
})

it('keeps a single run across retries, releases the worker during backoff and clears the error on success', async () => {
  const site = await add('Business', 15)
  await enqueueDue()
  const first = await AuditRun.findOne().orFail()
  await processOne(async () => { throw new WebsiteError('SITE_TIMEOUT') })
  const waiting = await AuditRun.findById(first.id).orFail()
  expect(waiting.status).toBe('queued')
  expect(waiting.error).toMatch(/timed out/)
  expect(waiting.retryAt!.getTime() - waiting.retries[0].at.getTime()).toBe(30_000)
  expect(waiting.leaseUntil).toBeUndefined()
  await enqueueDue(new Date(Date.now() + 3_600_000))
  expect(await AuditRun.countDocuments()).toBe(1)
  expect(await processOne(sample)).toBe(false)
  await add('Free', 1440, 2)
  await enqueueDue()
  expect(await processOne(sample)).toBe(true)
  await AuditRun.updateOne({ _id: first.id }, { retryAt: new Date(0) })
  await processOne(sample)
  const completed = await AuditRun.findById(first.id).orFail()
  expect(completed.status).toBe('completed')
  expect(completed.attempts).toBe(2)
  expect(completed.error).toBeUndefined()
  expect(completed.retryAt).toBeUndefined()
  expect(completed.retries).toHaveLength(1)
  expect(await AuditRun.countDocuments({ websiteId: site.id })).toBe(1)
})

it('stops a temporary outage after the third attempt and records both delays', async () => {
  await add('Pro', 60)
  await enqueueDue()
  for (let i = 0; i < 3; i++) {
    if (i) await AuditRun.updateOne({ status: 'queued' }, { retryAt: new Date(0) })
    await processOne(async () => { throw new WebsiteError('HTTP_503') })
  }
  const run = await AuditRun.findOne().orFail()
  expect(run.retries.map(row => row.retryAt.getTime() - row.at.getTime())).toEqual([30_000, 120_000])
  expect(run.status).toBe('failed')
  expect(run.attempts).toBe(3)
  expect(run.error).toBe('HTTP 503')
  expect(await processOne(sample)).toBe(false)
})

it('does not retarget an interrupted job to a replacement website', async () => {
  const site = await add('Business', 15)
  await enqueueDue()
  await processOne(async () => { throw new WebsiteError('DNS_UNAVAILABLE') })
  await Website.updateOne({ _id: site.id }, { url: 'https://www.microsoft.com/' })
  await AuditRun.updateOne({}, { retryAt: new Date(0) })
  const execute = vi.fn(sample)
  await processOne(execute)
  expect(execute).not.toHaveBeenCalled()
  expect((await AuditRun.findOne())?.error).toMatch(/address changed/)
})

it('prioritizes Business even across batch boundaries and makes progress past already queued sites', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({
    email: 'batch-' + i + '@example.org', passwordHash: 'no login', plan: 'Free' as const,
  }))
  const owners = await User.insertMany(rows)
  await Website.insertMany(owners.map((user, index) => ({
    ownerId: user._id, slot: 1, url: 'https://www.apple.com/', intervalMinutes: 1440, nextRunAt: new Date(index),
  })))
  const business = await add('Business', 15, 200)
  await enqueueDue()
  expect(await AuditRun.countDocuments()).toBe(100)
  expect(await AuditRun.exists({ websiteId: business.id })).toBeTruthy()
  await enqueueDue()
  expect(await AuditRun.countDocuments()).toBe(102)
})
