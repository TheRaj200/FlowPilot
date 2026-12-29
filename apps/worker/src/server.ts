import { setTimeout as wait } from 'node:timers/promises'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { processOne } from './runner.ts'

const uri = process.env.MONGODB_URI
if (!uri) {
  console.log('Audit worker requires MONGODB_URI.')
  process.exit(0)
}

let stopping = false
process.once('SIGTERM', () => { stopping = true })
process.once('SIGINT', () => { stopping = true })
try {
  await connectDatabase(uri)
  console.log('Audit worker ready for queued websites.')
  while (!stopping) {
    try {
      if (!await processOne()) await wait(2000)
    } catch {
      console.error('Audit storage unavailable. Retrying in 5 seconds.')
      await wait(5000)
    }
  }
} catch {
  console.error('Audit worker could not connect. Check MONGODB_URI.')
  process.exitCode = 1
} finally {
  await disconnectDatabase()
}
