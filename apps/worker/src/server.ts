import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { processOne } from './runner.ts'
import { enqueueDue } from './queue.ts'
import { gemini } from './ai/gemini.ts'
import { processSuggestions } from './ai/runner.ts'

const uri = process.env.MONGODB_URI
if (!uri) {
  console.log('Audit worker requires MONGODB_URI.')
  process.exit(0)
}

const port = Number(process.env.PORT)
// Render Web Services require an open port; local CLI workers leave PORT unset.
const health = Number.isInteger(port) && port > 0 && port <= 65535
  ? createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"status":"ok"}')
  }).listen(port, '0.0.0.0')
  : null

let stopping = false
const stop = () => {
  stopping = true
  health?.close()
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)

async function poll(task: () => Promise<boolean | void>, interval: number, name: string) {
  while (!stopping) {
    try {
      if (!await task() && !stopping) await wait(interval)
    } catch {
      console.error(name + ' cycle failed. Retrying in 5 seconds.')
      await wait(5000)
    }
  }
}

try {
  await connectDatabase(uri)
  const advisor = gemini(process.env.FLOWPILOT_GEMINI_API_KEY)
  console.log('Audit scheduler and worker ready. AI', process.env.FLOWPILOT_GEMINI_API_KEY ? advisor.model : 'unconfigured')
  // Long downloads should never stop the scheduler from queueing another site's audit.
  await Promise.all([
    poll(enqueueDue, 5000, 'Scheduler'),
    poll(processOne, 2000, 'Worker'),
    poll(() => processSuggestions(advisor), 2500, 'Suggestions'),
  ])
} catch {
  console.error('Audit worker could not connect. Check MONGODB_URI.')
  process.exitCode = 1
} finally {
  health?.close()
  await disconnectDatabase()
}
