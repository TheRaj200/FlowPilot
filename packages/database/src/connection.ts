import mongoose from 'mongoose'
import { Session, User } from './accounts.ts'
import { Website } from './websites.ts'
import { BillingEvent, BillingOrder, BillingPlan } from './billing.ts'
import { AuditRun } from './audits.ts'

let initialized = false

export async function connectDatabase(uri: string) {
  const serverless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME)
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5_000, maxPoolSize: serverless ? 10 : 25 })
  if (process.env.NODE_ENV !== 'production') {
    await Promise.all([User.init(), Session.init(), Website.init(), BillingEvent.init(), BillingPlan.init(), BillingOrder.init(), AuditRun.init()])
  }
  initialized = true
}

export function databaseReady() {
  return initialized && mongoose.connection.readyState === mongoose.ConnectionStates.connected
}

export function disconnectDatabase() {
  initialized = false
  return mongoose.disconnect()
}
