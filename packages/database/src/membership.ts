import { randomUUID } from 'node:crypto'
import { User } from './accounts.ts'
import { Website } from './websites.ts'
import { AuditRun } from './audits.ts'
import { plans, type Plan } from '@flowpilot/shared/plans'
import type { Offer } from '@flowpilot/shared/billing'

type Owner = InstanceType<typeof User>

export class BusyAccount extends Error {}

// Serialize plan transitions with quota-sensitive writes on standalone MongoDB.
// The lease expires if the process exits before releasing it.
export async function withAccountWrite<T>(id: string, action: (user: InstanceType<typeof User>) => Promise<T>) {
  const writeLease = randomUUID()
  const user = await User.findOneAndUpdate({
    _id: id, $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: new Date() } }],
  }, { $set: { writeLease, leaseUntil: new Date(Date.now() + 60_000) } },
  { returnDocument: 'after', timestamps: false })
  if (!user) throw new BusyAccount()
  try {
    await reconcileAccess(user)
    return await action(user)
  } finally {
    await User.updateOne({ _id: id, writeLease }, { $unset: { writeLease: 1, leaseUntil: 1 } }, { timestamps: false })
  }
}

async function enforceLimits(ownerId: string, plan: Plan) {
  if (!plan.ai) {
    await AuditRun.updateMany({ ownerId, 'ai.status': { $in: ['queued', 'running'] } }, { $unset: { ai: 1 } })
  }
  if (plan.siteLimit === null) return
  // Keep the earliest active sites. Never unsuspend a manual pause on a plan change.
  const keep = await Website.find({ ownerId, paused: false }).sort({ slot: 1 })
    .limit(plan.siteLimit).select('_id').lean()
  await Website.updateMany({ ownerId, paused: false, _id: { $nin: keep.map(row => row._id) } },
    { $set: { paused: true, pausedByPlan: true }, $inc: { version: 1 } })
  // A downgrade changes the earliest legal start, including for currently paused sites.
  await Website.updateMany({ ownerId, intervalMinutes: { $lt: plan.minInterval } }, [{
    $set: {
      intervalMinutes: plan.minInterval, version: { $add: ['$version', 1] },
      nextRunAt: { $ifNull: [{ $add: ['$lastStartedAt', plan.minInterval * 60_000] }, '$nextRunAt'] },
    },
  }], { updatePipeline: true })
}

// Persist a repair marker in the same write as the grant. A restart can finish the site updates.
export async function setMembership(user: Owner, grant: { orderId: string; offer: Offer; endsAt: Date } | null) {
  const saved = await User.findOneAndUpdate({ _id: user._id, writeLease: user.writeLease }, {
    $set: { plan: grant?.offer.name ?? 'Free', limitsPending: true, ...(grant && { membership: grant }) },
    $unset: { billing: 1, ...(!grant && { membership: 1 }) },
  }, { returnDocument: 'after', runValidators: true })
  if (!saved) throw new BusyAccount()
  user.plan = saved.plan
  user.membership = saved.membership
  user.billing = undefined
  await applyLimits(user)
}

async function applyLimits(user: Owner) {
  await enforceLimits(user.id, user.membership?.offer ?? plans[0])
  await User.updateOne({ _id: user._id, writeLease: user.writeLease }, { $unset: { limitsPending: 1 } })
  user.limitsPending = undefined
}

function overdue(user: Owner) {
  const end = user.membership?.endsAt ?? user.billing?.currentEnd
  return user.limitsPending || (end && user.plan !== 'Free' && end.getTime() <= Date.now())
}

async function reconcileAccess(user: Owner) {
  if (!overdue(user)) return
  const end = user.membership?.endsAt ?? user.billing?.currentEnd
  if (end && end.getTime() <= Date.now()) await setMembership(user, null)
  else await applyLimits(user)
}

export async function freshAccount(user: Owner) {
  if (!overdue(user)) return user
  return withAccountWrite(user.id, async current => current)
}

export async function expireDue() {
  const now = new Date()
  const due = await User.find({ $or: [
    { 'membership.endsAt': { $lte: now } }, { limitsPending: true },
    { 'billing.currentEnd': { $lte: now }, plan: { $ne: 'Free' } },
  ] }).select('_id').limit(100)
  for (const user of due) {
    try { await withAccountWrite(user.id, async () => undefined) }
    catch (error) { if (!(error instanceof BusyAccount)) throw error }
  }
}
