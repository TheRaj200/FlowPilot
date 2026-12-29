import { lookup } from 'node:dns/promises'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import { isIP } from 'node:net'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import type { IncomingMessage } from 'node:http'
import ipaddr from 'ipaddr.js'

export class WebsiteError extends Error {
  code: string
  retryAfter?: string
  constructor(code: string, retryAfter?: string) {
    super(code)
    this.code = code
    this.retryAfter = retryAfter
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
type Reply = { status: number; location?: string; type?: string; body?: Buffer; retryAfter?: string }
type Transport = {
  resolve: (hostname: string) => Promise<Address[]>
  request: (url: URL, address: Address, signal: AbortSignal, maxBytes?: number) => Promise<Reply>
}

const globalIPv6 = ipaddr.IPv6.parse('2000::')

function isPublic({ address }: Address) {
  const parsed = ipaddr.parse(address)
  if (parsed instanceof ipaddr.IPv4) return parsed.range() === 'unicast'
  // Allow RFC 6052 NAT64 (64:ff9b::/96) only when its embedded IPv4 is public unicast.
  if (parsed.range() === 'rfc6052') {
    const [, , , , , , hi, lo] = parsed.parts
    return new ipaddr.IPv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]).range() === 'unicast'
  }
  return parsed.range() === 'unicast' && parsed.match(globalIPv6, 3)
}

export async function readBody(res: IncomingMessage, maxBytes: number) {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of res) {
    length += chunk.length
    if (length > maxBytes) throw new WebsiteError('TOO_LARGE')
    chunks.push(chunk)
  }
  const buffer = Buffer.concat(chunks)
  const options = { maxOutputLength: maxBytes }
  try {
    switch (res.headers['content-encoding']?.toLowerCase()) {
      case 'gzip': return gunzipSync(buffer, options)
      case 'br': return brotliDecompressSync(buffer, options)
      case 'deflate': return inflateSync(buffer, options)
      case 'identity': case undefined: return buffer
      default: throw new WebsiteError('UNSUPPORTED_ENCODING')
    }
  } catch (error) {
    if (error instanceof WebsiteError) throw error
    throw new WebsiteError('INVALID_OR_LARGE_BODY')
  }
}

const network: Transport = {
  resolve: host => lookup(host, { all: true }),
  request: (url, target, signal, maxBytes) => new Promise((resolve, reject) => {
    const get = url.protocol === 'https:' ? httpsGet : httpGet
    // Keep the original Host and TLS identity while connecting only to the checked address.
    const req = get(url, {
      signal, agent: false, family: target.family,
      lookup: (_host, _options, done) => done(null, target.address, target.family),
      maxHeaderSize: 32_768,
      headers: {
        'User-Agent': maxBytes ? 'FlowPilot/1.0 (website audit)' : 'FlowPilot/1.0 (website verification)',
        Accept: maxBytes ? 'text/html,application/xhtml+xml,text/plain,application/xml,text/xml' : 'text/html,application/xhtml+xml',
        'Accept-Encoding': 'identity',
      },
    }, res => {
      const reply = { status: res.statusCode ?? 0, location: res.headers.location,
        type: res.headers['content-type'], retryAfter: res.headers['retry-after'] }
      if (!maxBytes || reply.status < 200 || reply.status >= 300) {
        resolve(reply)
        res.destroy()
        return
      }
      readBody(res, maxBytes).then(body => resolve({ ...reply, body }), reject)
    })
    req.on('error', reject)
  }),
}

type ReadOptions = {
  maxBytes?: number
  before?: (url: URL, signal: AbortSignal) => Promise<void>
}

async function follow(start: URL, transport: Transport, signal: AbortSignal, options: ReadOptions) {
  let url = start
  let elapsed = 0
  const visited = new Set<string>()
  for (let hop = 0; hop <= 4; hop++) {
    if (visited.has(url.href)) throw new WebsiteError('REDIRECT_ERROR')
    visited.add(url.href)
    await options.before?.(url, signal)
    signal.throwIfAborted()
    const started = performance.now()
    const addresses = await transport.resolve(url.hostname).catch(error => {
      throw new WebsiteError(error.code === 'ENOTFOUND' ? 'DOMAIN_NOT_FOUND' : 'DNS_UNAVAILABLE')
    })
    signal.throwIfAborted()
    if (!addresses.length) throw new WebsiteError('DOMAIN_NOT_FOUND')
    if (!addresses.every(isPublic)) throw new WebsiteError('PUBLIC_SITE_REQUIRED')
    const target = addresses.find(a => a.family === 4) ?? addresses[0]
    const response = await transport.request(url, target, signal, options.maxBytes)
    elapsed += performance.now() - started
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const next = response.location && URL.parse(response.location, url)
      if (!next) throw new WebsiteError('REDIRECT_ERROR')
      url = websiteUrl(next.href)
      continue
    }
    return { ...response, url, responseMs: Math.round(elapsed) }
  }
  throw new WebsiteError('REDIRECT_ERROR')
}

async function read(input: string, transport: Transport, timeoutMs: number, options: ReadOptions) {
  const url = websiteUrl(input)
  const signal = AbortSignal.timeout(timeoutMs)
  const deadline = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new WebsiteError('SITE_TIMEOUT')), { once: true })
  })
  try {
    return await Promise.race([follow(url, transport, signal, options), deadline])
  } catch (error) {
    if (error instanceof WebsiteError) throw error
    throw new WebsiteError(signal.aborted ? 'SITE_TIMEOUT' : 'SITE_UNREACHABLE')
  }
}

export function readPublic(input: string, options: Required<ReadOptions>) {
  return read(input, network, 15_000, options)
}

export async function verifyWebsite(input: string, transport = network, timeoutMs = 8000) {
  const response = await read(input, transport, timeoutMs, {})
  if (response.status === 401 || response.status === 403) throw new WebsiteError('SITE_BLOCKED')
  if (response.status < 200 || response.status >= 300) throw new WebsiteError('SITE_UNREACHABLE')
  if (!/^(text\/html|application\/xhtml\+xml)(;|$)/i.test(response.type ?? '')) {
    throw new WebsiteError('HTML_REQUIRED')
  }
}
