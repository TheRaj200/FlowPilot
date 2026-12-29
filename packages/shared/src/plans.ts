import { z } from 'zod'

export const schedules = [
  { minutes: 1440, label: 'Daily' },
  { minutes: 60, label: 'Hourly' },
  { minutes: 15, label: 'Every 15 min' },
] as const

export type Interval = typeof schedules[number]['minutes']

export const planSchema = z.object({
  name: z.string().trim().min(1).max(30),
  siteLimit: z.number().int().positive().nullable(),
  minInterval: z.union([z.literal(1440), z.literal(60), z.literal(15)]),
  ai: z.boolean(),
  priority: z.boolean(),
})

export type Plan = z.infer<typeof planSchema>

// A null limit is unlimited. Infinity would be lost when serializing to JSON.
export const plans: readonly Plan[] = [
  { name: 'Free', siteLimit: 1, minInterval: 1440, ai: false, priority: false },
  { name: 'Pro', siteLimit: 10, minInterval: 60, ai: true, priority: false },
  { name: 'Business', siteLimit: null, minInterval: 15, ai: true, priority: true },
]

export type Requirements = { sites: number; minutes: number; ai: boolean }

export function accessPlan(owner: { plan: string; entitlements?: Plan; membership?: { offer: Plan } | null }) {
  return owner.entitlements ?? owner.membership?.offer ?? plans.find(item => item.name === owner.plan) ?? plans[0]
}

export function supportsSchedule(plan: Plan, minutes: number): minutes is Interval {
  return schedules.some(option => option.minutes === minutes) && minutes >= plan.minInterval
}

export function supports(plan: Plan, request: Requirements) {
  return Number.isSafeInteger(request.sites) && request.sites > 0 &&
    (plan.siteLimit === null || request.sites <= plan.siteLimit) &&
    supportsSchedule(plan, request.minutes) && (!request.ai || plan.ai)
}
