import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import { plans } from '@flowpilot/shared/plans'
import { databaseReady } from '@flowpilot/database/connection'
import { accountRoutes, type AuthConfig } from './auth/router.ts'
import { websiteRoutes } from './websites/router.ts'

export function createApp(isReady = databaseReady, auth?: AuthConfig) {
  const app = express()
  app.disable('x-powered-by')
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }))

  const api = express.Router()
  api.get('/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  api.get('/ready', (_req, res) => {
    const ready = isReady()
    res.set('Cache-Control', 'no-store')
    res.status(ready ? 200 : 503).json({ database: ready ? 'connected' : 'unavailable' })
  })

  api.get('/plans', (_req, res) => {
    res.json({ data: plans })
  })

  api.use(['/auth', '/admin', '/websites'], (_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!auth || !isReady()) {
      res.status(503).json({ error: { code: 'ACCOUNTS_UNAVAILABLE' } })
      return
    }
    next()
  })
  if (auth) {
    api.use(accountRoutes(auth))
    api.use('/websites', websiteRoutes())
  }

  app.use('/api/v1', api)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown API route.' } })
  })

  const onError: ErrorRequestHandler = (_error, _req, res, next) => {
    if (res.headersSent) return next(_error)
    if (_error.type === 'entity.parse.failed' || _error.type === 'entity.too.large') {
      res.status(_error.status).json({ error: { code: 'INVALID_INPUT' } })
      return
    }
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Request failed.' } })
  }
  app.use(onError)
  return app
}
