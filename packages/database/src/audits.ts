import { model, Schema } from 'mongoose'
import { Website } from './websites.ts'

const runSchema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  websiteId: { type: Schema.Types.ObjectId, required: true, ref: 'Website' },
  url: { type: String, required: true },
  scheduledFor: { type: Date, required: true },
  status: { type: String, enum: ['queued', 'running', 'completed', 'failed'] as const, required: true },
  startedAt: Date,
  finishedAt: Date,
  leaseUntil: Date,
  leaseToken: { type: String, select: false },
  score: Number,
  report: Schema.Types.Mixed,
  error: String,
}, { timestamps: true })

runSchema.index({ websiteId: 1, scheduledFor: 1 }, { unique: true })
runSchema.index({ status: 1, leaseUntil: 1, scheduledFor: 1 })
runSchema.index({ ownerId: 1, websiteId: 1, _id: -1 })

export const AuditRun = model('AuditRun', runSchema)

export function publicAddress(input: string) {
  const url = new URL(input)
  return url.origin + url.pathname
}

export async function queueAudit(site: InstanceType<typeof Website>) {
  const key = { websiteId: site._id, scheduledFor: site.nextRunAt }
  return AuditRun.findOneAndUpdate(key, {
    $setOnInsert: { ...key, ownerId: site.ownerId, status: 'queued', url: publicAddress(site.url) },
  }, { upsert: true, returnDocument: 'after' })
}
