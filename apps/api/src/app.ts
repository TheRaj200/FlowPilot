import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import { plans } from '@flowpilot/shared/plans'
import { databaseReady } from '@flowpilot/database/connection'
import { accountRoutes, type AuthConfig } from './auth/router.ts'
import { websiteRoutes } from './websites/router.ts'
import { BusyAccount } from './account-write.ts'
import { billingRoutes, webhook } from './billing/router.ts'
import { BillingError, type Gateway } from './billing/gateway.ts'

export function createApp(isReady = databaseReady, auth?: AuthConfig, gateway?: Gateway) {
  const app = express()
  app.disable('x-powered-by')
  app.use(helmet({ contentSecurityPolicy: { directives: {
    upgradeInsecureRequests: null,
    ...(gateway?.provider === 'razorpay' ? {
      scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
      frameSrc: ["'self'", 'https://*.razorpay.com'],
      connectSrc: ["'self'", 'https://*.razorpay.com'],
      imgSrc: ["'self'", 'data:', 'https://*.razorpay.com'],
    } : {}),
  } } }))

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

  api.post('/webhooks/razorpay', express.raw({ type: 'application/json', limit: '128kb', inflate: false }),
    webhook(gateway, isReady))

  api.use(['/auth', '/admin', '/websites', '/billing'], (_req, res, next) => {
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
    api.use('/billing', billingRoutes(gateway))
  }

  app.use('/api/v1', api)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown API route.' } })
  })

  const onError: ErrorRequestHandler = (_error, _req, res, next) => {
    if (res.headersSent) return next(_error)
    if (_error instanceof BillingError) {
      res.status(_error.status).json({ error: { code: _error.message } })
      return
    }
    if (_error instanceof BusyAccount) {
      res.status(409).json({ error: { code: 'ACCOUNT_BUSY' } })
      return
    }
    if (['entity.parse.failed', 'entity.too.large', 'encoding.unsupported', 'charset.unsupported'].includes(_error.type)) {
      res.status(_error.status).json({ error: { code: 'INVALID_INPUT' } })
      return
    }
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Request failed.' } })
  }
  app.use(onError)
  return app
}
