import { describe, expect, it } from 'vitest'
import { plans, supports } from './plans.ts'

describe('plan eligibility', () => {
  it.each([
    [1, 1440, false, 'Free'],
    [1, 1440, true, 'Pro'],
    [2, 1440, false, 'Pro'],
    [10, 60, true, 'Pro'],
    [11, 60, false, 'Business'],
    [1, 15, true, 'Business'],
    [40, 1440, false, 'Business'],
  ])('matches %i sites at %i min, AI %s to %s', (sites, minutes, ai, expected) => {
    expect(plans.find(plan => supports(plan, { sites, minutes, ai }))?.name).toBe(expected)
  })

  it.each([[0, 60], [-1, 60], [1.4, 60], [Infinity, 15], [1, 1], [1, 30]])(
    'rejects invalid input even for Business (%s, %s)', (sites, minutes) => {
      expect(plans.some(plan => supports(plan, { sites, minutes, ai: false }))).toBe(false)
    })
})
