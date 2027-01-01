import { setTimeout as wait } from 'node:timers/promises'
import robotsParser from 'robots-parser'
import { readPublic, websiteUrl, WebsiteError } from '@flowpilot/network/website'
import type { Sample } from '@flowpilot/shared/audits'
import { renderer, type Render } from './render.ts'
import { candidate, displayUrl, parsePage } from './html.ts'
import { scoreAudit } from './score.ts'
import { transient } from './retry.ts'

type Download = Awaited<ReturnType<typeof readPublic>>
const agent = 'FlowPilot'
const htmlLimit = 8 * 1024 * 1024
const downloadLimits = {
  home: htmlLimit,
  page: htmlLimit,
  map: 2 * 1024 * 1024,
  script: 4 * 1024 * 1024,
}
const html = /^(text\/html|application\/xhtml\+xml)(;|$)/i
const messages: Record<string, string> = {
  ROBOTS_BLOCKED: 'Blocked by robots.txt.',
  ROBOTS_UNAVAILABLE: 'Could not read the robots.txt policy. No pages were crawled.',
  ROBOTS_TEMPORARY: 'The robots.txt policy is temporarily unavailable.',
  ROBOTS_DELAY: 'The requested crawl delay exceeds the run time limit.',
  OUTSIDE_SITE: 'Redirect leaves the allowed site.',
  ALREADY_VISITED: 'Page already visited.',
  SITE_TIMEOUT: 'Request timed out.',
  SITE_UNREACHABLE: 'Website did not respond.',
  PUBLIC_SITE_REQUIRED: 'This address is not publicly accessible.',
  TOO_LARGE: 'The response exceeds the size limit.',
  INVALID_OR_LARGE_BODY: 'The response could not be decoded within the size limit.',
  REDIRECT_ERROR: 'Too many redirects.',
  HTML_REQUIRED: 'No HTML page was returned.',
  DOMAIN_NOT_FOUND: 'Domain not found.',
  DNS_UNAVAILABLE: 'DNS lookup failed.',
  RATE_LIMITED: 'The website asked the crawler to slow down.',
  AUDIT_TIMEOUT: 'Audit time limit reached.',
}

export function reason(error: unknown) {
  if (!(error instanceof WebsiteError)) return 'Could not process the page.'
  if (/^HTTP_\d{3}$/.test(error.code)) return 'HTTP ' + error.code.slice(5)
  return messages[error.code] ?? 'Could not access this address.'
}

function sample(url: URL, result: Download): Sample {
  const { status } = result
  return { url: displayUrl(url), status, reason: status >= 200 && status < 300 ? null : 'HTTP ' + status }
}

const sameHost = (a: URL, b: URL) =>
  a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '') &&
  (a.protocol === 'http:' || b.protocol === 'https:')

export async function crawl(input: string, download = readPublic, spacingMs = 400, render?: Render) {
  const browser = renderer()
  try {
    return await inspect(input, download, spacingMs, render ?? browser.render)
  } finally {
    await browser.close()
  }
}

async function inspect(input: string, download: typeof readPublic, spacingMs: number, render: Render) {
  const submitted = websiteUrl(input)
  const start = new URL('/', submitted)
  const deadline = Date.now() + 75_000
  const policies = new Map<string, { rules: ReturnType<typeof robotsParser>; info: Sample }>()
  const visited = new Set<string>()
  let lastRequest = 0
  let stopped = false

  async function pace(signal: AbortSignal, delay = spacingMs) {
    if (stopped) throw new WebsiteError('RATE_LIMITED')
    if (delay > 10_000) throw new WebsiteError('ROBOTS_DELAY')
    const ms = Math.max(0, lastRequest + delay - Date.now())
    if (Date.now() + ms >= deadline) throw new WebsiteError('AUDIT_TIMEOUT')
    if (ms) await wait(ms, undefined, { signal })
    signal.throwIfAborted()
    lastRequest = Date.now()
  }

  async function policy(url: URL) {
    const existing = policies.get(url.origin)
    if (existing) return existing
    const file = new URL('/robots.txt', url)
    const result = await download(file.href, {
      maxBytes: 512 * 1024,
      before: async (next, signal) => {
        if (!sameHost(file, next)) throw new WebsiteError('OUTSIDE_SITE')
        await pace(signal)
      },
    }).catch(error => {
      throw new WebsiteError(transient(error) ? 'ROBOTS_TEMPORARY' : 'ROBOTS_UNAVAILABLE')
    })
    const missing = result.status === 404 || result.status === 410
    const htmlFallback = result.status === 200 && html.test(result.type ?? '')
    if (!missing && !htmlFallback && result.status !== 200) {
      const temporary = transient(new WebsiteError('HTTP_' + result.status))
      throw new WebsiteError(temporary ? 'ROBOTS_TEMPORARY' : 'ROBOTS_UNAVAILABLE', result.retryAfter)
    }
    const rules = robotsParser(file.href, missing || htmlFallback ? '' : result.body?.toString('utf8') ?? '')
    const info = htmlFallback ? { url: displayUrl(file), status: result.status, reason: 'Returned HTML instead of robots.txt.' } : sample(file, result)
    const entry = { rules, info }
    policies.set(url.origin, entry)
    return entry
  }

  async function read(url: URL, kind: keyof typeof downloadLimits) {
    const result = await download(url.href, {
      maxBytes: downloadLimits[kind],
      before: async (next, signal) => {
        if (kind === 'home' ? !sameHost(start, next) : next.origin !== url.origin) throw new WebsiteError('OUTSIDE_SITE')
        if (kind === 'script' && !/\.m?js$/i.test(next.pathname)) throw new WebsiteError('OUTSIDE_SITE')
        if (kind !== 'map' && visited.has(displayUrl(next))) throw new WebsiteError('ALREADY_VISITED')
        const { rules } = await policy(next)
        if (rules.isAllowed(next.href, agent) !== true) throw new WebsiteError('ROBOTS_BLOCKED')
        const interval = (rules.getCrawlDelay(agent) ?? 0) * 1000
        await pace(signal, Math.max(interval, spacingMs))
      },
    })
    if (result.status === 429) stopped = true
    return result
  }

  const home = await read(start, 'home')
  if (home.status < 200 || home.status >= 300) throw new WebsiteError('HTTP_' + home.status, home.retryAfter)
  if (!home.body?.length || !html.test(home.type ?? '')) throw new WebsiteError('HTML_REQUIRED')
  async function measure(file: Download, body: Buffer) {
    const raw = parsePage(file.url, body, file.status, file.responseMs)
    if (!raw.shell || stopped || Date.now() > deadline - 3000) return raw
    try {
      const dom = await render(file.url, body, async url => {
        if (url.origin !== file.url.origin || url.username || url.password || url.href.length > 2048) return undefined
        const asset = await read(url, 'script')
        if (asset.status === 200 && /^(?:text|application)\/(?:x-)?(?:java|ecma)script\b/i.test(asset.type ?? '')) return asset.body
        return undefined
      })
      if (!dom) return raw
      const result = parsePage(file.url, dom, file.status, file.responseMs, true)
      const count = (values: number[]) => values.reduce((n, v) => n + v, 0)
      if (result.links.length <= raw.links.length && result.facts.images <= raw.facts.images &&
        count(result.facts.headings) <= count(raw.facts.headings) &&
        (result.facts.metadata?.inputs ?? 0) <= (raw.facts.metadata?.inputs ?? 0) &&
        (result.facts.metadata?.buttons ?? 0) <= (raw.facts.metadata?.buttons ?? 0)) return raw
      result.facts.bytes = body.length
      result.facts.source = 'rendered'
      return result
    } catch {
      return raw
    }
  }
  const { facts, links: candidates } = await measure(home, home.body)
  const pages = [facts]
  visited.add(facts.url)
  const { info: robots, rules } = await policy(home.url)

  const listed = new Set<string>()
  async function sitemapCheck(map: URL): Promise<Sample> {
    try {
      const result = await read(map, 'map')
      const check = sample(map, result)
      if (!check.reason && !/<(?:[\w.-]+:)?(?:urlset|sitemapindex)(?:\s|>)/i.test(result.body?.toString('utf8') ?? '')) {
        check.reason = 'No sitemap XML detected.'
      }
      if (!check.reason) {
        const xml = result.body?.toString('utf8') ?? ''
        if (/<(?:[\w.-]+:)?urlset(?:\s|>)/i.test(xml)) {
          for (const tag of xml.matchAll(/<(?:[\w.-]+:)?loc\b[^>]*>\s*([^<]{1,2048})<\/(?:[\w.-]+:)?loc>/gi)) {
            const address = URL.parse(tag[1].trim().replaceAll('&amp;', '&'))
            if (address?.origin === home.url.origin && !address.username && !address.password && !address.search) {
              listed.add(displayUrl(address))
              if (listed.size >= 5000) break
            }
          }
        }
      }
      return check
    } catch (error) {
      return { url: displayUrl(map), status: null, reason: reason(error) }
    }
  }

  const standard = new URL('/sitemap.xml', home.url)
  let sitemap = await sitemapCheck(standard)
  const declared = rules.getSitemaps().map(s => URL.parse(s, home.url))
    .find(url => url && url.origin === home.url.origin && url.pathname !== standard.pathname)
  if (sitemap.reason && declared && !stopped) sitemap = await sitemapCheck(declared)

  const links: Sample[] = []
  if (submitted.pathname !== '/' && submitted.pathname !== home.url.pathname) {
    candidates.unshift(new URL(submitted.pathname, home.url.origin).href)
  }
  const paths = new Map<string, { href: string; sitemap: boolean }>()
  function add(href: string, sitemap: boolean) {
    const key = href.replace(/\/$/, '')
    if (!paths.has(key)) paths.set(key, { href, sitemap })
  }
  for (const href of candidates) add(href, false)
  for (const address of listed) {
    if (paths.size >= 25) break
    const href = candidate(address, home.url)
    if (href) add(href, true)
  }
  let fromSitemap = 0
  for (const { href, sitemap: discovered } of paths.values()) {
    if (links.length >= 5 || stopped || Date.now() >= deadline) break
    const url = new URL(href)
    if (url.origin !== home.url.origin || visited.has(displayUrl(url))) continue
    if (discovered) fromSitemap++
    try {
      const result = await read(url, 'page')
      const check = sample(url, result)
      if (!check.reason && result.body?.length && html.test(result.type ?? '')) {
        const page = (await measure(result, result.body)).facts
        pages.push(page)
        visited.add(page.url)
      } else if (!check.reason) {
        check.reason = 'Not an HTML page.'
      }
      links.push(check)
    } catch (error) {
      links.push({ url: displayUrl(url), status: null, reason: reason(error) })
    }
  }
  const limited = pages.some(page => page.source === 'limited') || stopped ||
    links.some(link => link.status === null || [401, 403, 429].includes(link.status)) ||
    links.length < Math.min(paths.size, 5)
  return scoreAudit({ pages, links, robots, sitemap, coverage: {
    sitemapUrls: listed.size, discoveredPaths: paths.size, fromSitemap, limited,
  } })
}
