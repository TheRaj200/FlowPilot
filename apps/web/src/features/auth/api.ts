import { useQuery, type QueryClient } from '@tanstack/react-query'
import { account, type Account } from '@flowpilot/shared/accounts'

const messages: Record<string, string> = {
  INVALID_INPUT: 'Check your email and password and try again.',
  EMAIL_TAKEN: 'An account already uses this email. Sign in or reset your password.',
  INVALID_LOGIN: 'The email or password is incorrect.',
  INVALID_RESET: 'This link has expired or was already used. Request another link.',
  RATE_LIMIT: 'Too many attempts. Please try again in 15 minutes.',
  MAIL_UNAVAILABLE: 'Password reset email is unavailable. Please contact support.',
  ACCOUNTS_UNAVAILABLE: 'Accounts are temporarily unavailable. Please try again.',
  SESSION_EXPIRED: 'Your session has expired. Sign in again.',
  FORBIDDEN: 'You do not have access to this action.',
}

export class ApiError extends Error {
  code: string
  constructor(code: string) {
    super(messages[code] ?? 'Something went wrong. Please try again.')
    this.code = code
  }
}

export async function api(path: string, body?: object) {
  const response = await fetch('/api/v1/' + path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-FlowPilot': 'web' },
    body: JSON.stringify(body),
  } : {}).catch(() => { throw new Error('Cannot connect. Check your network and try again.') })
  const json = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null
  if (!response.ok) throw new ApiError(json?.error?.code ?? 'UNKNOWN')
  return json
}

export async function getSession(): Promise<Account | null> {
  const check = async () => {
    const result = await api('auth/session')
    if (!result.canRefresh) return account.nullable().parse(result.data)
    try {
      return account.parse((await api('auth/refresh', {})).data)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'SESSION_EXPIRED') return null
      throw error
    }
  }
  // Recheck after acquiring the lock so two tabs cannot spend the same refresh token.
  return navigator.locks ? navigator.locks.request('fp-session', check) : check()
}

export const sessionKey = ['session'] as const

export function useSession() {
  return useQuery({
    queryKey: sessionKey, queryFn: getSession, retry: false,
    staleTime: 30_000, refetchOnWindowFocus: 'always', refetchInterval: 5 * 60_000,
  })
}

export async function replaceSession(client: QueryClient, user: Account | null) {
  await client.cancelQueries({ queryKey: sessionKey })
  client.removeQueries({ queryKey: ['admin'] })
  client.setQueryData(sessionKey, user)
}
