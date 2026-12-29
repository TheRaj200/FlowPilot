import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configuredGateway, razorpayClient } from '../apps/api/src/billing/gateway.ts'

const credentials = {
  RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: randomBytes(24).toString('hex'),
  RAZORPAY_WEBHOOK_SECRET: randomBytes(24).toString('hex'),
}
afterEach(() => { vi.unstubAllGlobals() })

describe('Razorpay Orders integration', () => {
  it.each([[401, 'GATEWAY_AUTH_FAILED'], [403, 'GATEWAY_ACCESS_DENIED']] as const)(
    'maps a %i without forwarding provider data', async (status, code) => {
      const fetch = vi.fn().mockResolvedValueOnce(Response.json({ error: 'private provider detail' }, { status }))
      vi.stubGlobal('fetch', fetch)
      await expect(razorpayClient(credentials)('orders?count=1')).rejects.toMatchObject({ message: code })
      expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', redirect: 'error' })
    })

  it('requires the expected currency and amount on the new order', async () => {
    const gateway = configuredGateway(credentials, false)!
    const remote = { id: 'order_test', amount: 49900, status: 'created', currency: 'INR' }
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...remote, currency: 'USD' }))
      .mockResolvedValueOnce(Response.json({ ...remote, amount: 499 }))
      .mockResolvedValueOnce(Response.json(remote))
    vi.stubGlobal('fetch', fetch)
    await expect(gateway.create(49900)).rejects.toThrow('PAYMENT_MISMATCH')
    await expect(gateway.create(49900)).rejects.toThrow('PAYMENT_MISMATCH')
    await expect(gateway.create(49900)).resolves.toBe('order_test')
    const receipts = fetch.mock.calls.map(call => JSON.parse(call[1].body).receipt)
    expect(new Set(receipts).size).toBe(3)
  })

  it('fails closed for incorrect order associations in the payment list', async () => {
    const gateway = configuredGateway(credentials, false)!
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ items: [
      { id: 'pay_fixture', order_id: 'order_other', amount: 49900, currency: 'INR', status: 'captured', captured: true },
    ] })))
    await expect(gateway.read('order_test', 49900)).rejects.toThrow('PAYMENT_MISMATCH')
  })
})
