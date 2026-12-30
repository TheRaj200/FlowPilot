import { useQuery, type QueryClient } from '@tanstack/react-query'
import { account, type Account } from '@flowpilot/shared/accounts'

const messages: Record<string, string> = {
  INVALID_INPUT: 'Check your email and password and try again.',
  EMAIL_TAKEN: 'An account already uses this email. Sign in or reset your password.',
  INVALID_LOGIN: 'The email or password is incorrect.',
  INVALID_PASSWORD: 'Your current password is incorrect.',
  INVALID_RESET: 'This link has expired or was already used. Request another link.',
  RATE_LIMIT: 'Too many attempts. Please try again in 15 minutes.',
  MAIL_UNAVAILABLE: 'We can’t send a reset link right now. Try again later.',
  MAIL_IP_BLOCKED: 'Brevo blocked this server’s IP address. Check Authorized IPs in Brevo before retrying.',
  MAIL_CREDENTIALS_INVALID: 'Brevo rejected the mail credentials. Check the server configuration before retrying.',
  ACCOUNTS_UNAVAILABLE: 'Accounts are temporarily unavailable. Please try again.',
  SESSION_EXPIRED: 'Your session has expired. Sign in again.',
  FORBIDDEN: 'You do not have access to this action.',
  INVALID_SITE: 'Check the website address and audit interval.',
  INVALID_URL: 'Enter a public domain or an HTTP or HTTPS address.',
  PUBLIC_SITE_REQUIRED: 'Use a public domain. Local addresses and private networks are unavailable.',
  DOMAIN_NOT_FOUND: 'Domain not found. Check the spelling and try again.',
  DNS_UNAVAILABLE: 'We could not look up this domain. Please try again.',
  REDIRECT_ERROR: 'Too many redirects. Enter the final page address.',
  SITE_TIMEOUT: 'The website took too long to respond. Try again.',
  SITE_UNREACHABLE: 'This page did not respond successfully. Check the address and try again.',
  SITE_BLOCKED: 'This page blocks access. Choose a publicly accessible page.',
  HTML_REQUIRED: 'Choose a web page instead of a file or API address.',
  DUPLICATE_SITE: 'This website is already in your list.',
  INTERVAL_NOT_ALLOWED: 'Choose an interval included in your plan.',
  SITE_LIMIT: 'Your plan is full. Edit a saved website or compare plans.',
  WEBSITE_RATE_LIMIT: 'Too many updates. Please wait a minute and try again.',
  SITE_CHANGED: 'This website changed elsewhere. Review the latest settings and try again.',
  SITE_NOT_FOUND: 'This website is no longer available.',
  ACCOUNT_CHANGED: 'Your account changed. Review your current plan and try again.',
  ACCOUNT_BUSY: 'Another update is in progress. Please try again in a moment.',
  BILLING_CHANGED: 'Subscription details changed. Refresh the status before trying again.',
  RENEWAL_EARLY: 'Renewal opens seven days before your plan ends.',
  END_SCHEDULED: 'Undo the scheduled change to Free before renewing.',
  WAIT_FOR_EXPIRY: 'Your current benefits stay active until expiry. Choose a smaller plan then.',
  INVALID_BILLING: 'Check the selected plan and try again.',
  BILLING_UNAVAILABLE: 'Checkout is unavailable. Your saved websites are still accessible.',
  GATEWAY_UNAVAILABLE: 'Razorpay could not confirm the update. Refresh the status before trying again.',
  GATEWAY_AUTH_FAILED: 'Checkout is unavailable. The billing administrator needs to check the Razorpay credentials.',
  GATEWAY_ACCESS_DENIED: 'Razorpay denied this request. Contact the billing administrator.',
  PAYMENT_MISMATCH: 'The payment details could not be matched. Refresh status before trying again.',
  PRICE_CHANGED: 'The plan changed. Review its current price before continuing.',
  INVALID_PLAN: 'Check the plan name, price and website limit.',
  PLAN_PROTECTED: 'Only the price can be edited for this plan.',
  PLAN_NAME_TAKEN: 'That plan name is already in use.',
  PLAN_CONFLICT: 'Another admin changed this plan. Reopen it to see the latest version.',
  BILLING_RATE_LIMIT: 'Too many billing requests. Please wait one minute.',
  BAD_SIGNATURE: 'Payment could not be verified. Refresh the subscription status.',
  AUDIT_NOT_DUE: 'The next audit is not due yet. Check the available time below.',
  AUDIT_DISABLED: 'Resume this website on a supported schedule before requesting an audit.',
  REPORT_NOT_FOUND: 'This report is not available for this account.',
  REPORT_NOT_READY: 'Wait for the audit to finish before requesting suggestions.',
  AI_PLAN_REQUIRED: 'Choose a plan that includes AI fixes.',
  AI_RATE_LIMIT: 'Too many requests for AI fixes. Try again in 15 minutes.',
}

export class ApiError extends Error {
  code: string
  constructor(code: string) {
    super(messages[code] ?? 'Something went wrong. Please try again.')
    this.code = code
  }
}

export async function api(path: string, body?: object, method: 'POST' | 'PATCH' | 'DELETE' = 'POST') {
  const write = body !== undefined || method === 'DELETE'
  const response = await fetch('/api/v1/' + path, write ? {
    method,
    headers: { 'X-FlowPilot': 'web', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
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
    queryKey: sessionKey,
    queryFn: getSession,
    retry: (count, error) => error instanceof ApiError && error.code === 'ACCOUNTS_UNAVAILABLE' && count < 2,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
  })
}

export async function replaceSession(client: QueryClient, user: Account | null) {
  await client.cancelQueries({ queryKey: sessionKey })
  client.removeQueries({ queryKey: ['admin'] })
  client.removeQueries({ queryKey: ['websites'] })
  client.removeQueries({ queryKey: ['billing'] })
  client.removeQueries({ queryKey: ['audits'] })
  client.setQueryData(sessionKey, user)
}
