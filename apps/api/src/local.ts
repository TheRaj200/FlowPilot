import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { createApp } from './app.ts'
import type { AuthConfig } from './auth/router.ts'

export function createLocalApp(auth?: AuthConfig) {
  const app = createApp(undefined, auth)
  const web = fileURLToPath(new URL('../../web/dist/', import.meta.url))
  if (existsSync(web)) {
    app.use(express.static(web))
    app.get(['/plans', '/login', '/signup', '/forgot-password', '/reset-password', '/dashboard', '/admin'],
      (_req, res) => res.sendFile('index.html', { root: web }))
  }
  return app
}
