import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createLocalApp } from '../apps/api/src/local.ts'

// Run against a fresh, OS-assigned port so the developer's servers can stay up.
const server = createLocalApp().listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  async function get(path: string, type: RegExp) {
    const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(5000) })
    assert.equal(response.status, 200, path)
    assert.match(response.headers.get('content-type') ?? '', type)
    return response.text()
  }
  const html = await get('/plans', /text\/html/)
  assert.equal(await get('/', /text\/html/), html)
  assert.equal(await get('/websites/000000000000000000000000', /text\/html/), html)
  for (const path of ['/login', '/signup', '/forgot-password', '/reset-password', '/dashboard', '/admin', '/billing']) {
    assert.equal(await get(path, /text\/html/), html)
  }
  const bundle = html.match(/src="([^"]+\.js)"/)?.[1]
  assert(bundle, 'Run npm run build before the smoke test')
  await get(bundle, /javascript/)
  await get('/flowpilot.svg', /image\/svg/)
  const catalog = JSON.parse(await get('/api/v1/plans', /application\/json/))
  assert.deepEqual(catalog.data.map((plan: { name: string }) => plan.name), ['Free', 'Pro', 'Business'])
  console.log('Built web page, JavaScript bundle, logo and API verified.')
} finally {
  server.close()
}
