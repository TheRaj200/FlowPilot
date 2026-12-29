import { model, Schema } from 'mongoose'
import { Website } from './websites.ts'

const runSchema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  websiteId: { type: Schema.Types.ObjectId, required: true, ref: 'Website' },
  url: { type: String, required: true },
  scheduledFor: { type: Date, required: true },
  status: { type: String, enum: ['queued', 'running', 'completed', 'failed'] as const, required: true },
  startedAt: Date,
  attempts: { type: Number, default: 0 },
  retryAt: Date,
  retries: { type: [new Schema({
    at: { type: Date, required: true },
    reason: { type: String, required: true },
    retryAt: { type: Date, required: true },
  }, { _id: false })], default: [] },
  finishedAt: Date,
  leaseUntil: Date,
  leaseToken: { type: String, select: false },
  score: Number,
  report: Schema.Types.Mixed,
  error: String,
}, { timestamps: true })

runSchema.index({ websiteId: 1, scheduledFor: 1 }, { unique: true })
// A delayed retry or expired lease must be recovered before another slot can start.
runSchema.index({ websiteId: 1 }, {
  unique: true, partialFilterExpression: { status: { $in: ['queued', 'running'] } },
})
runSchema.index({ status: 1, retryAt: 1, scheduledFor: 1 })
runSchema.index({ status: 1, leaseUntil: 1, scheduledFor: 1 })
runSchema.index({ ownerId: 1, websiteId: 1, _id: -1 })

export const AuditRun = model('AuditRun', runSchema)

export function publicAddress(input: string) {
  const url = new URL(input)
  return url.origin + url.pathname
}

export type DueSite = Pick<InstanceType<typeof Website>, '_id' | 'url' | 'ownerId' | 'nextRunAt'>

export async function queueAudit(site: DueSite) {
  const key = { websiteId: site._id, scheduledFor: site.nextRunAt }
  try {
    return await AuditRun.findOneAndUpdate(key, {
      $setOnInsert: { ...key, ownerId: site.ownerId, status: 'queued', url: publicAddress(site.url) },
    }, { upsert: true, returnDocument: 'after' })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 11000)) throw error
    // Another scheduler or an owner request won the insert.
    const existing = await AuditRun.findOne({
      websiteId: site._id, ownerId: site.ownerId,
      $or: [{ scheduledFor: site.nextRunAt }, { status: { $in: ['queued', 'running'] } }],
    })
    if (!existing) throw error
    return existing
  }
}
