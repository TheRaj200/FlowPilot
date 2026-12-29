import { randomBytes } from 'node:crypto'
import { hash, verify } from '@node-rs/argon2'
import { Session, User } from '@flowpilot/database/accounts'
import { freshAccount } from '@flowpilot/database/membership'
import { digest } from './sessions.ts'

export type SendReset = (email: string, token: string) => Promise<void>
const resetFields = { resetHash: 1, resetExpiresAt: 1 }
const hashPassword = (value: string) => hash(value, { memoryCost: 19456, timeCost: 2, parallelism: 1 })
let dummyHash: Promise<string> | undefined

export async function register(email: string, password: string) {
  try {
    return await User.create({ email, passwordHash: await hashPassword(password) })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 11000) return null
    throw error
  }
}

export async function authenticate(email: string, password: string) {
  const user = await User.findOne({ email }).select('+passwordHash')
  dummyHash ??= hashPassword(randomBytes(32).toString('hex'))
  const valid = await verify(user?.passwordHash ?? await dummyHash, password)
  return user && valid && !user.disabledAt ? freshAccount(user) : null
}

export async function requestReset(email: string, sendReset: SendReset) {
  const token = randomBytes(32).toString('base64url')
  const result = await User.updateOne({ email, disabledAt: null }, {
    $set: { resetHash: digest(token), resetExpiresAt: new Date(Date.now() + 15 * 60_000) },
  })
  if (result.matchedCount) await sendReset(email, token)
}

export async function changePassword(token: string, password: string) {
  const passwordHash = await hashPassword(password)
  // Invalidate all sessions in the same write that consumes the reset token.
  const user = await User.findOneAndUpdate({
    resetHash: digest(token), resetExpiresAt: { $gt: new Date() }, disabledAt: null,
  }, { $set: { passwordHash }, $inc: { authVersion: 1 }, $unset: resetFields })
  if (!user) return false
  await Session.deleteMany({ userId: user.id, authVersion: { $lte: user.authVersion } })
  return true
}

export async function disableAccount(id: string) {
  const user = await User.findOneAndUpdate({ _id: id, disabledAt: null }, {
    $set: { disabledAt: new Date() }, $inc: { authVersion: 1 }, $unset: resetFields,
  })
  if (!user) return false
  await Session.deleteMany({ userId: user.id })
  return true
}
