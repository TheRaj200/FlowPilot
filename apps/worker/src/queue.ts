import { randomUUID } from 'node:crypto'
import { User } from '@flowpilot/database/accounts'
import { AuditRun, queueAudit, type DueSite } from '@flowpilot/database/audits'
import { Website } from '@flowpilot/database/websites'
import { expireDue } from '@flowpilot/database/membership'
import { plans, schedules, supportsSchedule } from '@flowpilot/shared/plans'

export const ownerPlan = [
  { $lookup: { from: User.collection.name, localField: 'ownerId', foreignField: '_id', as: 'account' } },
  { $set: { plan: { $cond: [
    { $arrayElemAt: ['$account.disabledAt', 0] }, null, { $arrayElemAt: ['$account.plan', 0] },
  ] } } },
  { $set: {
    priority: { $ifNull: [{ $arrayElemAt: ['$account.membership.offer.priority', 0] },
      { $in: ['$plan', plans.filter(plan => plan.priority).map(plan => plan.name)] }] },
    minimum: { $arrayElemAt: ['$account.membership.offer.minInterval', 0] },
  } },
  { $unset: 'account' },
]
const allowed = plans.map(plan => ({
  plan: plan.name,
  intervalMinutes: { $in: schedules.map(s => s.minutes).filter(minutes => supportsSchedule(plan, minutes)) },
}))

export async function enqueueDue(now = new Date()) {
  await expireDue()
  const due = await Website.aggregate<DueSite>([
    { $match: { paused: false, nextRunAt: { $lte: now } } },
    ...ownerPlan,
    { $match: { plan: { $ne: null }, $or: [
      { minimum: null, $or: allowed },
      { minimum: { $ne: null }, $expr: { $gte: ['$intervalMinutes', '$minimum'] } },
    ] } },
    { $sort: { priority: -1, nextRunAt: 1, _id: 1 } },
    // Scan in dispatch order so the active-run lookup can stop at the first full batch.
    { $lookup: {
      from: AuditRun.collection.name, localField: '_id', foreignField: 'websiteId',
      pipeline: [{ $match: { status: { $in: ['queued', 'running'] } } }, { $project: { _id: 1 } }],
      as: 'active',
    } },
    { $match: { 'active.0': { $exists: false } } },
    { $limit: 100 },
    { $project: { ownerId: 1, nextRunAt: 1, url: 1 } },
  ])
  // Leave the site due until a worker reserves its interval. A crash cannot lose a slot.
  for (const site of due) await queueAudit(site)
}

export async function claimReady(now: Date) {
  const ready = {
    scheduledFor: { $lte: now },
    $or: [
      { status: 'queued' as const, retryAt: null },
      { status: 'queued' as const, retryAt: { $lte: now } },
      { status: 'running' as const, leaseUntil: { $lte: now } },
    ],
  }
  // Resolve the current plan at dispatch, including for jobs queued before a plan change.
  const [candidate] = await AuditRun.aggregate([{ $match: ready }, ...ownerPlan,
    { $sort: { priority: -1, scheduledFor: 1, _id: 1 } }, { $limit: 1 }, { $project: { _id: 1 } }])
  if (!candidate) return null
  const leaseToken = randomUUID()
  const run = await AuditRun.findOneAndUpdate({ _id: candidate._id, ...ready }, {
    $set: { status: 'running', leaseToken, leaseUntil: new Date(now.getTime() + 180_000), startedAt: now },
    $unset: { retryAt: 1, error: 1 }, $inc: { attempts: 1 },
  }, { returnDocument: 'after' })
  return run ? { run, leaseToken } : null
}
