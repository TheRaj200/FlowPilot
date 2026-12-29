import { randomUUID } from 'node:crypto'
import { AuditRun } from '@flowpilot/database/audits'
import { User } from '@flowpilot/database/accounts'
import { plans } from '@flowpilot/shared/plans'
import { report } from '@flowpilot/shared/audits'
import { ownerPlan } from '../queue.ts'
import { nextRetry } from '../retry.ts'
import { auditEvidence, SuggestionError, validatedItems, type Advisor } from './gemini.ts'

const paid = plans.filter(plan => plan.ai).map(plan => plan.name)
const release = { 'ai.leaseToken': 1, 'ai.leaseUntil': 1 }

async function claimSuggestionJob(now: Date) {
  const ready = {
    status: 'completed' as const,
    $or: [
      { 'ai.status': 'queued' as const, 'ai.retryAt': null },
      { 'ai.status': 'queued' as const, 'ai.retryAt': { $lte: now } },
      { 'ai.status': 'running' as const, 'ai.leaseUntil': { $lte: now } },
    ],
  }
  const [candidate] = await AuditRun.aggregate([
    { $match: ready }, { $project: { ownerId: 1, finishedAt: 1 } }, ...ownerPlan,
    { $sort: { priority: -1, finishedAt: 1, _id: 1 } }, { $limit: 1 },
  ])
  if (!candidate) return null
  const token = randomUUID()
  const run = await AuditRun.findOneAndUpdate({ _id: candidate._id, ...ready }, {
    $set: { 'ai.status': 'running', 'ai.leaseToken': token, 'ai.leaseUntil': new Date(now.getTime() + 90_000) },
    $inc: { 'ai.attempts': 1 }, $unset: { 'ai.retryAt': 1, 'ai.error': 1 },
  }, { returnDocument: 'after' })
  if (!run?.ai) return null
  return { run, attempts: run.ai.attempts, guard: { _id: run._id, 'ai.status': 'running' as const, 'ai.leaseToken': token } }
}

export async function processSuggestions(provider: Advisor) {
  const job = await claimSuggestionJob(new Date())
  if (!job) return false
  const { run, attempts, guard } = job

  async function stillEligible() {
    const owner = await User.exists({ _id: run.ownerId, disabledAt: null, $or: [
      { 'membership.offer.ai': true, 'membership.endsAt': { $gt: new Date() } },
      { membership: null, plan: { $in: paid }, $or: [{ 'billing.currentEnd': null }, { 'billing.currentEnd': { $gt: new Date() } }] },
    ] })
    if (owner) return true
    await AuditRun.updateOne(guard, { $unset: { ai: 1 } })
    return false
  }

  if (!await stillEligible()) return true
  let result
  try {
    const input = auditEvidence(report.parse(run.report))
    const items = input.findings.length ? validatedItems(input, await provider.suggest(input)) : []
    result = { 'ai.status': 'ready', 'ai.model': provider.model, 'ai.items': items, 'ai.finishedAt': new Date() }
  } catch (error) {
    const failure = error instanceof SuggestionError ? error : new SuggestionError('Could not analyze this saved report.')
    const now = new Date()
    const retryAt = failure.retryable ? nextRetry(attempts, now, failure.retryAfter) : null
    result = {
      'ai.status': retryAt ? 'queued' : 'failed', 'ai.error': failure.message,
      'ai.retryAt': retryAt, 'ai.finishedAt': retryAt ? null : now,
    }
  }
  // An owner can cancel or be disabled while the provider is responding.
  if (await stillEligible()) await AuditRun.updateOne(guard, { $set: result, $unset: release })
  return true
}
