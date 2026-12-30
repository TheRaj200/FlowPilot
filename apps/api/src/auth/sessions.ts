import { createHash, randomUUID } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import { Session, User } from '@flowpilot/database/accounts'
import { freshAccount } from '@flowpilot/database/membership'
import { planSchema, type Plan } from '@flowpilot/shared/plans'
import type { Account } from '@flowpilot/shared/accounts'

export const accessSeconds = 10 * 60
const sessionSeconds = 7 * 24 * 60 * 60
const issuer = 'flowpilot'
type Principal = Omit<Account, 'name'> & { name?: string | null; authVersion: number; membership?: { offer: Plan; endsAt: Date } | null }

export function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function publicAccount(user: Principal): Account {
  const { id, name, email, role, plan } = user
  return { id, ...(name && { name }), email, role, plan, ...(user.membership && {
    entitlements: planSchema.parse(user.membership.offer), planEndsAt: user.membership.endsAt.toISOString(),
  }) }
}

export function createSessions(key: Uint8Array, local = false) {
  async function read(token: string | undefined, kind: 'access' | 'refresh') {
    if (!token) return null
    try {
      const { payload } = await jwtVerify(token, key, {
        issuer, audience: kind, algorithms: ['HS256'], requiredClaims: ['sub', 'sid', 'exp', 'jti'],
      })
      if (typeof payload.sid !== 'string' || !payload.sub) return null
      return { _id: payload.sid, userId: payload.sub }
    } catch {
      return null
    }
  }

  async function issue(user: Principal, sid: string, expiresAt: Date) {
    const sign = (audience: string, expiry: Date) => new SignJWT({ sid })
      .setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setJti(randomUUID())
      .setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expiry).sign(key)
    const access = await sign('access', new Date(Date.now() + accessSeconds * 1000))
    const refresh = await sign('refresh', expiresAt)
    return { access, refresh, expiresAt, account: publicAccount(user) }
  }

  async function start(user: Principal) {
    const sid = randomUUID()
    const expiresAt = new Date(Date.now() + sessionSeconds * 1000)
    const pair = await issue(user, sid, expiresAt)
    await Session.create({
      _id: sid, userId: user.id, authVersion: user.authVersion,
      refreshHash: digest(pair.refresh), expiresAt,
    })
    return pair
  }

  async function active(token: string | undefined, kind: 'access' | 'refresh') {
    const ids = await read(token, kind)
    if (!ids) return null
    const [session, user] = await Promise.all([
      Session.findOne({ ...ids, expiresAt: { $gt: new Date() } }).select('_id authVersion expiresAt').lean(),
      User.findOne({ _id: ids.userId, disabledAt: null, ...(!local && { developmentOnly: { $ne: true } }) }).select('-passwordHash -reset'),
    ])
    if (!session || !user || user.authVersion !== session.authVersion) return null
    return { session, user: await freshAccount(user) }
  }

  async function current(token?: string) {
    const result = await active(token, 'access')
    return result ? publicAccount(result.user) : null
  }

  async function rotate(token?: string) {
    if (!token) return null
    const result = await active(token, 'refresh')
    if (!result) return null
    const { session, user } = result
    const pair = await issue(user, session._id, session.expiresAt)
    const updated = await Session.updateOne({
      _id: session._id, refreshHash: digest(token), expiresAt: { $gt: new Date() },
    }, { $set: { refreshHash: digest(pair.refresh) } })
    if (updated.matchedCount === 0) {
      // A validly signed, previously spent refresh token revokes this sign-in only.
      await Session.deleteOne({ _id: session._id })
      return null
    }
    return pair
  }

  async function revoke(access?: string, refresh?: string) {
    const ids = await read(refresh, 'refresh') ?? await read(access, 'access')
    if (ids) await Session.deleteOne(ids)
  }

  return { start, current, rotate, revoke }
}
