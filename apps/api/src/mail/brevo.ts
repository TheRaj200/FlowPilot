import nodemailer from 'nodemailer'
import { z } from 'zod'
import type { SendReset } from '../auth/accounts.ts'

export type PurchaseNotice = {
  email: string
  name?: string | null
  plan: string
  amount: number
  orderId: string
  paymentId: string
  endsAt: Date
}
export type SendPurchase = (notice: PurchaseNotice) => Promise<void>

export class MailError extends Error {
  readonly code: 'MAIL_IP_BLOCKED' | 'MAIL_CREDENTIALS_INVALID' | 'MAIL_UNAVAILABLE'

  constructor(code: MailError['code'], message: string) {
    super(message)
    this.code = code
  }
}

// Provider responses may include addresses, credentials or message contents.
// Only pass fixed diagnostics to callers and logs.
function providerError(channel: 'API' | 'SMTP', status?: number, detail = '') {
  if (status === 525 || /unrecogni[sz]ed ip|unauthori[sz]ed ip/i.test(detail)) {
    return new MailError('MAIL_IP_BLOCKED', `Brevo ${channel} blocked the server IP. Check Security > Authorized IPs.`)
  }
  if (status === 401 || status === 535) {
    const fields = channel === 'API' ? 'BREVO_API_KEY' : 'BREVO_SMTP_LOGIN and BREVO_SMTP_KEY'
    return new MailError('MAIL_CREDENTIALS_INVALID', `Brevo ${channel} rejected authentication. Check ${fields}.`)
  }
  return new MailError('MAIL_UNAVAILABLE', `Brevo ${channel} failed (${status ?? 'connection error'}). Check sender, permissions and quota.`)
}

export function hasBrevoCredentials(env: NodeJS.ProcessEnv) {
  return Boolean(env.BREVO_SMTP_LOGIN?.trim() || env.BREVO_SMTP_KEY?.trim() ||
    env.BREVO_API_KEY?.trim() || env.BREVO_SENDER_EMAIL?.trim())
}

function resolveApiKey(raw: string) {
  if (!raw.startsWith('eyJ')) return raw
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as { api_key?: unknown }
    return typeof parsed.api_key === 'string' && parsed.api_key.trim() ? parsed.api_key.trim() : raw
  } catch {
    return raw
  }
}

const esc = (value: string) => value.replace(/[&<>"']/g, ch => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!
))

const formatAmount = (paise: number) => '₹' + (paise / 100).toLocaleString('en-IN', {
  minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2,
})

const formatDate = (date: Date) => date.toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
})

function layout(title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f8f7f1;font-family:Segoe UI,Arial,sans-serif;color:#182d27;">
  <div style="max-width:540px;margin:0 auto;background:#fffef9;border:1px solid #dfe4db;border-radius:14px;padding:28px;">
    <p style="margin:0 0 18px;font-size:18px;font-weight:700;color:#11634f;">FlowPilot</p>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#182d27;">${esc(title)}</h1>
    ${body}
    <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #dfe4db;font-size:12px;color:#536760;">Sent automatically by FlowPilot</p>
  </div></body></html>`
}

export function brevoMailer(env: NodeJS.ProcessEnv, origin: string): {
  channel?: 'SMTP' | 'API'
  verifyMail?: () => Promise<void>
  sendReset?: SendReset
  sendPurchase?: SendPurchase
} {
  const email = z.email().safeParse(env.BREVO_SENDER_EMAIL?.trim())
  const user = env.BREVO_SMTP_LOGIN?.trim()
  const pass = env.BREVO_SMTP_KEY?.trim()
  const apiKey = resolveApiKey(env.BREVO_API_KEY?.trim() ?? '')
  const useSmtp = Boolean(user || pass)
  if (!email.success || (useSmtp ? !user || !pass : !apiKey)) return {}
  const sender = { email: email.data, name: env.BREVO_SENDER_NAME?.trim() || 'FlowPilot' }
  const smtp = useSmtp ? nodemailer.createTransport({
    host: 'smtp-relay.brevo.com', port: 465, secure: true, auth: { user, pass },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    disableFileAccess: true, disableUrlAccess: true,
  }) : null

  function smtpError(error: unknown) {
    const { responseCode, response } = error as { responseCode?: number; response?: string }
    return providerError('SMTP', responseCode, response)
  }

  async function post(payload: object) {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', redirect: 'error',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify({ sender, ...payload }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => { throw providerError('API') })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw providerError('API', response.status, detail)
    }
  }

  async function verifyMail() {
    if (smtp) {
      await smtp.verify().catch(error => { throw smtpError(error) })
      return
    }
    await post({
      to: [{ email: sender.email }], subject: 'FlowPilot configuration check',
      textContent: 'Sandbox check', headers: { 'X-Sib-Sandbox': 'drop' },
    })
  }

  async function send(toEmail: string, toName: string | undefined, subject: string, htmlContent: string, textContent: string) {
    if (smtp) {
      await smtp.sendMail({
        from: { address: sender.email, name: sender.name },
        to: { address: toEmail, name: toName ?? '' },
        subject, html: htmlContent, text: textContent,
      }).catch(error => { throw smtpError(error) })
      return
    }
    await post({
      to: [{ email: toEmail, ...(toName ? { name: toName } : {}) }],
      subject, htmlContent, textContent,
    })
  }

  return {
    channel: smtp ? 'SMTP' : 'API',
    verifyMail,
    sendReset: async (email, token) => {
      const link = new URL('/reset-password#' + token, origin).href
      const html = layout('Reset your password', `
        <p style="margin:0 0 18px;font-size:15px;line-height:1.5;color:#3d534b;">
          Use the button below to set a new password for <strong>${esc(email)}</strong>. This link expires in 15 minutes.
        </p>
        <p style="margin:0 0 18px;">
          <a href="${esc(link)}" style="display:inline-block;padding:12px 20px;background:#11634f;color:#fffef9;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px;">Reset password</a>
        </p>
        <p style="margin:0;font-size:13px;line-height:1.5;color:#536760;word-break:break-all;">
          If the button does not work, open this link:<br/>${esc(link)}
        </p>`)
      const text = `Reset your FlowPilot password (expires in 15 minutes):\n${link}`
      await send(email, undefined, 'Reset your FlowPilot password', html, text)
    },
    sendPurchase: async notice => {
      const amount = formatAmount(notice.amount)
      const endsAt = formatDate(notice.endsAt)
      const billingUrl = new URL('/billing', origin).href
      const html = layout(`${notice.plan} plan activated`, `
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#3d534b;">
          Hi ${esc(notice.name || notice.email)}, your <strong>${esc(notice.plan)}</strong> plan is now active.
        </p>
        <table style="width:100%;border-collapse:collapse;margin:0 0 18px;font-size:14px;">
          <tr><td style="padding:7px 0;color:#536760;">Plan</td><td style="padding:7px 0;text-align:right;font-weight:600;">${esc(notice.plan)}</td></tr>
          <tr><td style="padding:7px 0;color:#536760;">Amount paid</td><td style="padding:7px 0;text-align:right;font-weight:600;">${esc(amount)}</td></tr>
          <tr><td style="padding:7px 0;color:#536760;">Active until</td><td style="padding:7px 0;text-align:right;font-weight:600;">${esc(endsAt)}</td></tr>
          <tr><td style="padding:7px 0;color:#536760;">Order ID</td><td style="padding:7px 0;text-align:right;">${esc(notice.orderId)}</td></tr>
          <tr><td style="padding:7px 0;color:#536760;">Payment ID</td><td style="padding:7px 0;text-align:right;">${esc(notice.paymentId)}</td></tr>
        </table>
        <p style="margin:0;">
          <a href="${esc(billingUrl)}" style="display:inline-block;padding:12px 20px;background:#11634f;color:#fffef9;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px;">View billing</a>
        </p>`)
      const text = `Your FlowPilot ${notice.plan} plan is active (${amount}, until ${endsAt}). Order: ${notice.orderId}. View billing: ${billingUrl}`
      await send(notice.email, notice.name ?? undefined, `Your FlowPilot ${notice.plan} plan is active`, html, text)
    },
  }
}
