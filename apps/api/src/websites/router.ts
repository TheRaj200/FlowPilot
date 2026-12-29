import { Router, type ErrorRequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { WebsiteError } from '@flowpilot/network/website'
import { createWebsite, changeWebsite } from '@flowpilot/shared/websites'
import { addSite, listSites, SiteConflict, updateSite } from './service.ts'

export function websiteRoutes() {
  const router = Router()
  const writes = rateLimit({
    limit: 30, windowMs: 60_000, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.actor.id,
    message: { error: { code: 'WEBSITE_RATE_LIMIT' } },
  })

  router.get('/', async (_req, res) => {
    res.json({ data: await listSites(res.locals.actor) })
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
