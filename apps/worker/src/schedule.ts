import { supportsSchedule, type Plan } from '@flowpilot/shared/plans'

// Coalesce missed slots after downtime. Keep the original cadence to avoid drift.
export function nextAuditAt(plan: Plan, minutes: number, due: Date, now: Date): Date {
  if (!supportsSchedule(plan, minutes)) throw new RangeError('Schedule outside plan limits')
  const interval = minutes * 60_000
  const elapsed = now.getTime() - due.getTime()
  if (!Number.isFinite(elapsed)) throw new RangeError('Invalid schedule date')
  const slots = Math.max(0, Math.floor(elapsed / interval) + 1)
  return new Date(due.getTime() + slots * interval)
}
