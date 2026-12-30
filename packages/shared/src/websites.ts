import { z } from 'zod'

const intervalMinutes = z.union([z.literal(15), z.literal(60), z.literal(1440)])
const version = z.number().int().nonnegative()
export const createWebsite = z.strictObject({
  url: z.string().trim().min(1).max(2048),
  intervalMinutes,
})
export const changeWebsite = z.union([
  createWebsite.extend({ version }),
  z.strictObject({ paused: z.boolean(), version }),
])
export const website = createWebsite.extend({
  id: z.string(),
  paused: z.boolean(),
  pausedByPlan: z.boolean(),
  verifiedAt: z.iso.datetime(),
  nextRunAt: z.iso.datetime(),
  limited: z.boolean().optional(),
  lastRunAt: z.iso.datetime().optional(),
  score: z.number().int().min(0).max(100).nullable().optional(),
  active: z.enum(['queued', 'running']).nullable(),
  retryAt: z.iso.datetime().nullable(),
  version,
})
export type WebsiteInfo = z.infer<typeof website>
export type WebsiteInput = z.infer<typeof createWebsite>
export type WebsiteChange = z.infer<typeof changeWebsite>
