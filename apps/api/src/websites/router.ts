import { Router, type ErrorRequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { WebsiteError } from '@flowpilot/network/website'
import { createWebsite, changeWebsite } from '@flowpilot/shared/websites'
import { addSite, listSites, removeSite, SiteConflict, updateSite } from './service.ts'
import { detail, history, requestRun, requestSuggestions } from './reports.ts'

export function websiteRoutes() {
  const router = Router()
  const writes = rateLimit({
    limit: 30, windowMs: 60_000, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.actor.id,
    message: { error: { code: 'WEBSITE_RATE_LIMIT' } },
  })

  router.get('/', async (req, res) => {
    const paged = 'page' in req.query || 'limit' in req.query || 'q' in req.query
    if (!paged) {
      res.json(await listSites(res.locals.actor))
      return
    }
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1)
    const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit ?? '10'), 10) || 10))
    const q = typeof req.query.q === 'string' ? req.query.q : undefined
    res.json(await listSites(res.locals.actor, { page, limit, q }))
  })

  router.get('/:id/runs', async (req, res) => {
    res.json({ data: await history(res.locals.actor.id, req.params.id, req.query.before) })
  })

  router.get('/:id/runs/:runId', async (req, res) => {
    res.json({ data: await detail(res.locals.actor, req.params.id, req.params.runId) })
  })

  const aiRequests = rateLimit({
    limit: 5, windowMs: 15 * 60_000, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.actor.id,
    message: { error: { code: 'AI_RATE_LIMIT' } },
  })
  router.post('/:id/runs/:runId/suggestions', aiRequests, async (req, res) => {
    const data = await requestSuggestions(res.locals.actor.id, req.params.id, req.params.runId)
    res.status(202).json({ data })
  })

  router.post('/:id/runs', writes, async (req, res) => {
    res.status(202).json({ data: await requestRun(res.locals.actor.id, req.params.id) })
  })

  router.post('/', writes, async (req, res) => {
    const input = createWebsite.safeParse(req.body)
    if (!input.success) {
      res.status(400).json({ error: { code: 'INVALID_SITE' } })
      return
    }
    const data = await addSite(res.locals.actor, input.data)
    res.status(201).json({ data })
  })

  router.patch('/:id', writes, async (req, res) => {
    const input = changeWebsite.safeParse(req.body)
    const id = req.params.id
    if (!input.success || typeof id !== 'string' || !/^[\da-f]{24}$/i.test(id)) {
      res.status(400).json({ error: { code: 'INVALID_SITE' } })
      return
    }
    res.json({ data: await updateSite(res.locals.actor, id, input.data) })
  })

  router.delete('/:id', writes, async (req, res) => {
    const id = req.params.id
    if (typeof id !== 'string' || !/^[\da-f]{24}$/i.test(id)) {
      res.status(400).json({ error: { code: 'INVALID_SITE' } })
      return
    }
    res.json({ data: await removeSite(res.locals.actor, id) })
  })

  const onError: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof WebsiteError) {
      res.status(422).json({ error: { code: error.code } })
    } else if (error instanceof SiteConflict) {
      res.status(error.status).json({ error: { code: error.message } })
    } else {
      next(error)
    }
  }
  router.use(onError)
  return router
}
