import { randomBytes } from 'node:crypto'
import { parseEnv } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addSettings, preparePlans } from './razorpay.ts'

const credentials = { RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: randomBytes(24).toString('hex') }
const pro = { id: 'plan_pro', period: 'monthly', interval: 1, item: { name: 'FlowPilot Pro', amount: 49900, currency: 'INR' } }
const business = { ...pro, id: 'plan_business', item: { ...pro.item, name: 'FlowPilot Business', amount: 129900 } }
const configured = { ...credentials, RAZORPAY_WEBHOOK_SECRET: randomBytes(24).toString('hex'),
  RAZORPAY_PRO_PLAN_ID: pro.id, RAZORPAY_BUSINESS_PLAN_ID: business.id }

afterEach(() => { vi.unstubAllGlobals() })

describe('Razorpay Test Mode setup', () => {
  it('rejects missing keys, live mode and shared secrets before contacting the provider', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(preparePlans({}, true)).rejects.toThrow('RAZORPAY_KEY_ID')
    await expect(preparePlans({ ...configured, RAZORPAY_KEY_ID: 'rzp_live_fixture' }, true)).rejects.toThrow('RAZORPAY_KEY_ID')
    await expect(preparePlans({ ...configured, RAZORPAY_WEBHOOK_SECRET: credentials.RAZORPAY_KEY_SECRET }, true))
      .rejects.toThrow('separate')
    await expect(preparePlans(credentials, false)).rejects.toThrow('plan IDs')
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([[401, 'GATEWAY_AUTH_FAILED'], [403, 'GATEWAY_ACCESS_DENIED']] as const)(
    'stops setup after a %i without forwarding provider data', async (status, code) => {
      const fetch = vi.fn().mockResolvedValueOnce(Response.json({ error: 'private provider detail' }, { status }))
      vi.stubGlobal('fetch', fetch)
      await expect(preparePlans(credentials, true)).rejects.toMatchObject({ message: code })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch.mock.calls[0][1].method).toBe('GET')
    })

  it('reads existing plans, creates only the missing one and makes repeated checks read-only', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      expect(init.redirect).toBe('error')
      const path = new URL(url).pathname
      calls.push(init.method + ' ' + path)
      if (path === '/v1/plans' && init.method === 'GET') return Response.json({ items: [pro] })
      if (init.method === 'POST') {
        expect(JSON.parse(String(init.body))).toEqual({ period: 'monthly', interval: 1, item: business.item })
        return Response.json(business)
      }
      return Response.json(path.endsWith('/plan_pro') ? pro : business)
    })
    const updates = await preparePlans(credentials, true)
    expect(updates).toMatchObject({ RAZORPAY_PRO_PLAN_ID: pro.id, RAZORPAY_BUSINESS_PLAN_ID: business.id })
    expect(updates.RAZORPAY_WEBHOOK_SECRET).toMatch(/^[a-f0-9]{64}$/)
    expect(await preparePlans({ ...credentials, ...updates }, true)).toEqual({})
    expect(await preparePlans(configured, false)).toEqual({})
    expect(calls.filter(call => call.startsWith('POST'))).toEqual(['POST /v1/plans'])
    expect(calls.every(call => call.includes('/v1/plans'))).toBe(true)
  })

  it('stops on a mismatched price without creating other plans', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ items: [pro] }))
      .mockResolvedValueOnce(Response.json({ ...pro, item: { ...pro.item, amount: 499 } }))
    vi.stubGlobal('fetch', fetch)
    await expect(preparePlans(credentials, true)).rejects.toThrow('PLAN_MISMATCH')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('fills blanks and appends missing settings without changing unrelated lines', () => {
    const source = '# Local\r\nPORT=4000\r\nRAZORPAY_PRO_PLAN_ID=\r\n'
    const updated = addSettings(source, { RAZORPAY_PRO_PLAN_ID: pro.id, RAZORPAY_BUSINESS_PLAN_ID: business.id })
    expect(updated).toContain('# Local\r\nPORT=4000\r\n')
    expect(parseEnv(updated)).toEqual({ PORT: '4000', RAZORPAY_PRO_PLAN_ID: pro.id, RAZORPAY_BUSINESS_PLAN_ID: business.id })
    expect(() => addSettings(source + source, { RAZORPAY_PRO_PLAN_ID: pro.id })).toThrow('Duplicate')
  })
})
