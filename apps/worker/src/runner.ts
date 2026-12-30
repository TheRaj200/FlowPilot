import { User } from '@flowpilot/database/accounts'
import { AuditRun, publicAddress } from '@flowpilot/database/audits'
import { Website } from '@flowpilot/database/websites'
import { report } from '@flowpilot/shared/audits'
import { accessPlan, supportsSchedule } from '@flowpilot/shared/plans'
import { freshAccount } from '@flowpilot/database/membership'
import { crawl, reason } from './crawl.ts'
import { claimReady } from './queue.ts'
import { retryTime } from './retry.ts'
import { nextAuditAt } from './schedule.ts'

const release = { leaseUntil: 1, leaseToken: 1 }

export async function processOne(execute = crawl) {
  const claim = await claimReady(new Date())
  if (!claim) return false
  const { run, leaseToken } = claim
  const guard = { _id: run.id, leaseToken, status: 'running' } as const
  let site
  let plan
  try {
    const [foundSite, user] = await Promise.all([
      Website.findOne({ _id: run.websiteId, ownerId: run.ownerId }),
      User.findOne({ _id: run.ownerId, disabledAt: null }).select('plan membership billing limitsPending'),
    ])
    site = foundSite
    plan = user && accessPlan(await freshAccount(user))
  } catch (error) {
    await AuditRun.updateOne(guard, { $set: { status: 'queued' }, $unset: release }).catch(() => {})
    throw error
  }

  async function skip(error: string) {
    // Leave a distinct slot when a user resumes a site that was paused before dispatch.
    await Website.updateOne({ _id: run.websiteId, nextRunAt: run.scheduledFor },
      { $set: { nextRunAt: new Date(Date.now() + 1) } })
    await AuditRun.updateOne(guard, {
      $set: { status: 'failed', finishedAt: new Date(), error }, $unset: release,
    })
    return true
  }

  if (!site || !plan || site.paused || !supportsSchedule(plan, site.intervalMinutes)) {
    return skip('The website or account is no longer active on this schedule.')
  }
  const url = publicAddress(site.url)
  if (site.lastRunId?.equals(run._id) && run.url !== url) {
    return skip('The website address changed before the audit could resume.')
  }

  // Compare the original due slot for new work. Only the same run can recover its reservation.
  const now = new Date()
  const nextRunAt = nextAuditAt(plan, site.intervalMinutes, now)
  const reserved = await Website.updateOne({
    _id: site._id, ownerId: run.ownerId, paused: false, url: site.url, intervalMinutes: site.intervalMinutes,
    $or: [{ nextRunAt: run.scheduledFor }, { lastRunId: run._id }],
  }, { $set: { lastRunId: run._id, lastStartedAt: now, nextRunAt } })
  if (!reserved.matchedCount) return skip('The schedule changed before this audit started.')

  let outcome
  try {
    const data = report.parse(await execute(site.url))
    // The job marker and the report share one guarded write. AI never receives crawler buffers.
    outcome = { status: 'completed', report: data, score: data.score,
      ...(plan.ai && { ai: { status: data.issues.length ? 'queued' : 'ready', attempts: 0, items: [] } }) }
  } catch (error) {
    const at = new Date()
    const retryAt = retryTime(error, run.attempts, at)
    const message = reason(error)
    if (retryAt) {
      await AuditRun.updateOne(guard, {
        $set: { url, status: 'queued', retryAt, error: message },
        $push: { retries: { at, reason: message, retryAt } }, $unset: release,
      })
      return true
    }
    outcome = { status: 'failed', error: message }
  }
  await AuditRun.updateOne(guard, {
    $set: { url, ...outcome, finishedAt: new Date() }, $unset: release,
  })
  return true
}
