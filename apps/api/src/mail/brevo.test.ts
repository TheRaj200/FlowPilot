import nodemailer from 'nodemailer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { brevoMailer, hasBrevoCredentials } from './brevo.ts'

const smtpEnv = {
  BREVO_SMTP_LOGIN: 'app@smtp-brevo.com', BREVO_SMTP_KEY: 'test-smtp-key',
  BREVO_SENDER_EMAIL: 'sender@example.org', BREVO_API_KEY: 'test-api-key',
}

function stubSMTP() {
  const transport = { verify: vi.fn().mockResolvedValue(true), sendMail: vi.fn().mockResolvedValue({}) }
  vi.spyOn(nodemailer, 'createTransport').mockReturnValue(transport as unknown as ReturnType<typeof nodemailer.createTransport>)
  return transport
}

describe('brevoMailer', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('stays disabled when Brevo API key or sender email is missing', () => {
    expect(brevoMailer({}, 'https://flowpilot.example')).toEqual({})
    expect(brevoMailer({ BREVO_API_KEY: 'xkeysib-123' }, 'https://flowpilot.example')).toEqual({})
    const partial = { ...smtpEnv, BREVO_SMTP_KEY: '' }
    expect(hasBrevoCredentials(partial)).toBe(true)
    expect(brevoMailer(partial, 'https://flowpilot.example')).toEqual({})
    expect(hasBrevoCredentials({ BREVO_SENDER_NAME: 'FlowPilot', BREVO_API_KEY: '' })).toBe(false)
  })

  it('checks SMTP over TLS without sending and sends the reset link only through the selected transport', async () => {
    const smtp = stubSMTP()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const mailer = brevoMailer(smtpEnv, 'https://flowpilot.example')
    expect(mailer.channel).toBe('SMTP')
    expect(nodemailer.createTransport).toHaveBeenCalledWith(expect.objectContaining({
      host: 'smtp-relay.brevo.com', secure: true, port: 465,
      auth: { user: smtpEnv.BREVO_SMTP_LOGIN, pass: smtpEnv.BREVO_SMTP_KEY },
    }))
    await mailer.verifyMail?.()
    expect(smtp.verify).toHaveBeenCalledOnce()
    expect(smtp.sendMail).not.toHaveBeenCalled()
    await mailer.sendReset?.('owner@example.org', 'token')
    expect(smtp.sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: { address: 'owner@example.org', name: '' },
      from: { address: smtpEnv.BREVO_SENDER_EMAIL, name: 'FlowPilot' },
      subject: 'Reset your FlowPilot password',
      html: expect.stringContaining('https://flowpilot.example/reset-password#token'),
      text: expect.stringContaining('https://flowpilot.example/reset-password#token'),
    }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('distinguishes an SMTP IP block from invalid credentials without exposing server details or retrying via API', async () => {
    const smtp = stubSMTP()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const mailer = brevoMailer(smtpEnv, 'https://flowpilot.example')
    smtp.verify.mockRejectedValueOnce({ responseCode: 525, response: 'Unauthorized IP address 192.0.2.1' })
    await expect(mailer.verifyMail?.()).rejects.toMatchObject({
      code: 'MAIL_IP_BLOCKED', message: expect.not.stringContaining('192.0.2.1'),
    })
    smtp.sendMail.mockRejectedValueOnce({ responseCode: 535, response: 'private detail' })
    await expect(mailer.sendReset?.('owner@example.org', 'test')).rejects.toMatchObject({
      code: 'MAIL_CREDENTIALS_INVALID', message: expect.not.stringContaining('private detail'),
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses a sandbox-only API check and sanitizes both kinds of HTTP 401', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('unrecognised IP address 192.0.2.1', { status: 401 }))
      .mockResolvedValueOnce(new Response('Key not found (private detail)', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)
    const mailer = brevoMailer({ BREVO_API_KEY: 'test', BREVO_SENDER_EMAIL: 'sender@example.org' }, 'https://flowpilot.example')
    await expect(mailer.verifyMail?.()).rejects.toMatchObject({
      code: 'MAIL_IP_BLOCKED', message: expect.not.stringContaining('192.0.2.1'),
    })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).headers).toEqual({ 'X-Sib-Sandbox': 'drop' })
    await expect(mailer.verifyMail?.()).rejects.toMatchObject({
      code: 'MAIL_CREDENTIALS_INVALID', message: expect.not.stringContaining('private detail'),
    })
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
    expect(body1.headers).toBeUndefined()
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
