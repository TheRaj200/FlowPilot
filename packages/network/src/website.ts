import { lookup } from 'node:dns/promises'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'

export class WebsiteError extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

export function websiteUrl(value: string): URL {
  const input = value.trim()
  if (!input || input.length > 2048 || /[\s\\]/.test(input) || /^[/?#]/.test(input)) {
    throw new WebsiteError('INVALID_URL')
  }
  const absolute = /^[a-z][a-z\d+.-]*:/i.test(input) ? input : 'https://' + input
  if (!/^https?:\/\/[^/]/i.test(absolute)) throw new WebsiteError('INVALID_URL')
  const url = URL.parse(absolute)
  if (!url || url.username || url.password || url.port || url.href.length > 2048) {
    throw new WebsiteError('INVALID_URL')
  }
  url.hostname = url.hostname.replace(/\.$/, '')
  const host = url.hostname
  if (isIP(host) || host.startsWith('[') || /(^|\.)(localhost|local|internal|home|lan|onion)$/.test(host)) {
    throw new WebsiteError('PUBLIC_SITE_REQUIRED')
  }
  if (host.length > 253 || !host.includes('.') ||
      host.split('.').some(label => !/^[a-z\d]([a-z\d-]{0,61}[a-z\d])?$/.test(label))) {
    throw new WebsiteError('INVALID_URL')
  }
  url.hash = ''
  return url
}

type Address = { address: string; family: number }
type Reply = { status: number; location?: string; type?: string }
type Transport = {
  resolve: (hostname: string) => Promise<Address[]>
  request: (url: URL, address: Address, signal: AbortSignal) => Promise<Reply>
}

function isPublic({ address }: Address) {
  const parsed = ipaddr.parse(address)
  if (parsed.range() !== 'unicast') return false
  return parsed.kind() === 'ipv4' || parsed.match(ipaddr.parse('2000::'), 3)
}

const network: Transport = {
  resolve: host => lookup(host, { all: true }),
  request: (url, target, signal) => new Promise((resolve, reject) => {
    const get = url.protocol === 'https:' ? httpsGet : httpGet
    // Keep the original Host and TLS identity while connecting only to the checked address.
    const req = get(url, {
      signal, agent: false, family: target.family,
      lookup: (_host, _options, done) => done(null, target.address, target.family),
      maxHeaderSize: 32_768,
      headers: { 'User-Agent': 'FlowPilot/1.0 (website verification)', Accept: 'text/html,application/xhtml+xml' },
    }, res => {
      resolve({ status: res.statusCode ?? 0, location: res.headers.location, type: res.headers['content-type'] })
      // Verification only needs the response headers. The worker will fetch the body later.
      res.destroy()
    })
    req.on('error', reject)
  }),
}

async function follow(start: URL, transport: Transport, signal: AbortSignal) {
  let url = start
  const visited = new Set<string>()
  for (let hop = 0; hop <= 4; hop++) {
    if (visited.has(url.href)) throw new WebsiteError('REDIRECT_ERROR')
    visited.add(url.href)
    const addresses = await transport.resolve(url.hostname).catch(error => {
      throw new WebsiteError(error.code === 'ENOTFOUND' ? 'DOMAIN_NOT_FOUND' : 'DNS_UNAVAILABLE')
    })
    signal.throwIfAborted()
    if (!addresses.length) throw new WebsiteError('DOMAIN_NOT_FOUND')
    if (!addresses.every(isPublic)) throw new WebsiteError('PUBLIC_SITE_REQUIRED')
    const target = addresses.find(a => a.family === 4) ?? addresses[0]
    const response = await transport.request(url, target, signal)
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const next = response.location && URL.parse(response.location, url)
      if (!next) throw new WebsiteError('REDIRECT_ERROR')
      url = websiteUrl(next.href)
      continue
    }
    if (response.status === 401 || response.status === 403) throw new WebsiteError('SITE_BLOCKED')
    if (response.status < 200 || response.status >= 300) throw new WebsiteError('SITE_UNREACHABLE')
    if (!/^(text\/html|application\/xhtml\+xml)(;|$)/i.test(response.type ?? '')) {
      throw new WebsiteError('HTML_REQUIRED')
    }
    return
  }
  throw new WebsiteError('REDIRECT_ERROR')
}

export async function verifyWebsite(input: string, transport = network, timeoutMs = 8000) {
  const url = websiteUrl(input)
  const signal = AbortSignal.timeout(timeoutMs)
  const deadline = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new WebsiteError('SITE_TIMEOUT')), { once: true })
  })
  try {
    await Promise.race([follow(url, transport, signal), deadline])
  } catch (error) {
    if (error instanceof WebsiteError) throw error
    throw new WebsiteError(signal.aborted ? 'SITE_TIMEOUT' : 'SITE_UNREACHABLE')
  }
}
