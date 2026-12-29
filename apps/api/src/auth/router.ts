import express, { type Response } from 'express'
import { parse } from 'cookie'
import { rateLimit } from 'express-rate-limit'
import { User } from '@flowpilot/database/accounts'
import { credentials, forgotInput, resetInput } from '@flowpilot/shared/accounts'
import { authenticate, changePassword, disableAccount, register, requestReset, type SendReset } from './accounts.ts'
import { accessSeconds, createSessions, publicAccount } from './sessions.ts'

export type AuthConfig = {
  secret: string
  origin: string
  sendReset?: SendReset
}

function fail(res: Response, status: number, code: string) {
  res.status(status).json({ error: { code } })
}

export function accountRoutes(config: AuthConfig) {
  const router = express.Router()
  const local = process.env.NODE_ENV !== 'production' && ['127.0.0.1', 'localhost'].includes(new URL(config.origin).hostname)
  const sessions = createSessions(new TextEncoder().encode(config.secret), local)
  const options = { httpOnly: true, sameSite: 'lax' as const, secure: config.origin.startsWith('https:') }
  const access = { ...options, path: '/api/v1' }
  const refresh = { ...options, path: '/api/v1/auth' }
  const limit = rateLimit({
    limit: 20, windowMs: 15 * 60_000, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'RATE_LIMIT' } },
  })

  function setSession(res: Response, pair: Awaited<ReturnType<typeof sessions.start>>) {
    res.cookie('fp_access', pair.access, { ...access, maxAge: accessSeconds * 1000 })
    res.cookie('fp_refresh', pair.refresh, { ...refresh, expires: pair.expiresAt })
    res.json({ data: pair.account })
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
      if (!req.is('application/json')) return fail(res, 415, 'JSON_REQUIRED')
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

  router.post('/auth/forgot', limit, async (req, res) => {
    if (!config.sendReset) return fail(res, 503, 'MAIL_UNAVAILABLE')
    const input = forgotInput.safeParse(req.body)
    if (!input.success) return fail(res, 400, 'INVALID_INPUT')
    await requestReset(input.data.email, config.sendReset)
    res.sendStatus(202)
  })

  router.post('/auth/reset', limit, async (req, res) => {
    const input = resetInput.safeParse(req.body)
    if (!input.success) return fail(res, 400, 'INVALID_INPUT')
    if (!await changePassword(input.data.token, input.data.password)) return fail(res, 400, 'INVALID_RESET')
    res.sendStatus(204)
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

  router.get('/admin/users', async (_req, res) => {
    const users = await User.find().sort({ createdAt: -1 })
    res.json({ data: users.map(user => ({ ...publicAccount(user), disabled: Boolean(user.disabledAt) })) })
  })

  router.post('/admin/users/:id/disable', async (req, res) => {
    const id = req.params.id
    if (!/^[a-f\d]{24}$/i.test(id)) return fail(res, 400, 'INVALID_INPUT')
    if (res.locals.actor.id === id.toLowerCase()) return fail(res, 403, 'FORBIDDEN')
    if (!await disableAccount(id)) return fail(res, 404, 'NOT_FOUND')
    res.sendStatus(204)
  })
  return router
}
