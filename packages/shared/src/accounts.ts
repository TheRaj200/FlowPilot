import { z } from 'zod'
import { planSchema } from './plans.ts'

export const email = z.string().trim().max(254).toLowerCase().pipe(z.email())
export const password = z.string().min(10).max(128)
export const credentials = z.strictObject({ email, password })
export const forgotInput = z.strictObject({ email })
export const resetInput = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password })
export const account = z.object({
  id: z.string(),
  email: z.string(),
  role: z.enum(['user', 'admin']),
  plan: z.string(),
  entitlements: planSchema.optional(),
  planEndsAt: z.iso.datetime().optional(),
})
export type Account = z.infer<typeof account>
