import { model, Schema } from 'mongoose'
import { offerSchema } from './billing.ts'

const userSchema = new Schema({
  name: { type: String, trim: true, maxlength: 60 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, select: false },
  oauth: {
    type: new Schema({ google: String, github: String }, { _id: false }),
    default: undefined,
  },
  role: { type: String, enum: ['user', 'admin'] as const, default: 'user', required: true },
  developmentOnly: Boolean,
  plan: { type: String, default: 'Free', required: true },
  membership: { type: new Schema({
    orderId: { type: String, required: true },
    offer: { type: offerSchema, required: true },
    endsAt: { type: Date, required: true },
    endRequested: Boolean,
  }, { _id: false }), default: undefined },
  limitsPending: Boolean,
  billing: { type: new Schema({
    provider: { type: String, enum: ['demo', 'razorpay'] as const, required: true },
    subscriptionId: { type: String, required: true },
    plan: { type: String, enum: ['Pro', 'Business'] as const, required: true },
    status: { type: String, required: true },
    currentEnd: { type: Date, default: null },
  }, { _id: false }), default: undefined },
  writeLease: String,
  leaseUntil: Date,
  disabledAt: { type: Date, default: null },
  authVersion: { type: Number, required: true, default: 0 },
  resetHash: { type: String, select: false },
  resetExpiresAt: { type: Date, select: false },
}, { timestamps: true })
userSchema.index({ resetHash: 1 }, { unique: true, sparse: true })
userSchema.index({ 'oauth.google': 1 }, { unique: true, sparse: true })
userSchema.index({ 'oauth.github': 1 }, { unique: true, sparse: true })
userSchema.index({ 'membership.endsAt': 1 }, { sparse: true })
userSchema.index({ limitsPending: 1 }, { sparse: true })
userSchema.index({ 'billing.currentEnd': 1 }, { sparse: true })
userSchema.index({ 'billing.subscriptionId': 1 }, { unique: true, sparse: true })
userSchema.index({ role: 1, createdAt: -1 })
userSchema.index({ disabledAt: 1, createdAt: -1 })
userSchema.index({ createdAt: -1 })

// One document per sign-in. Rotating the hash preserves the session's original expiry.
const sessionSchema = new Schema({
  _id: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User', index: true },
  authVersion: { type: Number, required: true },
  refreshHash: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { timestamps: true })

export const User = model('User', userSchema)
export const Session = model('Session', sessionSchema)
