import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// A pre-verified local binary can be reused on Windows. Other platforms use the standard downloader.
const cached = fileURLToPath(new URL('../node_modules/.cache/flowpilot-db/mongod.exe', import.meta.url))
export const binary = {
  version: '8.0.40',
  systemBinary: process.env.MONGOMS_SYSTEM_BINARY ||
    (process.platform === 'win32' && existsSync(cached) ? cached : undefined),
}
