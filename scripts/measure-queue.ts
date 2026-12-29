import assert from 'node:assert/strict'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { User } from '@flowpilot/database/accounts'
import { Website } from '@flowpilot/database/websites'
import { AuditRun } from '@flowpilot/database/audits'
import { claimReady, enqueueDue } from '../apps/worker/src/queue.ts'
import { binary } from './mongo.ts'

// Exercise database work only. Never connect to the application database or fetch a page.
const db = await MongoMemoryServer.create({ binary, instance: { ip: '127.0.0.1' } })
try {
  await connectDatabase(db.getUri('queue_sample'))
  const count = 10_000
  const start = Date.now()
  for (let offset = 0; offset < count; offset += 500) {
    const accounts = Array.from({ length: 500 }, (_, i) => ({
      email: 'test-' + (offset + i) + '@example.org', plan: 'Pro' as const, disabledAt: null,
      passwordHash: 'offline fixture',
    }))
    const result = await User.collection.insertMany(accounts)
    await Website.collection.insertMany(accounts.map((_, i) => ({
      ownerId: result.insertedIds[i], url: 'https://www.apple.com/', slot: 1,
      intervalMinutes: 60, paused: false, nextRunAt: new Date(start + (offset + i) * 3_600_000 / count),
    })))
  }

  async function measure(label: string, instant: Date, expected: number) {
    const before = performance.now()
    await enqueueDue(instant)
    const queued = performance.now()
    const job = await claimReady(instant)
    const claimed = performance.now()
    assert.equal(await AuditRun.countDocuments(), expected)
    assert(job)
    console.log(label, {
      jobs: expected, enqueueMs: Math.round(queued - before), claimMs: Math.round(claimed - queued),
    })
  }
  await measure('First five seconds of evenly distributed hourly jobs', new Date(start + 4999), 14)
  await measure('First catch-up batch after an hour of downtime', new Date(start + 3_600_000), 114)
} finally {
  await disconnectDatabase()
  await db.stop()
}
