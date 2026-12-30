import { model, Schema } from 'mongoose'

const websiteSchema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  slot: { type: Number, required: true, min: 1 },
  url: { type: String, required: true, maxlength: 2048 },
  intervalMinutes: { type: Number, required: true, enum: [15, 60, 1440] },
  paused: { type: Boolean, required: true, default: false },
  pausedByPlan: { type: Boolean, default: false },
  nextRunAt: { type: Date, required: true, default: Date.now },
  lastStartedAt: Date,
  lastRunId: Schema.Types.ObjectId,
  verifiedAt: { type: Date, required: true, default: Date.now },
}, { timestamps: true, versionKey: 'version' })

websiteSchema.index({ ownerId: 1, url: 1 }, { unique: true })
websiteSchema.index({ ownerId: 1, slot: 1 }, { unique: true })
websiteSchema.index({ ownerId: 1, paused: 1 })
websiteSchema.index({ ownerId: 1, pausedByPlan: 1 })
websiteSchema.index({ paused: 1, nextRunAt: 1 })

export const Website = model('Website', websiteSchema)
