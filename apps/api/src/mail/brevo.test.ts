import { afterEach, describe, expect, it, vi } from 'vitest'
import { brevoMailer } from './brevo.ts'

describe('brevoMailer', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('stays disabled when Brevo API key or sender email is missing', () => {
    expect(brevoMailer({}, 'https://flowpilot.example')).toEqual({})
    expect(brevoMailer({ BREVO_API_KEY: 'xkeysib-123' }, 'https://flowpilot.example')).toEqual({})
  })

  it('posts reset and purchase emails to Brevo REST API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"messageId":"<1@brevo>"}', { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)

    const tokenJson = Buffer.from(JSON.stringify({ api_key: 'xkeysib-decoded-key' })).toString('base64')
    const mailer = brevoMailer({
      BREVO_API_KEY: tokenJson,
      BREVO_SENDER_EMAIL: 'noreply@flowpilot.example',
      BREVO_SENDER_NAME: 'FlowPilot',
    }, 'https://flowpilot.example')

    await mailer.sendReset?.('raj@example.com', 'tok_abc')
    await mailer.sendPurchase?.({
      email: 'raj@example.com',
      name: 'Raj',
      plan: 'Pro',
      amount: 49900,
      orderId: 'order_123',
      paymentId: 'pay_456',
      endsAt: new Date('2027-01-30T00:00:00Z'),
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url1, init1] = fetchMock.mock.calls[0]
    expect(url1).toBe('https://api.brevo.com/v3/smtp/email')
    expect((init1?.headers as Record<string, string>)['api-key']).toBe('xkeysib-decoded-key')
    const body1 = JSON.parse(String(init1?.body))
    expect(body1).toMatchObject({
      sender: { email: 'noreply@flowpilot.example', name: 'FlowPilot' },
      to: [{ email: 'raj@example.com' }],
      subject: 'Reset your FlowPilot password',
    })
    expect(body1.htmlContent).toContain('https://flowpilot.example/reset-password#tok_abc')

    const [, init2] = fetchMock.mock.calls[1]
    const body2 = JSON.parse(String(init2?.body))
    expect(body2).toMatchObject({
      to: [{ email: 'raj@example.com', name: 'Raj' }],
      subject: 'Your FlowPilot Pro plan is active',
    })
    expect(body2.htmlContent).toContain('₹499')
    expect(body2.htmlContent).toContain('order_123')
    expect(body2.htmlContent).toContain('30 Jan 2027')
  })
})
