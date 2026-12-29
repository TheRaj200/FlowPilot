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

let stopping = false
process.once('SIGTERM', () => { stopping = true })
process.once('SIGINT', () => { stopping = true })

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
  await disconnectDatabase()
}
