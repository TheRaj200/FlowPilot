import { User } from '@flowpilot/database/accounts'
import { Website } from '@flowpilot/database/websites'
import { AuditRun } from '@flowpilot/database/audits'
import { ended, state, type PaidPlan } from '@flowpilot/shared/billing'
import { plans } from '@flowpilot/shared/plans'
import { withAccountWrite } from '../account-write.ts'
import { BillingError, type Gateway, type Snapshot } from './gateway.ts'

type Owner = InstanceType<typeof User>

function view(user: Owner, gateway?: Gateway) {
  const row = user.billing
  return {
    provider: gateway && (!row || row.provider === gateway.provider) ? gateway.provider : 'unavailable',
    plan: user.plan,
    subscription: row ? {
      subscriptionId: row.subscriptionId, status: row.status, plan: row.plan, currentEnd: row.currentEnd,
    } : null,
  }
}

export async function billingInfo(owner: string, gateway?: Gateway) {
  return view(await User.findById(owner).orFail(), gateway)
}

async function enforceLimits(ownerId: string, name: Owner['plan']) {
  const plan = plans.find(item => item.name === name)!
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

async function apply(user: Owner, gateway: Gateway, snapshot: Snapshot) {
  const plan = snapshot.status === 'active' ? snapshot.plan : 'Free'
  const saved = await User.findOneAndUpdate({ _id: user.id, writeLease: user.writeLease }, {
    $set: { plan, billing: { ...snapshot, provider: gateway.provider } },
  }, { returnDocument: 'after', runValidators: true })
  if (!saved) throw new BillingError('BILLING_CHANGED')
  // Repeatable even if a process stopped between writing the user and updating the sites.
  await enforceLimits(user.id, plan)
  return view(saved, gateway)
}

export function begin(owner: string, gateway: Gateway, plan: PaidPlan) {
  return withAccountWrite(owner, async user => {
    if (user.disabledAt) throw new BillingError('FORBIDDEN', 403)
    const existing = user.billing
    if (existing && existing.provider !== gateway.provider) throw new BillingError('PROVIDER_CHANGED')
    let id: string
    if (existing && !ended(state.parse(existing.status))) {
      if (existing.plan !== plan || !['created', 'failed'].includes(existing.status)) {
        throw new BillingError('BILLING_CHANGED')
      }
      id = existing.subscriptionId
    } else {
      const snapshot = await gateway.create(plan)
      id = snapshot.subscriptionId
      await apply(user, gateway, snapshot)
    }
    return { subscriptionId: id, plan, keyId: gateway.keyId }
  })
}

type Action =
  | { type: 'demo'; success: boolean }
  | { type: 'verify'; paymentId: string; signature: string }
  | { type: 'change'; plan: PaidPlan }
  | { type: 'cancel' }
  | { type: 'refresh' }
  | { type: 'webhook'; failed: boolean }

export function reconcile(owner: string, gateway: Gateway, expected: string, action: Action) {
  return withAccountWrite(owner, async user => {
    const current = user.billing
    if (user.disabledAt && action.type !== 'webhook') throw new BillingError('FORBIDDEN', 403)
    if (!current || current.subscriptionId !== expected || current.provider !== gateway.provider) {
      if (action.type === 'webhook') return view(user, gateway)
      throw new BillingError('BILLING_CHANGED')
    }
    const id = current.subscriptionId
    if (action.type === 'verify' && !gateway.verifyCheckout?.(id, action.paymentId, action.signature)) {
      throw new BillingError('BAD_SIGNATURE', 400)
    }
    if (action.type === 'demo') {
      if (gateway.provider !== 'demo' || !gateway.simulate) throw new BillingError('FORBIDDEN', 403)
      await gateway.simulate(id, action.success)
    }
    if (action.type === 'change') {
      if (current.status !== 'active' || current.plan === action.plan) throw new BillingError('BILLING_CHANGED')
      await gateway.change(id, action.plan)
    }
    if (action.type === 'cancel' && !ended(state.parse(current.status))) await gateway.cancel(id)

    // Always re-read the provider, including on late events and checkout callbacks.
    const latest = await gateway.read(id)
    if (latest.subscriptionId !== id) throw new BillingError('BILLING_CHANGED')
    if (latest.status === 'created' && (current.status === 'failed' || (action.type === 'webhook' && action.failed))) {
      latest.status = 'failed'
    }
    return apply(user, gateway, latest)
  })
}
