import { existsSync } from 'node:fs'
import { chromium, type Browser } from 'playwright-core'

type Script = (url: URL) => Promise<Buffer | undefined>
export type Render = (url: URL, body: Buffer, script: Script) => Promise<Buffer | null>

// Each document gets an isolated offline browser context. Only the crawler transport
// can supply bytes, including same-origin JS bundles. Never let Chrome fetch a URL.
export function renderer() {
  let browser: Promise<Browser> | undefined
  const cache = new Map<string, Promise<Buffer | undefined>>()
  let budget = 8 * 1024 * 1024
  let queue = Promise.resolve()
  function launch() {
    const executablePath = process.env.FLOWPILOT_CHROME_PATH
    const channel = executablePath || existsSync(chromium.executablePath()) ? undefined : 'chrome'
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|TEMP|TMP|SYSTEMROOT|WINDIR|LOCALAPPDATA|PROGRAMFILES|HOME|LANG|LD_LIBRARY_PATH)$/i.test(key))) as Record<string, string>
    return chromium.launch({
      headless: true, executablePath, channel, env, chromiumSandbox: true, timeout: 7500,
      args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-extensions',
        '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run'],
    })
  }
  const render: Render = async (url, body, script) => {
    if (process.env.FLOWPILOT_RENDER === 'off') return null
    const engine = await (browser ??= launch())
    const context = await engine.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: false,
      userAgent: 'FlowPilot/1.0 (website audit)', viewport: { width: 1440, height: 900 } })
    let closed = false
    const timeout = setTimeout(() => { void context.close().catch(() => {}) }, 13500)
    try {
      await context.routeWebSocket('**/*', socket => socket.close())
      const page = await context.newPage()
      context.on('page', other => { if (other !== page) void other.close().catch(() => {}) })
      let initial = true
      await context.route('**/*', async route => {
        try {
          const request = route.request()
          const target = new URL(request.url())
          if (initial && request.resourceType() === 'document' && target.href === url.href) {
            initial = false
            await route.fulfill({ body, contentType: 'text/html; charset=utf-8', headers: {
              'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'self'; form-action 'none'; frame-src 'none'; worker-src 'none'; connect-src 'none'",
              'X-DNS-Prefetch-Control': 'off',
            } })
            return
          }
          if (request.resourceType() !== 'script' || request.method() !== 'GET' || target.origin !== url.origin ||
              target.username || target.password || !/\.m?js$/i.test(target.pathname)) return await route.abort()
          if (!cache.has(target.href) && cache.size < 14) {
            const data = queue.then(async () => {
              if (closed || budget <= 0) return
              const bytes = await script(target).catch(() => undefined)
              if (!bytes || (budget -= bytes.length) < 0) return
              return bytes
            })
            cache.set(target.href, data)
            queue = data.then(() => {})
          }
          const js = await cache.get(target.href)
          if (js) await route.fulfill({ body: js, contentType: 'application/javascript' })
          else await route.abort()
        } catch {
          await route.abort().catch(() => {})
        }
      })
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 11000 })
      // Lazy route bundles can start after DOMContentLoaded. Wait for the DOM
      // to settle, bounded even when a site continuously animates or polls.
      let previousSize = 0
      let stable = 0
      for (let i = 0; i < 10; i++) {
        await page.waitForTimeout(300)
        const size = await page.locator('body').evaluate(node => node.getElementsByTagName('*').length, undefined, { timeout: 800 })
        stable = size === previousSize ? stable + 1 : 0
        previousSize = size
        if (stable >= 2 && i >= 2 && size >= 120) break
      }
      if (page.url() !== url.href) return null
      const content = await page.content()
      return content.length > 3_000_000 ? null : Buffer.from(content)
    } finally {
      closed = true
      clearTimeout(timeout)
      await context.close().catch(() => {})
      await queue
    }
  }
  return { render, close: async () => { await browser?.then(b => b.close()).catch(() => {}) } }
}
