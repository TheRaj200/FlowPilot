import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { createApp } from './app.ts'

export function createLocalApp() {
  const app = createApp()
  const web = fileURLToPath(new URL('../../web/dist/', import.meta.url))
  if (existsSync(web)) {
    app.use(express.static(web))
    app.get('/plans', (_req, res) => res.sendFile('index.html', { root: web }))
  }
  return app
}
