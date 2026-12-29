import { randomUUID } from 'node:crypto'
import { User } from '@flowpilot/database/accounts'
import { AuditRun, publicAddress } from '@flowpilot/database/audits'
import { Website } from '@flowpilot/database/websites'
import { report } from '@flowpilot/shared/audits'
import { plans, supportsSchedule } from '@flowpilot/shared/plans'
import { crawl, reason } from './crawl.ts'
import { nextAuditAt } from './schedule.ts'

export async function processOne(execute = crawl) {
  const now = new Date()
  const leaseToken = randomUUID()
  const run = await AuditRun.findOneAndUpdate({
    scheduledFor: { $lte: now },
    $or: [{ status: 'queued' }, { status: 'running', leaseUntil: { $lte: now } }],
  }, { $set: { status: 'running', leaseToken, leaseUntil: new Date(now.getTime() + 180_000), startedAt: now } },
  { sort: { scheduledFor: 1 }, returnDocument: 'after' })
  if (!run) return false

  const guard = { _id: run.id, leaseToken, status: 'running' } as const
  const release = { leaseUntil: 1, leaseToken: 1 }
  const site = await Website.findOne({ _id: run.websiteId, ownerId: run.ownerId })
  const user = await User.findOne({ _id: run.ownerId, disabledAt: null })
  const plan = plans.find(item => item.name === user?.plan)

  if (!site || !plan || site.paused || !supportsSchedule(plan, site.intervalMinutes)) {
    await AuditRun.updateOne(guard, {
      $set: { status: 'failed', finishedAt: new Date(), error: 'The website or account is no longer active on this schedule.' },
      $unset: release,
    })
    // No request was made. Leave a fresh due slot for a later resume.
    await Website.updateOne({ _id: run.websiteId, nextRunAt: run.scheduledFor },
      { $set: { nextRunAt: new Date(now.getTime() + 1) } })
    return true
  }

  // Reserve the interval before sending requests. Recovery retains the original run ID.
  const nextRunAt = nextAuditAt(plan, site.intervalMinutes, now, now)
  await Website.updateOne({ _id: site.id, nextRunAt: run.scheduledFor }, { $set: { nextRunAt } })
  const url = publicAddress(site.url)
  let outcome
  try {
    const data = report.parse(await execute(site.url))
    outcome = { status: 'completed', report: data, score: data.score }
  } catch (error) {
    outcome = { status: 'failed', error: reason(error) }
  }
  await AuditRun.updateOne(guard, {
    $set: { url, ...outcome, finishedAt: new Date() },
    $unset: release,
  })
  return true
}
