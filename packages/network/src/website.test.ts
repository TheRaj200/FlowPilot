import { describe, expect, it, vi } from 'vitest'
import { verifyWebsite, websiteUrl } from './website.ts'

const host = 'https://www.apple.com/'
const reply = { status: 200, type: 'text/html; charset=utf-8' }
const addresses = [{ address: '1.1.1.1', family: 4 }]

describe('public website input and transport with no external requests', () => {
  it('canonicalizes a bare domain, default ports, fragments and paths', () => {
    expect(websiteUrl(' Apple.com ').href).toBe('https://apple.com/')
    expect(websiteUrl('https://APPLE.COM.:443/store#contact').href).toBe('https://apple.com/store')
    expect(websiteUrl('http://apple.com:80/').href).toBe('http://apple.com/')
  })

  it.each(['', 'not a url', 'file:///tmp', 'http://localhost', 'http://127.0.0.1', 'http://[::1]',
    'https://a:b@apple.com', 'http://apple.com:8080', 'https://internal.local'])('rejects %s before DNS', async value => {
    const resolve = vi.fn()
    await expect(verifyWebsite(value, { resolve, request: vi.fn() })).rejects.toThrow()
    expect(resolve).not.toHaveBeenCalled()
  })

  it('refuses mixed public and special-purpose DNS answers', async () => {
    const request = vi.fn()
    for (const address of ['192.168.1.1', '169.254.1.1', '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1',
      '64:ff9b::7f00:1', '64:ff9b::c0a8:101']) {
      const resolve = async () => [...addresses, { address, family: address.includes(':') ? 6 : 4 }]
      await expect(verifyWebsite(host, { resolve, request })).rejects.toThrow('PUBLIC_SITE_REQUIRED')
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('allows RFC 6052 NAT64 addresses wrapping a public IPv4', async () => {
    const resolve = async () => [{ address: '64:ff9b::6766:ea03', family: 6 }, ...addresses]
    const request = vi.fn().mockResolvedValue(reply)
    await expect(verifyWebsite(host, { resolve, request })).resolves.toBeUndefined()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('revalidates DNS on a redirect and passes only checked addresses to transport', async () => {
    const resolve = vi.fn().mockResolvedValueOnce(addresses).mockResolvedValueOnce([{ address: '::1', family: 6 }])
    const request = vi.fn().mockResolvedValue({ status: 302, location: '/store' })
    await expect(verifyWebsite(host, { resolve, request })).rejects.toThrow('PUBLIC_SITE_REQUIRED')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][1]).toEqual(addresses[0])
  })

  it('allows a valid redirect and rejects a loop, non-HTML, blocked pages and missing domains', async () => {
    const resolve = async () => addresses
    const request = vi.fn().mockResolvedValueOnce({ status: 301, location: '/store' }).mockResolvedValueOnce(reply)
    await verifyWebsite(host, { resolve, request })
    expect(request.mock.calls[1][0].href).toBe(host + 'store')
    for (const [data, code] of [
      [{ status: 302, location: host }, 'REDIRECT_ERROR'], [{ status: 403 }, 'SITE_BLOCKED'],
      [{ status: 200, type: 'application/json' }, 'HTML_REQUIRED'], [{ status: 500 }, 'SITE_UNREACHABLE'],
    ] as const) {
      await expect(verifyWebsite(host, { resolve, request: async () => data })).rejects.toThrow(code)
    }
    const missing = vi.fn().mockRejectedValue({ code: 'ENOTFOUND' })
    await expect(verifyWebsite(host, { resolve: missing, request })).rejects.toThrow('DOMAIN_NOT_FOUND')
  })

  it('uses one bounded deadline including stalled DNS', async () => {
    const resolve = () => new Promise<never>(() => {})
    await expect(verifyWebsite(host, { resolve, request: vi.fn() }, 20)).rejects.toThrow('SITE_TIMEOUT')
  })
})
