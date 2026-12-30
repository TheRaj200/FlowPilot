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
  return user && user.passwordHash && valid && !user.disabledAt ? freshAccount(user) : null
}

export async function oauthSignIn(input: {
  provider: 'google' | 'github'
  providerId: string
  email: string
  name?: string
}) {
  const email = input.email.trim().toLowerCase()
  const key = `oauth.${input.provider}`
  const cleanName = input.name?.trim().slice(0, 60) || undefined
  let user = await User.findOne({ $or: [{ [key]: input.providerId }, { email }] }).select('+passwordHash')
  if (user) {
    if (user.disabledAt) return { ok: false as const, code: 'disabled' as const }
    const patch: Record<string, string> = {}
    if (!user.oauth?.[input.provider]) patch[key] = input.providerId
    if (!user.name && cleanName) patch.name = cleanName
    const unlinkedPassword = !user.oauth?.google && !user.oauth?.github && Boolean(user.passwordHash)
    if (Object.keys(patch).length || unlinkedPassword) {
      // Clear unverified password credentials when first linking a verified OAuth account.
      user = await User.findOneAndUpdate(
        { _id: user.id, disabledAt: null },
        {
          $set: patch,
          ...(unlinkedPassword && { $unset: { passwordHash: 1, ...resetFields }, $inc: { authVersion: 1 } }),
        },
        { returnDocument: 'after' },
      )
      if (!user) return { ok: false as const, code: 'disabled' as const }
      if (unlinkedPassword) await Session.deleteMany({ userId: user.id })
    }
    return { ok: true as const, user: await freshAccount(user) }
  }
  try {
    const created = await User.create({
      email,
      ...(cleanName && { name: cleanName }),
      oauth: { [input.provider]: input.providerId },
    })
    return { ok: true as const, user: await freshAccount(created) }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 11000) {
      const existing = await User.findOne({ $or: [{ [key]: input.providerId }, { email }] })
      if (existing && !existing.disabledAt) return { ok: true as const, user: await freshAccount(existing) }
      if (existing?.disabledAt) return { ok: false as const, code: 'disabled' as const }
    }
    throw error
  }
}

export async function requestReset(email: string, sendReset: SendReset) {
  const token = randomBytes(32).toString('base64url')
  const resetHash = digest(token)
  const previous = await User.findOneAndUpdate({ email, disabledAt: null }, {
    $set: { resetHash, resetExpiresAt: new Date(Date.now() + 15 * 60_000) },
  }, { returnDocument: 'before', projection: resetFields })
  if (!previous) return
  try {
    await sendReset(email, token)
  } catch (error) {
    // A failed send must not invalidate an earlier link or overwrite a newer request.
    const restore = previous.resetHash && previous.resetExpiresAt && previous.resetExpiresAt > new Date()
      ? { $set: { resetHash: previous.resetHash, resetExpiresAt: previous.resetExpiresAt } }
      : { $unset: resetFields }
    await User.updateOne({ _id: previous.id, email, resetHash }, restore)
    throw error
  }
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

export async function enableAccount(id: string) {
  const user = await User.findOneAndUpdate({ _id: id, disabledAt: { $ne: null } }, { $set: { disabledAt: null } })
  return Boolean(user)
}

export async function updateProfile(id: string, input: { name?: string; email: string }) {
  try {
    const clean = input.name?.trim()
    const update = clean
      ? { $set: { email: input.email, name: clean } }
      : { $set: { email: input.email }, $unset: { name: 1 } }
    const user = await User.findOneAndUpdate({ _id: id, disabledAt: null }, update, { returnDocument: 'after', runValidators: true })
    return user ? { ok: true as const, user: await freshAccount(user) } : { ok: false as const, code: 'NOT_FOUND' }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 11000) return { ok: false as const, code: 'EMAIL_TAKEN' }
    throw error
  }
}

export async function updatePassword(id: string, currentPassword: string, newPassword: string) {
  const user = await User.findOne({ _id: id, disabledAt: null }).select('+passwordHash')
  if (!user || !user.passwordHash || !await verify(user.passwordHash, currentPassword)) return null
  const passwordHash = await hashPassword(newPassword)
  const updated = await User.findOneAndUpdate({ _id: id, disabledAt: null }, {
    $set: { passwordHash }, $inc: { authVersion: 1 }, $unset: resetFields,
  }, { returnDocument: 'after' })
  if (!updated) return null
  await Session.deleteMany({ userId: updated.id })
  return freshAccount(updated)
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export async function listUsers(query: { page: number; limit: number; q?: string; status?: string }) {
  const filter: Record<string, unknown> = {}
  const q = query.q?.trim()
  if (q) filter.email = { $regex: escapeRegex(q), $options: 'i' }
  if (query.status === 'Active') filter.disabledAt = null
  else if (query.status === 'Disabled') filter.disabledAt = { $ne: null }

  const skip = (query.page - 1) * query.limit
  const [rows, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(query.limit),
    User.countDocuments(filter),
  ])
  return {
    rows,
    meta: {
      page: query.page, limit: query.limit, total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  }
}
