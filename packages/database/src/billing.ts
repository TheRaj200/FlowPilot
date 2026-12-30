import { model, Schema } from 'mongoose'
import type { Offer } from '@flowpilot/shared/billing'

const fields = {
  name: { type: String, required: true },
  amount: { type: Number, required: true },
  version: { type: Number, required: true },
  siteLimit: { type: Number, default: null },
  minInterval: { type: Number, required: true },
  ai: { type: Boolean, required: true },
  priority: { type: Boolean, required: true },
  visible: { type: Boolean, required: true },
}
export const offerSchema = new Schema<Offer>({ ...fields, id: { type: String, required: true } }, { _id: false, id: false })
const catalog = new Schema({
  ...fields, _id: { type: String, required: true },
  nameKey: { type: String, unique: true, required: true }, editedBy: Schema.Types.ObjectId,
}, { timestamps: true })
const order = new Schema({
  _id: { type: String, required: true },
  ownerId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  provider: { type: String, enum: ['demo', 'razorpay'] as const, required: true },
  offer: { type: offerSchema, required: true },
  open: { type: Boolean, required: true, default: true },
  status: { type: String, required: true, default: 'created',
    enum: ['created', 'failed', 'authorized', 'paid', 'cancelled', 'refunded', 'review'] as const },
  paymentId: String, paidAt: Date, endsAt: Date,
}, { timestamps: true })
order.index({ ownerId: 1 }, { unique: true, partialFilterExpression: { open: true } })
order.index({ ownerId: 1, createdAt: -1 })
order.index({ paymentId: 1 }, { unique: true, sparse: true })
order.index({ status: 1, paidAt: -1, createdAt: -1 })
const events = new Schema({
  _id: { type: String, required: true },
  event: { type: String, required: true }, orderId: String, processedAt: Date,
}, { timestamps: true })
events.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 86_400 })

export const BillingPlan = model('BillingPlan', catalog)
export const BillingOrder = model('BillingOrder', order)
export const BillingEvent = model('BillingEvent', events)
