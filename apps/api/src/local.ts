import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { createApp } from './app.ts'
import type { AuthConfig } from './auth/router.ts'
import type { Gateway } from './billing/gateway.ts'

export function createLocalApp(auth?: AuthConfig, gateway?: Gateway) {
  const app = createApp(undefined, auth, gateway)
  const web = fileURLToPath(new URL('../../web/dist/', import.meta.url))
  if (existsSync(web)) {
    app.use(express.static(web))
    app.get(['/plans', '/login', '/signup', '/forgot-password', '/reset-password', '/dashboard', '/admin', '/billing', '/websites/:websiteId'],
      (_req, res) => res.sendFile('index.html', { root: web }))
  }
  return app
}
