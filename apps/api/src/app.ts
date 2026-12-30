import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import { defaults } from '@flowpilot/shared/billing'
import { adminPlans, catalog } from './billing/catalog.ts'
import { databaseReady } from '@flowpilot/database/connection'
import { accountRoutes, type AuthConfig } from './auth/router.ts'
import { websiteRoutes } from './websites/router.ts'
import { BusyAccount } from './account-write.ts'
import { billingRoutes, webhook } from './billing/router.ts'
import { BillingError, type Gateway } from './billing/gateway.ts'

export function createApp(isReady = databaseReady, auth?: AuthConfig, gateway?: Gateway) {
  const app = express()
  app.disable('x-powered-by')
  if (auth && !['127.0.0.1', 'localhost'].includes(new URL(auth.origin).hostname)) app.set('trust proxy', 1)
  app.use(helmet({
    crossOriginOpenerPolicy: { policy: gateway?.provider === 'razorpay' ? 'same-origin-allow-popups' : 'same-origin' },
    contentSecurityPolicy: { directives: {
    upgradeInsecureRequests: null,
    ...(gateway?.provider === 'razorpay' ? {
      scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
      formAction: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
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

  api.get('/plans', async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    if (auth && !isReady()) return void res.status(503).json({ error: { code: 'ACCOUNTS_UNAVAILABLE' } })
    res.json({ data: databaseReady() ? await catalog() : defaults })
  })

  api.post('/webhooks/razorpay', express.raw({ type: 'application/json', limit: '128kb', inflate: false }),
    webhook(gateway, isReady, auth?.sendPurchase))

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
    api.use('/admin/plans', adminPlans())
    api.use('/websites', websiteRoutes())
    api.use('/billing', billingRoutes(gateway, auth.sendPurchase))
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
