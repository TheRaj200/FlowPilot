import { describe, expect, it } from 'vitest'
import { defaults, type BillingView } from '@flowpilot/shared/billing'
import { afterBilling, replacesOrder, reportPath } from './journey.ts'

const free: BillingView = { provider: 'demo', plan: 'Free', membership: null, pending: null, catalog: defaults }
const offer = defaults[1]
const membership = { orderId: 'order_one', offer, endsAt: '2030-01-01T00:00:00Z' }
const pro = { ...free, plan: 'Pro', membership }
const site = '1'.repeat(24)
const run = '2'.repeat(24)
const report = '/websites/' + site + '?panel=ai&run=' + run

describe('checkout journey', () => {
  it('waits for confirmation and avoids redirecting ordinary billing visits', () => {
    expect(afterBilling(undefined, pro, null)).toBeNull()
    expect(afterBilling(pro, pro, null)).toBeNull()
    for (const status of ['created', 'failed', 'authorized'] as const) {
      const pending = { offer, status, orderId: 'order_two' }
      expect(afterBilling(free, { ...free, pending }, report)).toBeNull()
      expect(afterBilling(pro, { ...pro, pending }, null)).toBeNull()
    }
  })

  it('returns to the same saved report only when AI is available', () => {
    expect(reportPath(new URLSearchParams({ site, run }))).toBe(report)
    expect(reportPath(new URLSearchParams({ site, run: '../other' }))).toBeNull()
    expect(reportPath(new URLSearchParams({ site: 'https://example.org', run }))).toBeNull()
    expect(afterBilling(free, pro, report)).toBe(report)
    expect(afterBilling(free, { ...pro, membership: { ...membership, offer: { ...offer, ai: false } } }, report)).toBe('/dashboard')
  })

  it('recognizes a renewal even when the name stays the same', () => {
    const renewed = { ...pro, membership: { ...membership, orderId: 'order_two' } }
    expect(afterBilling(pro, renewed, null)).toBe('/dashboard')
    expect(afterBilling(pro, free, report)).toBe('/dashboard')
  })

  it('resumes the original quote and asks before replacing a different price or plan', () => {
    const pending = { offer, orderId: 'order_one', status: 'failed' } as const
    expect(replacesOrder(pending, { type: 'checkout', offer })).toBe(false)
    expect(replacesOrder(pending, { type: 'checkout', offer: { ...offer, version: 2 } })).toBe(true)
    expect(replacesOrder(pending, { type: 'checkout', offer: defaults[2] })).toBe(true)
    expect(replacesOrder(pending, { type: 'refresh' })).toBe(false)
  })
})
