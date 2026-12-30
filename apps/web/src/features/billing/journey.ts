import type { BillingView, Offer } from '@flowpilot/shared/billing'

export type Intent = { type: 'checkout'; offer: Offer } | { type: 'cancel' | 'undo' | 'discard'; orderId: string }

// Keep the confirmation wording and the write sequence tied to the same quote.
export function replacesOrder(pending: BillingView['pending'], action: Intent | { type: 'refresh' }) {
  return !!pending && (action.type === 'cancel' || (action.type === 'checkout' &&
    (pending.offer.id !== action.offer.id || pending.offer.version !== action.offer.version)))
}

export function reportPath(params: URLSearchParams) {
  const site = params.get('site')
  const run = params.get('run')
  const validId = /^[a-f0-9]{24}$/
  return site && validId.test(site) && run && validId.test(run)
    ? '/websites/' + site + '?panel=ai&run=' + run : null
}

// An initial read or an unfinished checkout is not a change of membership.
// The same plan can be renewed, so compare the server's grant IDs.
export function afterBilling(before: BillingView | undefined, next: BillingView, report: string | null) {
  if (!before || next.membership?.orderId === before.membership?.orderId) return null
  if (!next.membership && next.plan !== 'Free') return null
  return report && next.membership?.offer.ai ? report : '/dashboard'
}
