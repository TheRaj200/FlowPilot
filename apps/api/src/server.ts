import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import express from 'express'
import { z } from 'zod'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { createApp } from './app.ts'

const config = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//).optional(),
}).safeParse(process.env)

if (!config.success) {
  console.error('Check environment settings:', config.error.issues.map(issue => issue.path.join('.')))
  process.exit(1)
}

const { PORT, MONGODB_URI } = config.data
const app = createApp()
const web = fileURLToPath(new URL('../../web/dist/', import.meta.url))
if (existsSync(web)) {
  app.use(express.static(web))
  app.get('/plans', (_req, res) => res.sendFile('index.html', { root: web }))
}

if (MONGODB_URI) {
  connectDatabase(MONGODB_URI).catch(() => {
    console.error('MongoDB unavailable. Check MONGODB_URI and restart the API.')
  })
} else {
  console.info('MONGODB_URI is unset. Only public endpoints are available.')
}

const server = app.listen(PORT, '127.0.0.1', () => {
  console.info(`FlowPilot API listening at http://127.0.0.1:${PORT}/api/v1`)
})

function shutdown() {
  server.close(async () => {
    await disconnectDatabase()
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
