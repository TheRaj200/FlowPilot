import { expect, it } from 'vitest'
import { WebsiteError } from '@flowpilot/network/website'
import { retryTime } from './retry.ts'
import { crawl } from './crawl.ts'

const now = new Date('2026-12-29T10:00:00Z')

it('honours seconds and date Retry-After values, with a lower bound and a time budget', () => {
  const retry = (value: string) => retryTime(new WebsiteError('HTTP_429', value), 1, now)
  expect(retry('90')).toEqual(new Date('2026-12-29T10:01:30Z'))
  expect(retry('Tue, 29 Dec 2026 10:02:00 GMT')).toEqual(new Date('2026-12-29T10:02:00Z'))
  expect(retry('invalid')).toEqual(new Date('2026-12-29T10:00:30Z'))
  expect(retry('0')).toEqual(new Date('2026-12-29T10:00:30Z'))
  expect(retry('3600')).toBeNull()
})

it('does not repeat a denied, malformed or unsafe request', () => {
  for (const code of ['HTTP_403', 'HTTP_404', 'PUBLIC_SITE_REQUIRED', 'ROBOTS_BLOCKED', 'TOO_LARGE']) {
    expect(retryTime(new WebsiteError(code), 1, now)).toBeNull()
  }
  expect(retryTime(new Error('unknown'), 1, now)).toBeNull()
})

it('keeps temporary robots failures retryable without requesting the homepage', async () => {
  for (const status of [403, 429, 503]) {
    const error = await crawl('https://www.apple.com/', async (input, opts) => {
      const url = new URL(input)
      await opts.before(url, new AbortController().signal)
      expect(url.pathname).toBe('/robots.txt')
      return { status, url, responseMs: 12, retryAfter: '45' }
    }, 0).catch(error => error)
    expect(retryTime(error, 1, now)).toEqual(status === 403 ? null : new Date(now.getTime() + 45_000))
  }
})
