import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'

const entry = fileURLToPath(new URL('./src/vercel.ts', import.meta.url))
const outFile = fileURLToPath(new URL('../../api/_app.mjs', import.meta.url))

const bundle = await rolldown({
  input: entry,
  platform: 'node',
  external(id) {
    if (id.startsWith('node:')) return true
    if (id.startsWith('.') || id.startsWith('/') || /^[a-zA-Z]:/.test(id) || id.startsWith('file:')) return false
    return !id.startsWith('@flowpilot/')
  },
})

try {
  await bundle.write({
    file: outFile,
    format: 'esm',
    codeSplitting: false,
  })
} finally {
  await bundle.close()
}
