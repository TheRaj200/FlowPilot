import { WebsiteError } from '@flowpilot/network/website'

const temporary = new Set([
  'SITE_TIMEOUT', 'SITE_UNREACHABLE', 'DNS_UNAVAILABLE', 'AUDIT_TIMEOUT',
  'ROBOTS_TEMPORARY', 'RATE_LIMITED', 'HTTP_408', 'HTTP_429',
  'HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504',
])
const backoff = [30_000, 120_000]

export function transient(error: unknown): error is WebsiteError {
  return error instanceof WebsiteError && temporary.has(error.code)
}

export function retryTime(error: unknown, attempts: number, now: Date) {
  if (!transient(error)) return null
  return nextRetry(attempts, now, error.retryAfter)
}

export function nextRetry(attempts: number, now: Date, retryAfter?: string) {
  const delay = backoff[attempts - 1]
  if (!delay) return null
  const header = retryAfter?.trim() ?? ''
  const requested = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now.getTime()
  const wait = Math.max(delay, Number.isNaN(requested) ? 0 : requested)
  // Never retry sooner than requested. Long cooldowns belong to the next scheduled run.
  if (wait > 10 * 60_000) return null
  return new Date(now.getTime() + wait)
}
