import { AuditRun, publicAddress, queueAudit } from '@flowpilot/database/audits'
import { Website } from '@flowpilot/database/websites'
import { accessPlan, supportsSchedule } from '@flowpilot/shared/plans'
import type { Account } from '@flowpilot/shared/accounts'
import { withAccountWrite } from '../account-write.ts'
import { SiteConflict } from './service.ts'

const pageSize = 10
function validId(id: unknown): string {
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) throw new SiteConflict('SITE_NOT_FOUND', 404)
  return id
}

async function findSite(ownerId: string, id: unknown) {
  const site = await Website.findOne({ _id: validId(id), ownerId })
  if (!site) throw new SiteConflict('SITE_NOT_FOUND', 404)
  return site
}

type RunSummaryDoc = {
  _id: unknown
  url: string
  status: string
  createdAt: Date
  attempts: number
  retryAt?: Date | null
  retries: unknown[]
  finishedAt?: Date | null
  score?: number | null
  error?: string | null
}

function summary(run: RunSummaryDoc) {
  return {
    id: String(run._id), url: run.url, status: run.status, createdAt: run.createdAt,
    attempts: run.attempts, retryAt: run.retryAt ?? null, retries: run.retries,
    finishedAt: run.finishedAt ?? null, score: run.score ?? null, error: run.error ?? null,
  }
}

export async function history(ownerId: string, id: unknown, cursor: unknown) {
  const siteId = validId(id)
  const scope = { ownerId, websiteId: siteId }
  const sitePromise = Website.findOne({ _id: siteId, ownerId }).select('url paused nextRunAt').lean()
  let rows: RunSummaryDoc[]
  const siteQuery = sitePromise.then(site => {
    if (!site) throw new SiteConflict('SITE_NOT_FOUND', 404)
    return site
  })
  if (!cursor) {
    const [site, fetched] = await Promise.all([
      siteQuery,
      AuditRun.find(scope).select('-report -ai').sort({ createdAt: -1, scheduledFor: -1 }).limit(pageSize + 1).lean(),
    ])
    rows = fetched
    return {
      url: publicAddress(site.url), paused: site.paused, nextRunAt: site.nextRunAt,
      runs: rows.slice(0, pageSize).map(summary), hasMore: rows.length > pageSize,
    }
  }
  const [site, previous] = await Promise.all([
    siteQuery,
    AuditRun.findOne({ ...scope, _id: validId(cursor) }).select('createdAt scheduledFor').lean(),
  ])
  if (!previous) throw new SiteConflict('REPORT_NOT_FOUND', 404)
  rows = await AuditRun.find({
    ...scope,
    $or: [
      { createdAt: { $lt: previous.createdAt } },
      { createdAt: previous.createdAt, scheduledFor: { $lt: previous.scheduledFor } },
    ],
  }).select('-report -ai').sort({ createdAt: -1, scheduledFor: -1 }).limit(pageSize + 1).lean()
  return {
    url: publicAddress(site.url), paused: site.paused, nextRunAt: site.nextRunAt,
    runs: rows.slice(0, pageSize).map(summary), hasMore: rows.length > pageSize,
  }
}

function suggestionView(run: InstanceType<typeof AuditRun>) {
  if (run.status !== 'completed' || !run.report) return null
  const ai = run.ai
  return {
    status: ai?.status ?? (run.report.issues.length ? 'available' : 'ready'),
    attempts: ai?.attempts ?? 0, retryAt: ai?.retryAt ?? null, error: ai?.error ?? null,
    model: ai?.model ?? null, items: ai?.status === 'ready' ? ai.items : [],
  }
}

export async function detail(actor: Account, id: unknown, runId: unknown) {
  const eligible = accessPlan(actor).ai
  const query = AuditRun.findOne({ _id: validId(runId), ownerId: actor.id, websiteId: validId(id) })
  const run = await (eligible ? query : query.select('-ai'))
  if (!run) throw new SiteConflict('REPORT_NOT_FOUND', 404)
  return { ...summary(run), report: run.report ?? null, suggestions: eligible ? suggestionView(run) : null }
}

export function requestSuggestions(ownerId: string, id: unknown, runId: unknown) {
  return withAccountWrite(ownerId, async user => {
    if (user.disabledAt || !accessPlan(user).ai) throw new SiteConflict('AI_PLAN_REQUIRED', 403)
    const filter = { _id: validId(runId), ownerId, websiteId: validId(id) }
    const run = await AuditRun.findOne(filter)
    if (!run) throw new SiteConflict('REPORT_NOT_FOUND', 404)
    if (run.status !== 'completed' || !run.report) throw new SiteConflict('REPORT_NOT_READY')
    if ((!run.ai || run.ai.status === 'failed') && run.report.issues.length) {
      // Reuse the saved audit, including reports from before an upgrade. Ignore client content.
      await AuditRun.updateOne({ ...filter, status: 'completed',
        $or: [{ ai: null }, { 'ai.status': 'failed' }],
      }, { $set: { ai: { status: 'queued', attempts: 0, items: [] } } })
    }
    return { id: run.id }
  })
}

export function requestRun(ownerId: string, id: unknown) {
  return withAccountWrite(ownerId, async user => {
    const site = await findSite(ownerId, id)
    const plan = accessPlan(user)
    if (user.disabledAt || !plan || site.paused || !supportsSchedule(plan, site.intervalMinutes)) {
      throw new SiteConflict('AUDIT_DISABLED', 403)
    }
    const active = await AuditRun.findOne({ websiteId: site.id, ownerId, status: { $in: ['queued', 'running'] } })
    if (active) return summary(active)
    if (site.nextRunAt.getTime() > Date.now()) throw new SiteConflict('AUDIT_NOT_DUE')
    return summary(await queueAudit(site))
  })
}
