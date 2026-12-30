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

const mailEnv = z.object({
  BREVO_API_KEY: z.string().trim().min(1),
  BREVO_SENDER_EMAIL: z.email(),
  BREVO_SENDER_NAME: z.string().trim().min(1).default('FlowPilot'),
})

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
  sendReset?: SendReset
  sendPurchase?: SendPurchase
} {
  const parsed = mailEnv.safeParse(env)
  if (!parsed.success) return {}
  const apiKey = resolveApiKey(parsed.data.BREVO_API_KEY)
  const sender = { email: parsed.data.BREVO_SENDER_EMAIL, name: parsed.data.BREVO_SENDER_NAME }

  async function send(toEmail: string, toName: string | undefined, subject: string, htmlContent: string, textContent: string) {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify({
        sender,
        to: [{ email: toEmail, ...(toName ? { name: toName } : {}) }],
        subject,
        htmlContent,
        textContent,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`Brevo error ${response.status}${detail ? ': ' + detail : ''}`)
    }
  }

  return {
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
