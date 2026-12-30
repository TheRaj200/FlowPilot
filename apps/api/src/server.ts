import { z } from 'zod'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { createLocalApp } from './local.ts'
import { localMail } from './auth/local-mail.ts'
import { oauthConfig } from './auth/oauth.ts'
import { configuredGateway } from './billing/gateway.ts'
import { brevoMailer, hasBrevoCredentials } from './mail/brevo.ts'

const config = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//).optional(),
  AUTH_SECRET: z.string().min(32).optional(),
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).default('http://127.0.0.1:5173'),
}).safeParse(process.env)

if (!config.success) {
  console.error('Check environment settings:', config.error.issues.map(issue => issue.path.join('.')))
  process.exit(1)
}

const { PORT, MONGODB_URI, AUTH_SECRET, APP_ORIGIN } = config.data
const origin = new URL(APP_ORIGIN).origin
const isLocal = ['127.0.0.1', 'localhost'].includes(new URL(origin).hostname)
if (!isLocal && !origin.startsWith('https:')) throw new Error('APP_ORIGIN must use HTTPS')
const gateway = configuredGateway(process.env, isLocal)
const mailer = brevoMailer(process.env, origin)
const useLocalInbox = isLocal && process.env.NODE_ENV !== 'production' && !hasBrevoCredentials(process.env)
console.info('Password reset transport:', mailer.channel ?? (useLocalInbox ? 'local file' : 'unavailable'))
console.info('Billing provider:', gateway?.provider ?? 'unavailable')
const app = createLocalApp(AUTH_SECRET ? {
  secret: AUTH_SECRET, origin,
  sendReset: useLocalInbox ? localMail(origin) : mailer.sendReset,
  resetDelivery: useLocalInbox ? 'file' : 'email',
  verifyMail: mailer.verifyMail,
  sendPurchase: mailer.sendPurchase,
  oauth: oauthConfig(process.env),
} : undefined, gateway)
if (!AUTH_SECRET) console.warn('Set AUTH_SECRET to enable account routes.')

if (MONGODB_URI) {
  connectDatabase(MONGODB_URI).catch(() => {
    console.error('MongoDB unavailable. Check MONGODB_URI and restart the API.')
  })
} else {
  console.info('MONGODB_URI is unset. Only public endpoints are available.')
}

const host = isLocal ? '127.0.0.1' : '0.0.0.0'
const server = app.listen(PORT, host, () => {
  console.info(`FlowPilot API listening at http://${host}:${PORT}/api/v1`)
})

function shutdown() {
  server.close(async () => {
    await disconnectDatabase()
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
