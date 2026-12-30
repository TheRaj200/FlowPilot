import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { RequestHandler, Response } from 'express'
import { parse } from 'cookie'
import passport from 'passport'
import { Strategy as GoogleStrategy } from 'passport-google-oauth20'
import { Strategy as GitHubStrategy, type Profile as GitHubProfile } from 'passport-github2'
import { z } from 'zod'
import { offerId } from '@flowpilot/shared/billing'
import { oauthSignIn } from './accounts.ts'

export type OAuthPrincipal = Extract<Awaited<ReturnType<typeof oauthSignIn>>, { ok: true }>['user']

export type OAuthProvider = 'google' | 'github'
export type OAuthConfig = Partial<Record<OAuthProvider, { clientID: string; clientSecret: string }>>

const providerCreds = z.object({
  clientID: z.string().trim().min(1),
  clientSecret: z.string().trim().min(1),
})

export function oauthConfig(env: NodeJS.ProcessEnv): OAuthConfig {
  const google = providerCreds.safeParse({ clientID: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET })
  const github = providerCreds.safeParse({ clientID: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET })
  return {
    ...(google.success && { google: google.data }),
    ...(github.success && { github: github.data }),
  }
}

type GitHubEmail = { email?: string; primary?: boolean; verified?: boolean }

async function verifiedGitHubEmail(accessToken: string, profile: GitHubProfile) {
  const listed = (profile.emails ?? []) as Array<{ value?: string; primary?: boolean; verified?: boolean }>
  const fromProfile = listed.find(e => e.verified === true && e.primary)?.value
    ?? listed.find(e => e.verified === true)?.value
  if (fromProfile) return fromProfile
  if (!accessToken) return undefined
  const res = await fetch('https://api.github.com/user/emails', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'FlowPilot',
    },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null)
  if (!res?.ok) return undefined
  const rows = await res.json().catch(() => []) as GitHubEmail[]
  return rows.find(e => e.primary && e.verified)?.email ?? rows.find(e => e.verified)?.email
}

function signState(payload: { nonce: string; exp: number; plan?: string }, secret: string) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

function verifyState(rawCookie: string | undefined, queryState: unknown, secret: string) {
  if (!rawCookie || typeof queryState !== 'string') return null
  const [encoded, sig] = rawCookie.split('.')
  if (!encoded || !sig) return null
  const expected = createHmac('sha256', secret).update(encoded).digest('base64url')
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as { nonce?: string; exp?: number; plan?: string }
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null
    if (!parsed.nonce || parsed.nonce.length !== queryState.length) return null
    if (!timingSafeEqual(Buffer.from(parsed.nonce), Buffer.from(queryState))) return null
    return parsed
  } catch {
    return null
  }
}

export function createOAuth(origin: string, secret: string, oauth?: OAuthConfig) {
  const instance = new passport.Passport()
  const stateCookie = 'fp_oauth_state'
  const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: origin.startsWith('https:'), path: '/api/v1/auth' }
  const failRedirect = (res: Response, code: string) => res.redirect(`${origin}/login?oauthError=${encodeURIComponent(code)}`)

  if (oauth?.google) {
    instance.use(new GoogleStrategy({
      clientID: oauth.google.clientID,
      clientSecret: oauth.google.clientSecret,
      callbackURL: `${origin}/api/v1/auth/google/callback`,
    }, async (_accessToken, _refreshToken, profile, done) => {
      try {
        const email = profile.emails?.find(e => e.verified === true)?.value
        if (!email || profile._json?.email_verified !== true) {
          return done(null, false, { message: 'unverified_email' })
        }
        const result = await oauthSignIn({
          provider: 'google',
          providerId: profile.id,
          email,
          name: profile.displayName?.trim() || undefined,
        })
        if (!result.ok) return done(null, false, { message: result.code })
        done(null, result.user as unknown as Express.User)
      } catch (error) {
        done(error as Error)
      }
    }))
  }

  if (oauth?.github) {
    instance.use(new GitHubStrategy({
      clientID: oauth.github.clientID,
      clientSecret: oauth.github.clientSecret,
      callbackURL: `${origin}/api/v1/auth/github/callback`,
      scope: ['user:email'],
      allRawEmails: true,
    }, async (accessToken: string, _refreshToken: string, profile: GitHubProfile, done: (err: Error | null, user?: Express.User | false, info?: { message: string }) => void) => {
      try {
        const email = await verifiedGitHubEmail(accessToken, profile)
        if (!email) return done(null, false, { message: 'unverified_email' })
        const result = await oauthSignIn({
          provider: 'github',
          providerId: profile.id,
          email,
          name: profile.displayName?.trim() || profile.username?.trim() || undefined,
        })
        if (!result.ok) return done(null, false, { message: result.code })
        done(null, result.user as unknown as Express.User)
      } catch (error) {
        done(error as Error)
      }
    }))
  }

  function start(provider: OAuthProvider): RequestHandler {
    return (req, res, next) => {
      if (!oauth?.[provider]) return void failRedirect(res, 'unavailable')
      const nonce = randomBytes(24).toString('base64url')
      const planParsed = offerId.safeParse(req.query.plan)
      const token = signState({ nonce, exp: Date.now() + 10 * 60_000, ...(planParsed.success && { plan: planParsed.data }) }, secret)
      res.cookie(stateCookie, token, { ...cookieOpts, maxAge: 10 * 60 * 1000 })
      const opts = provider === 'google'
        ? { session: false, state: nonce, scope: ['profile', 'email'] }
        : { session: false, state: nonce, scope: ['user:email'] }
      instance.authenticate(provider, opts)(req, res, next)
    }
  }

  function callback(
    provider: OAuthProvider,
    onSuccess: (res: Response, account: OAuthPrincipal, plan?: string) => Promise<void>,
  ): RequestHandler {
    return (req, res, next) => {
      if (!oauth?.[provider]) return void failRedirect(res, 'unavailable')
      const cookies = parse(req.headers.cookie ?? '')
      res.clearCookie(stateCookie, cookieOpts)
      const state = verifyState(cookies[stateCookie], req.query.state, secret)
      if (!state) return void failRedirect(res, 'invalid_state')

      instance.authenticate(provider, { session: false }, async (err: unknown, user: OAuthPrincipal | false | null, info?: { message?: string }) => {
        if (err) return void failRedirect(res, 'failed')
        if (!user) return void failRedirect(res, info?.message || 'failed')
        try {
          await onSuccess(res, user, state.plan)
        } catch {
          failRedirect(res, 'failed')
        }
      })(req, res, next)
    }
  }

  return {
    initialize: instance.initialize(),
    providers: { google: Boolean(oauth?.google), github: Boolean(oauth?.github) },
    start,
    callback,
  }
}
