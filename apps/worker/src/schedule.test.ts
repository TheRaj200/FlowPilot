import { expect, it } from 'vitest'
import { plans } from '@flowpilot/shared/plans'
import { nextAuditAt } from './schedule.ts'

const [free, pro, business] = plans
const due = new Date('2026-12-29T10:00:00Z')

it('checks the current plan again when scheduling a run', () => {
  expect(() => nextAuditAt(free, 60, due, due)).toThrow(RangeError)
  expect(() => nextAuditAt(pro, 15, due, due)).toThrow(RangeError)
  expect(nextAuditAt(pro, 60, due, due)).toEqual(new Date('2026-12-29T11:00:00Z'))
})

it('skips missed slots without shifting future audits', () => {
  const now = new Date('2026-12-29T11:34:00Z')
  expect(nextAuditAt(business, 15, due, now)).toEqual(new Date('2026-12-29T11:45:00Z'))
})

it('does not push back a future slot', () => {
  expect(nextAuditAt(free, 1440, due, new Date(due.getTime() - 1))).toEqual(due)
})
