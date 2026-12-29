import { AuditRun, publicAddress, queueAudit } from '@flowpilot/database/audits'
import { Website } from '@flowpilot/database/websites'
import { plans, supportsSchedule } from '@flowpilot/shared/plans'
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

function summary(run: InstanceType<typeof AuditRun>) {
  return {
    id: run.id, url: run.url, status: run.status, createdAt: run.createdAt,
    attempts: run.attempts, retryAt: run.retryAt ?? null, retries: run.retries,
    finishedAt: run.finishedAt ?? null, score: run.score ?? null, error: run.error ?? null,
  }
}

export async function history(ownerId: string, id: unknown, cursor: unknown) {
  const site = await findSite(ownerId, id)
  const filter = { ownerId, websiteId: site.id, ...(cursor ? { _id: { $lt: validId(cursor) } } : {}) }
  const rows = await AuditRun.find(filter).select('-report -ai').sort({ _id: -1 }).limit(pageSize + 1)
  return {
    url: publicAddress(site.url), paused: site.paused, nextRunAt: site.nextRunAt,
    runs: rows.slice(0, pageSize).map(summary), hasMore: rows.length > pageSize,
  }
}

function canSuggest(plan: Account['plan']) {
  return plans.some(item => item.name === plan && item.ai)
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
  const eligible = canSuggest(actor.plan)
  const query = AuditRun.findOne({ _id: validId(runId), ownerId: actor.id, websiteId: validId(id) })
  const run = await (eligible ? query : query.select('-ai'))
  if (!run) throw new SiteConflict('REPORT_NOT_FOUND', 404)
  return { ...summary(run), report: run.report ?? null, suggestions: eligible ? suggestionView(run) : null }
}

export function requestSuggestions(ownerId: string, id: unknown, runId: unknown) {
  return withAccountWrite(ownerId, async user => {
    if (user.disabledAt || !canSuggest(user.plan)) throw new SiteConflict('AI_PLAN_REQUIRED', 403)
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
    const plan = plans.find(item => item.name === user.plan)
    if (user.disabledAt || !plan || site.paused || !supportsSchedule(plan, site.intervalMinutes)) {
      throw new SiteConflict('AUDIT_DISABLED', 403)
    }
    const active = await AuditRun.findOne({ websiteId: site.id, ownerId, status: { $in: ['queued', 'running'] } })
    if (active) return summary(active)
    if (site.nextRunAt.getTime() > Date.now()) throw new SiteConflict('AUDIT_NOT_DUE')
    return summary(await queueAudit(site))
  })
}
