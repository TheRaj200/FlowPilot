import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { MongoBinary } from 'mongodb-memory-server-core'
import { binary } from './mongo.ts'

if (!existsSync('.env')) {
  const config = readFileSync('.env.example', 'utf8')
    .replace('AUTH_SECRET=', 'AUTH_SECRET=' + randomBytes(48).toString('hex'))
  writeFileSync('.env', config, { flag: 'wx', mode: 0o600 })
  console.log('Created .env for local development.')
}

const executable = await MongoBinary.getPath(binary)
mkdirSync('.local/mongo', { recursive: true })
const server = spawn(executable, [
  '--bind_ip', '127.0.0.1', '--port', '27027', '--dbpath', '.local/mongo',
  '--logpath', '.local/mongod.log', '--logappend',
], { stdio: 'inherit' })
server.on('spawn', () => console.log('Starting local MongoDB on 127.0.0.1:27027. Keep this terminal open.'))
server.on('exit', code => {
  if (code) console.error('MongoDB stopped. Check .local/mongod.log.')
  process.exitCode = code ?? 0
})
