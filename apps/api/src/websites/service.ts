import { Website } from '@flowpilot/database/websites'
import { AuditRun, publicAddress, queueAudit } from '@flowpilot/database/audits'
import { withAccountWrite } from '../account-write.ts'
import { verifyWebsite, websiteUrl } from '@flowpilot/network/website'
import { accessPlan, supportsSchedule } from '@flowpilot/shared/plans'
import type { Account } from '@flowpilot/shared/accounts'
import type { WebsiteInput, WebsiteChange } from '@flowpilot/shared/websites'

export class SiteConflict extends Error {
  status: number
  constructor(code: string, status = 409) {
    super(code)
    this.status = status
  }
}

function checkInterval(actor: Account, interval: number) {
  const plan = accessPlan(actor)
  if (!supportsSchedule(plan, interval)) throw new SiteConflict('INTERVAL_NOT_ALLOWED', 403)
  return plan
}

async function saveFor<T>(actor: Account, action: () => Promise<T>) {
  return withAccountWrite(actor.id, async user => {
    const current = accessPlan(user)
    const previous = accessPlan(actor)
    if (user.disabledAt || user.plan !== actor.plan || current.siteLimit !== previous.siteLimit ||
        current.minInterval !== previous.minInterval) throw new SiteConflict('ACCOUNT_CHANGED')
    return action()
  })
}

type Run = Pick<InstanceType<typeof AuditRun>, 'status' | 'retryAt'>
const activeFilter = { status: { $in: ['queued', 'running'] as const } }

function view(site: InstanceType<typeof Website>, run?: Run | null) {
  return {
    id: site.id, url: site.url, intervalMinutes: site.intervalMinutes, paused: site.paused,
    nextRunAt: site.nextRunAt.toISOString(), retryAt: run?.retryAt?.toISOString() ?? null,
    active: run?.status === 'running' || run?.status === 'queued' ? run.status : null,
    pausedByPlan: Boolean(site.pausedByPlan), verifiedAt: site.verifiedAt.toISOString(), version: site.get('version'),
  }
}

type RecentRun = Run & Pick<InstanceType<typeof AuditRun>, 'finishedAt' | 'url' | 'score'> & { limited?: boolean }
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export async function listSites(actor: Account, options?: { page: number; limit: number; q?: string }) {
  // Mongo doesn't cast aggregate filters. Use the schema to cast the authenticated owner.
  const { ownerId } = Website.castObject({ ownerId: actor.id })
  const match: Record<string, unknown> = { ownerId }
  const q = options?.q?.trim()
  if (q) match.url = { $regex: escapeRegex(q), $options: 'i' }

  const skip = options ? (options.page - 1) * options.limit : 0
  const [rows, counts] = await Promise.all([
    Website.aggregate<{ recent: RecentRun[] }>([
      { $match: match }, { $sort: { slot: 1 } },
      ...(options ? [{ $skip: skip }, { $limit: options.limit }] : []),
      // One open run at most per site, so two records include the last finished run even while checking.
      { $lookup: {
        from: AuditRun.collection.name, localField: '_id', foreignField: 'websiteId', as: 'recent',
        pipeline: [
          { $match: { ownerId } }, { $sort: { createdAt: -1, scheduledFor: -1 } }, { $limit: 2 },
          { $project: {
            status: 1, retryAt: 1, finishedAt: 1, url: 1, score: 1,
            limited: { $ifNull: ['$report.coverage.limited', { $eq: ['$report.version', 1] }] },
          } },
        ],
      } },
    ]),
    options ? Promise.all([
      q ? Website.countDocuments(match) : Promise.resolve(-1),
      Website.aggregate<{ allCount: number; activeCount: number; pausedByPlanCount: number }>([
        { $match: { ownerId } },
        {
          $group: {
            _id: null,
            allCount: { $sum: 1 },
            activeCount: { $sum: { $cond: [{ $eq: ['$paused', false] }, 1, 0] } },
            pausedByPlanCount: { $sum: { $cond: [{ $eq: ['$pausedByPlan', true] }, 1, 0] } },
          },
        },
      ]),
    ]) : null,
  ])

  const data = rows.map(({ recent, ...record }) => {
    const site = Website.hydrate(record)
    const last = recent.find(run => run.status === 'completed' || run.status === 'failed')
    const summary = last?.finishedAt && last.url === publicAddress(site.url)
      ? { lastRunAt: last.finishedAt.toISOString(), limited: last.limited, score: last.status === 'completed' ? last.score : null }
      : {}
    return { ...view(site, recent.find(run => run.status === 'queued' || run.status === 'running')), ...summary }
  })
  if (!options || !counts) return { data }
  const [matchedTotal, [summaryCounts]] = counts
  const allCount = summaryCounts?.allCount ?? 0
  const activeCount = summaryCounts?.activeCount ?? 0
  const pausedByPlanCount = summaryCounts?.pausedByPlanCount ?? 0
  const total = matchedTotal >= 0 ? matchedTotal : allCount
  return {
    data,
    meta: {
      page: options.page, limit: options.limit, total,
      totalPages: Math.max(1, Math.ceil(total / options.limit)),
      allCount, activeCount, pausedByPlanCount,
    },
  }
}

async function nextSlot(ownerId: string, limit: number | null) {
  const rows = await Website.find({ ownerId }).sort({ slot: 1 }).select('slot').lean()
  let slot = 1
  for (const row of rows) {
    if (row.slot === slot) slot++
    else if (row.slot > slot) break
  }
  if (limit !== null && slot > limit) throw new SiteConflict('SITE_LIMIT')
  return slot
}

function duplicateKey(error: unknown) {
  if (error instanceof Error && 'code' in error && error.code === 11000 && 'keyPattern' in error) {
    const fields = error.keyPattern as Record<string, number>
    if (fields.url) return 'url'
    if (fields.slot) return 'slot'
  }
  return null
}

export async function addSite(actor: Account, input: WebsiteInput) {
  const { siteLimit } = checkInterval(actor, input.intervalMinutes)
  const ownerId = actor.id
  const url = websiteUrl(input.url).href
  if (await Website.exists({ ownerId, url })) throw new SiteConflict('DUPLICATE_SITE')
  await nextSlot(ownerId, siteLimit)
  await verifyWebsite(url)
  return saveFor(actor, async () => {
    const slot = await nextSlot(ownerId, siteLimit)
    try {
      const site = await Website.create({ ownerId, slot, url, intervalMinutes: input.intervalMinutes })
      return view(site, await queueAudit(site))
    } catch (error) {
      const key = duplicateKey(error)
      if (key === 'url') throw new SiteConflict('DUPLICATE_SITE')
      if (key === 'slot') throw new SiteConflict('SITE_CHANGED')
      throw error
    }
  })
}

export async function updateSite(actor: Account, id: string, input: WebsiteChange) {
  const filter = { _id: id, ownerId: actor.id }
  const old = await Website.findOne(filter)
  if (!old) throw new SiteConflict('SITE_NOT_FOUND', 404)
  if (old.get('version') !== input.version) throw new SiteConflict('SITE_CHANGED')

  const editing = 'url' in input
  const intervalMinutes = editing ? input.intervalMinutes : old.intervalMinutes
  const paused = editing ? old.paused : input.paused
  const plan = editing || !paused ? checkInterval(actor, intervalMinutes) : null
  const url = editing ? websiteUrl(input.url).href : old.url
  const recheck = url !== old.url || (old.paused && !paused)
  if (recheck) await verifyWebsite(url)
  return saveFor(actor, async () => {
    if (old.paused && !paused && plan?.siteLimit) {
      const active = await Website.countDocuments({ ownerId: actor.id, paused: false })
      if (active >= plan.siteLimit) throw new SiteConflict('SITE_LIMIT')
    }
    try {
      const reschedule = intervalMinutes !== old.intervalMinutes && old.lastStartedAt
      const site = await Website.findOneAndUpdate({
        ...filter, version: input.version,
        ...(intervalMinutes !== old.intervalMinutes && { nextRunAt: old.nextRunAt }),
      }, {
        $set: { url, intervalMinutes, paused, pausedByPlan: paused && old.pausedByPlan,
          ...(reschedule && { nextRunAt: new Date(reschedule.getTime() + intervalMinutes * 60_000) }),
          verifiedAt: recheck ? new Date() : old.verifiedAt },
        $inc: { version: 1 },
      }, { returnDocument: 'after', runValidators: true })
      if (!site) throw new SiteConflict('SITE_CHANGED')
      const active = await AuditRun.findOne({ ownerId: actor.id, websiteId: id, ...activeFilter })
        .select('status retryAt').lean()
      return view(site, active)
    } catch (error) {
      if (duplicateKey(error) === 'url') throw new SiteConflict('DUPLICATE_SITE')
      throw error
    }
  })
}

export async function removeSite(actor: Account, id: string) {
  return saveFor(actor, async () => {
    const deleted = await Website.findOneAndDelete({ _id: id, ownerId: actor.id })
    if (!deleted) throw new SiteConflict('SITE_NOT_FOUND', 404)
    await AuditRun.deleteMany({ ownerId: actor.id, websiteId: id })
    return { id: deleted.id }
  })
}
