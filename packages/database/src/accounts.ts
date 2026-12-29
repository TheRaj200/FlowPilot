import { model, Schema } from 'mongoose'

const userSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['user', 'admin'] as const, default: 'user', required: true },
  plan: { type: String, enum: ['Free', 'Pro', 'Business'] as const, default: 'Free', required: true },
  disabledAt: { type: Date, default: null },
  authVersion: { type: Number, required: true, default: 0 },
  resetHash: { type: String, select: false },
  resetExpiresAt: { type: Date, select: false },
}, { timestamps: true })
userSchema.index({ resetHash: 1 }, { unique: true, sparse: true })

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
