import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { z } from 'zod'
import { monthlyINR, paidPlan, type PaidPlan } from '@flowpilot/shared/billing'
import { BillingError, planId, razorpayClient, testCredentials } from '../apps/api/src/billing/gateway.ts'

const planKeys = { Pro: 'RAZORPAY_PRO_PLAN_ID', Business: 'RAZORPAY_BUSINESS_PLAN_ID' }
const page = z.object({ items: z.array(z.object({ id: planId, item: z.object({ name: z.string() }) })) })

class SetupError extends Error {}

// Only match plans named for this app. Validate their prices before creating anything.
async function findPlans(client: ReturnType<typeof razorpayClient>) {
  const matches = new Map<PaidPlan, string>()
  for (let skip = 0; skip < 10000; skip += 100) {
    const { items } = page.parse(await client.request('plans?count=100&skip=' + skip))
    for (const row of items) {
      for (const plan of paidPlan.options) {
        if (row.item.name !== 'FlowPilot ' + plan) continue
        if (matches.has(plan)) throw new SetupError('Several ' + plan + ' plans exist. Set both plan IDs manually.')
        matches.set(plan, row.id)
      }
    }
    if (items.length < 100) return matches
  }
  throw new SetupError('Plan list too large. Set both plan IDs manually.')
}

export async function preparePlans(env: NodeJS.ProcessEnv, setup: boolean) {
  if (!testCredentials.safeParse(env).success) {
    throw new SetupError('Set RAZORPAY_KEY_ID (rzp_test_…) and RAZORPAY_KEY_SECRET in the root .env first.')
  }
  if (env.RAZORPAY_WEBHOOK_SECRET && (!env.RAZORPAY_WEBHOOK_SECRET.trim() ||
      env.RAZORPAY_WEBHOOK_SECRET.trim() === env.RAZORPAY_KEY_SECRET?.trim())) {
    throw new SetupError('Use a separate random RAZORPAY_WEBHOOK_SECRET.')
  }
  const client = razorpayClient(env)
  const updates: Record<string, string> = {}
  const missing = paidPlan.options.filter(plan => !env[planKeys[plan]])
  if (!setup && (missing.length || !env.RAZORPAY_WEBHOOK_SECRET)) {
    throw new SetupError('Set both plan IDs and RAZORPAY_WEBHOOK_SECRET, or run npm run billing:setup locally.')
  }
  const existing = missing.length ? await findPlans(client) : new Map<PaidPlan, string>()
  for (const plan of paidPlan.options) {
    const key = planKeys[plan]
    const id = env[key] || existing.get(plan)
    if (!id) continue
    if (!planId.safeParse(id).success) throw new SetupError('Invalid ' + key)
    await client.checkPlan(plan, id)
    if (!env[key]) updates[key] = id
  }
  if (setup) {
    for (const plan of missing) {
      const key = planKeys[plan]
      if (updates[key]) continue
      const created = await client.request('plans', 'POST', {
        period: 'monthly', interval: 1,
        item: { name: 'FlowPilot ' + plan, amount: monthlyINR[plan] * 100, currency: 'INR' },
      })
      updates[key] = planId.parse(created?.id)
      await client.checkPlan(plan, updates[key])
    }
    if (!env.RAZORPAY_WEBHOOK_SECRET) updates.RAZORPAY_WEBHOOK_SECRET = randomBytes(32).toString('hex')
  }
  return updates
}

export function addSettings(source: string, updates: Record<string, string>) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  let result = source
  for (const [key, value] of Object.entries(updates)) {
    const entry = new RegExp('^[ \\t]*(?:export[ \\t]+)?' + key + '[ \\t]*=.*$', 'gm')
    const line = key + '=' + value
    if ((result.match(entry) ?? []).length > 1) throw new SetupError('Duplicate ' + key + ' in .env.')
    if (result.match(entry)) result = result.replace(entry, line)
    else result += (result.endsWith('\n') ? '' : newline) + line + newline
  }
  const parsed = parseEnv(result)
  for (const [key, value] of Object.entries(updates)) {
    if (parsed[key] !== value) throw new SetupError('Check the .env formatting for ' + key)
  }
  return result
}

if (import.meta.main) {
  try {
    const setup = process.argv.includes('--setup')
    const source = setup ? readFileSync('.env', 'utf8') : ''
    const updates = await preparePlans(setup ? parseEnv(source) : process.env, setup)
    if (Object.keys(updates).length) {
      const result = addSettings(source, updates)
      if (readFileSync('.env', 'utf8') !== source) throw new SetupError('.env changed during setup. Run setup again.')
      writeFileSync('.env', result, 'utf8')
      console.log('Saved in .env:', Object.keys(updates).join(', '))
    }
    console.log('Razorpay Test Mode verified monthly plans in INR. Checkout and webhook delivery still need testing.')
  } catch (error) {
    if (error instanceof SetupError) console.error(error.message)
    else if (error instanceof BillingError && error.message === 'GATEWAY_AUTH_FAILED') {
      console.error('Razorpay returned 401. Check that the active Test Mode ID and secret in .env belong to the same pair.')
    } else if (error instanceof BillingError && error.message === 'GATEWAY_ACCESS_DENIED') {
      console.error('Razorpay returned 403. Check Test Mode permissions and Subscriptions access.')
    } else if (error instanceof BillingError) console.error('Razorpay check failed:', error.message)
    else console.error('Check .env, Test Mode permissions and the Razorpay plan response.')
    process.exitCode = 1
  }
}
