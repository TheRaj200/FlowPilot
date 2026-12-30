import type { IncomingMessage, ServerResponse } from 'node:http'
import { connectDatabase, databaseReady } from '@flowpilot/database/connection'
import { createApp } from '../apps/api/src/app.ts'
import { oauthConfig } from '../apps/api/src/auth/oauth.ts'
import { configuredGateway } from '../apps/api/src/billing/gateway.ts'
import { brevoMailer } from '../apps/api/src/mail/brevo.ts'

const rawOrigin = process.env.APP_ORIGIN
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined)
  || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined)
const origin = rawOrigin ? new URL(rawOrigin).origin : undefined
const secret = process.env.AUTH_SECRET
const uri = process.env.MONGODB_URI

const mailer = origin ? brevoMailer(process.env, origin) : {}
const app = createApp(
  databaseReady,
  secret && secret.length >= 32 && origin ? {
    secret, origin, sendReset: mailer.sendReset, verifyMail: mailer.verifyMail,
    sendPurchase: mailer.sendPurchase, oauth: oauthConfig(process.env),
  } : undefined,
  configuredGateway(process.env, false),
)

let connecting: Promise<void> | null = null

async function ensureDatabase() {
  if (!uri || databaseReady()) return
  connecting ??= connectDatabase(uri).finally(() => {
    connecting = null
  })
  await connecting.catch(() => {})
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  await ensureDatabase()
  app(req, res)
}
