import { model, Schema } from 'mongoose'

const eventSchema = new Schema({
  _id: { type: String, required: true },
  event: { type: String, required: true },
  subscriptionId: String,
  processedAt: Date,
}, { timestamps: true })

// The simulator keeps its own source of truth so it exercises the same reconciliation path.
const demoSchema = new Schema({
  _id: { type: String, required: true },
  plan: { type: String, enum: ['Pro', 'Business'] as const, required: true },
  status: { type: String, enum: ['created', 'failed', 'active', 'cancelled'] as const, required: true },
  currentEnd: { type: Date, default: null },
}, { timestamps: true })

export const BillingEvent = model('BillingEvent', eventSchema)
export const DemoSubscription = model('DemoSubscription', demoSchema)
