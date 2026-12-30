import express, { type Response } from 'express'
import { parse } from 'cookie'
import { rateLimit } from 'express-rate-limit'
import { User } from '@flowpilot/database/accounts'
import { credentials, forgotInput, passwordInput, profileInput, resetInput } from '@flowpilot/shared/accounts'
import { authenticate, changePassword, disableAccount, enableAccount, listUsers, register, requestReset, updatePassword, updateProfile, type SendReset } from './accounts.ts'
import { accessSeconds, createSessions, publicAccount } from './sessions.ts'
import { overviewController } from '../admin/overview.controller.ts'
import { MailError, type SendPurchase } from '../mail/brevo.ts'
import { createOAuth, type OAuthConfig } from './oauth.ts'

export type AuthConfig = {
  secret: string
  origin: string
  sendReset?: SendReset
  verifyMail?: () => Promise<void>
  resetDelivery?: 'email' | 'file'
  sendPurchase?: SendPurchase
  oauth?: OAuthConfig
}

function fail(res: Response, status: number, code: string) {
  res.status(status).json({ error: { code } })
}

export function accountRoutes(config: AuthConfig) {
  const router = express.Router()
  const local = process.env.NODE_ENV !== 'production' && ['127.0.0.1', 'localhost'].includes(new URL(config.origin).hostname)
  const sessions = createSessions(new TextEncoder().encode(config.secret), local)
  const oauth = createOAuth(config.origin, config.secret, config.oauth)
  const options = { httpOnly: true, sameSite: 'lax' as const, secure: config.origin.startsWith('https:') }
  const access = { ...options, path: '/api/v1' }
  const refresh = { ...options, path: '/api/v1/auth' }
  const limit = rateLimit({
    limit: 20, windowMs: 15 * 60_000, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'RATE_LIMIT' } },
  })

  function writeCookies(res: Response, pair: Awaited<ReturnType<typeof sessions.start>>) {
    res.cookie('fp_access', pair.access, { ...access, maxAge: accessSeconds * 1000 })
    res.cookie('fp_refresh', pair.refresh, { ...refresh, expires: pair.expiresAt })
  }

  function setSession(res: Response, pair: Awaited<ReturnType<typeof sessions.start>>) {
    writeCookies(res, pair)
    res.json({ data: pair.account })
  }

  router.use(oauth.initialize)

  router.get('/auth/providers', (_req, res) => {
    res.json({ data: oauth.providers })
  })

  for (const provider of ['google', 'github'] as const) {
    router.get(`/auth/${provider}`, oauth.start(provider))
    router.get(`/auth/${provider}/callback`, oauth.callback(provider, async (res, user, plan) => {
      writeCookies(res, await sessions.start(user))
      const dest = user.role === 'admin'
        ? '/admin'
        : plan && plan !== 'Free' && plan !== user.plan
          ? `/billing?select=${encodeURIComponent(plan)}`
          : '/dashboard'
      res.redirect(dest)
    }))
  }

  function clear(res: Response) {
    res.clearCookie('fp_access', access)
    res.clearCookie('fp_refresh', refresh)
  }

  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.get('Origin')
      if ((origin && origin !== config.origin) || req.get('X-FlowPilot') !== 'web') {
        return fail(res, 403, 'INVALID_ORIGIN')
      }
      if (req.method !== 'DELETE' && !req.is('application/json')) return fail(res, 415, 'JSON_REQUIRED')
    }
    next()
  })
  router.use(express.json({ limit: '8kb' }))

  router.post('/auth/signup', limit, async (req, res) => {
    const input = credentials.safeParse(req.body)
    if (!input.success) return fail(res, 400, 'INVALID_INPUT')
    const user = await register(input.data.email, input.data.password)
    if (!user) return fail(res, 409, 'EMAIL_TAKEN')
    res.status(201)
    setSession(res, await sessions.start(user))
  })

  router.post('/auth/login', limit, async (req, res) => {
    const input = credentials.safeParse(req.body)
    if (!input.success) return fail(res, 400, 'INVALID_INPUT')
    const user = await authenticate(input.data.email, input.data.password)
    if (!user || (user.developmentOnly && !local)) return fail(res, 401, 'INVALID_LOGIN')
    setSession(res, await sessions.start(user))
  })

  router.get('/auth/session', async (req, res) => {
    const cookies = parse(req.headers.cookie ?? '')
    const data = await sessions.current(cookies.fp_access)
    res.json({ data, canRefresh: !data && Boolean(cookies.fp_refresh) })
  })

  router.post('/auth/refresh', async (req, res) => {
    const pair = await sessions.rotate(parse(req.headers.cookie ?? '').fp_refresh)
    if (!pair) {
      clear(res)
      return fail(res, 401, 'SESSION_EXPIRED')
    }
    setSession(res, pair)
  })

  router.post('/auth/logout', async (req, res) => {
    const cookies = parse(req.headers.cookie ?? '')
    await sessions.revoke(cookies.fp_access, cookies.fp_refresh)
    clear(res)
    res.sendStatus(204)
  })

  // Check provider availability before any account lookup. Share one check across
  // concurrent requests and reuse successful checks for up to one minute.
  let mailReadyUntil = 0
  let checkingMail: Promise<void> | undefined
  function mailFailure(res: Response, error: unknown) {
    console.error(error instanceof MailError ? error.message : 'Password reset delivery unavailable.')
    return fail(res, 503, local && error instanceof MailError ? error.code : 'MAIL_UNAVAILABLE')
  }

  router.post('/auth/forgot', limit, async (req, res) => {
    const input = forgotInput.safeParse(req.body)
    if (!input.success) return fail(res, 400, 'INVALID_INPUT')
    if (!config.sendReset) return fail(res, 503, 'MAIL_UNAVAILABLE')
    if (config.verifyMail && Date.now() >= mailReadyUntil) {
      try {
        checkingMail ??= config.verifyMail().finally(() => { checkingMail = undefined })
        await checkingMail
        mailReadyUntil = Date.now() + 60_000
      } catch (error) {
        return mailFailure(res, error)
      }
    }
    try {
      await requestReset(input.data.email, config.sendReset)
    } catch (error) {
      if (!(error instanceof MailError)) throw error
      mailReadyUntil = 0
      // A recipient-specific error must not disclose whether someone else's account exists.
      const actor = await sessions.current(parse(req.headers.cookie ?? '').fp_access)
      if (actor?.email === input.data.email) return mailFailure(res, error)
      console.error(error.message)
    }
    res.status(202).json({ data: { delivery: local && config.resetDelivery === 'file' ? 'file' : 'email' } })
  })

  router.post('/auth/reset', limit, async (req, res) => {
    const input = resetInput.safeParse(req.body)
    if (!input.success) return fail(res, 400, 'INVALID_INPUT')
    if (!await changePassword(input.data.token, input.data.password)) return fail(res, 400, 'INVALID_RESET')
    res.sendStatus(204)
  })

  router.patch('/auth/profile', async (req, res) => {
    const actor = await sessions.current(parse(req.headers.cookie ?? '').fp_access)
    if (!actor) return fail(res, 401, 'SESSION_EXPIRED')
    const input = profileInput.safeParse(req.body)
    if (!input.success) return fail(res, 400, 'INVALID_INPUT')
    const result = await updateProfile(actor.id, input.data)
    if (!result.ok) return fail(res, result.code === 'EMAIL_TAKEN' ? 409 : 404, result.code)
    res.json({ data: publicAccount(result.user) })
  })

  router.post('/auth/password', limit, async (req, res) => {
    const actor = await sessions.current(parse(req.headers.cookie ?? '').fp_access)
    if (!actor) return fail(res, 401, 'SESSION_EXPIRED')
    const input = passwordInput.safeParse(req.body)
    if (!input.success) return fail(res, 400, 'INVALID_INPUT')
    const user = await updatePassword(actor.id, input.data.currentPassword, input.data.newPassword)
    if (!user) return fail(res, 401, 'INVALID_PASSWORD')
    setSession(res, await sessions.start(user))
  })

  router.use(['/websites', '/admin', '/billing'], async (req, res, next) => {
    const actor = await sessions.current(parse(req.headers.cookie ?? '').fp_access)
    if (!actor) return fail(res, 401, 'SESSION_EXPIRED')
    res.locals.actor = actor
    next()
  })

  router.use('/admin', (_req, res, next) => {
    if (res.locals.actor.role !== 'admin') return fail(res, 403, 'FORBIDDEN')
    next()
  })

  router.get('/admin/overview', overviewController)

  router.get('/admin/users', async (req, res) => {
    const paged = 'page' in req.query || 'limit' in req.query || 'q' in req.query || 'status' in req.query
    if (!paged) {
      const users = await User.find().sort({ createdAt: -1 }).limit(500)
      res.json({ data: users.map(user => ({ ...publicAccount(user), disabled: Boolean(user.disabledAt) })) })
      return
    }
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1)
    const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit ?? '10'), 10) || 10))
    const q = typeof req.query.q === 'string' ? req.query.q : undefined
    const status = typeof req.query.status === 'string' ? req.query.status : undefined
    const { rows, meta } = await listUsers({ page, limit, q, status })
    res.json({ data: rows.map(user => ({ ...publicAccount(user), disabled: Boolean(user.disabledAt) })), meta })
  })

  router.post('/admin/users/:id/disable', async (req, res) => {
    const id = req.params.id
    if (!/^[a-f\d]{24}$/i.test(id)) return fail(res, 400, 'INVALID_INPUT')
    if (res.locals.actor.id === id.toLowerCase()) return fail(res, 403, 'FORBIDDEN')
    if (!await disableAccount(id)) return fail(res, 404, 'NOT_FOUND')
    res.sendStatus(204)
  })

  router.post('/admin/users/:id/enable', async (req, res) => {
    const id = req.params.id
    if (!/^[a-f\d]{24}$/i.test(id)) return fail(res, 400, 'INVALID_INPUT')
    if (!await enableAccount(id)) return fail(res, 404, 'NOT_FOUND')
    res.sendStatus(204)
  })
  return router
}
