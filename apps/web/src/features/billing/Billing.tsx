import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { billingView, checkout, ended, monthlyINR, type BillingView, type PaidPlan } from '@flowpilot/shared/billing'
import { plans, schedules } from '@flowpilot/shared/plans'
import type { Account } from '@flowpilot/shared/accounts'
import { api, ApiError, getSession, sessionKey } from '../auth/api.ts'
import { Icon } from '../../components/Icon.tsx'
import { Lake } from '../../components/Lake.tsx'
import { openCheckout } from './razorpay.ts'
import './billing.css'

const price = (plan: PaidPlan | 'Free') => '₹' + monthlyINR[plan].toLocaleString('en-IN')
type Intent = { type: 'checkout' | 'change'; plan: PaidPlan } | { type: 'cancel'; plan: 'Free' }

function Confirm({ action, data, close, submit }: {
  action: Intent; data: BillingView; close: () => void; submit: (success: boolean) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const demoMode = data.provider === 'demo'
  const starting = action.type === 'checkout'
  const cancelling = action.type === 'cancel'
  const downgrade = monthlyINR[action.plan] < monthlyINR[data.plan]
  const checkout = starting && demoMode
  const title = cancelling ? (data.plan === 'Free' ? 'Cancel checkout?' : 'Switch to Free?') :
    starting ? action.plan + ' checkout' : 'Switch to ' + action.plan + '?'
  const button = cancelling ? 'Confirm cancellation' : starting ?
    (demoMode ? 'Simulate payment' : 'Open Razorpay') : 'Confirm change'
  return (
    <dialog className="bill-dialog" ref={ref} onCancel={close} aria-labelledby="confirm-title">
      <p className="mode-caption">{demoMode ? 'Local demo' : 'Razorpay Test Mode'}</p>
      <h2 id="confirm-title">{title}</h2>
      {!cancelling && <p className="bill-amount">{price(action.plan)} <small>/ month</small></p>}
      <p>{downgrade ? (cancelling
        ? 'One active website will keep a daily schedule. Extra websites will be paused. Your history stays saved.'
        : 'Up to ten active websites will keep running. Faster schedules will change to hourly and extra websites will be paused.')
        : cancelling ? 'This stops the pending checkout. Your plan will stay Free.'
        : starting ? (demoMode ? 'Try a successful or failed checkout. No money will be charged.'
        : 'Test subscription for 12 monthly cycles. Use Razorpay test payment details only.')
        : 'The change applies immediately. Paused websites will stay paused until you resume them.'}</p>
      <button className="primary" onClick={() => submit(true)}>{button}<Icon name="arrow" /></button>
      <div className="bill-dialog-links">
        <button className="text-button" onClick={close}>Go back</button>
        {checkout && <button className="danger" onClick={() => submit(false)}>Simulate failure</button>}
      </div>
    </dialog>
  )
}

function statusMessage(data: BillingView) {
  const sub = data.subscription
  if (data.provider === 'unavailable') return 'Billing is unavailable. Check the server configuration.'
  if (!sub || ended(sub.status) || sub.status === 'active') return ''
  if (sub.status === 'failed') return 'Payment failed. Your Free plan is unchanged.'
  if (sub.status === 'created') return 'Your ' + sub.plan + ' checkout is incomplete.'
  if (sub.status === 'authenticated') return 'Waiting for Razorpay to confirm the first charge.'
  if (sub.status === 'paused') return 'This subscription is paused. Free limits apply.'
  return 'Renewal payment failed. Free limits apply until Razorpay confirms payment.'
}

export function Billing({ user }: { user: Account }) {
  const client = useQueryClient()
  const key = ['billing', user.id]
  const [intent, setIntent] = useState<Intent | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ view: BillingView; text: string } | null>(null)

  async function send(body?: object) {
    try {
      return await api('billing', body)
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'SESSION_EXPIRED') throw error
      const current = await getSession()
      client.setQueryData(sessionKey, current)
      if (current?.id !== user.id) throw error
      return api('billing', body)
    }
  }

  const query = useQuery({
    queryKey: key,
    queryFn: async () => billingView.parse((await send()).data),
    retry: false,
    refetchInterval: query => !busy && query.state.data?.subscription && !ended(query.state.data.subscription.status) ? 15_000 : false,
    refetchOnWindowFocus: !busy,
  })
  const data = query.data
  const sub = data?.subscription
  const ongoing = sub && !ended(sub.status) ? sub : null
  const retry = ongoing && ['created', 'failed'].includes(ongoing.status)
  const blocked = busy || query.isError || data?.provider === 'unavailable'

  useEffect(() => {
    if (data && user.plan !== data.plan) {
      void client.invalidateQueries({ queryKey: sessionKey })
      void client.invalidateQueries({ queryKey: ['websites', user.id] })
      client.removeQueries({ queryKey: ['audits', user.id] })
    }
  }, [client, data, user.plan, user.id])

  async function run(action: Intent | { type: 'refresh' }, success = true) {
    if (!data || busy) return
    setIntent(null)
    setBusy(true)
    setError('')
    setNotice(null)
    try {
      let result
      let failedAttempt = false
      if (action.type === 'checkout') {
        const details = checkout.parse((await send(action)).data)
        if (details.keyId) {
          const proof = await openCheckout(details, user.email)
          failedAttempt = proof === 'failed'
          result = typeof proof === 'string'
            ? await send({ type: 'refresh', subscriptionId: details.subscriptionId })
            : await send({ type: 'verify', response: proof })
        } else {
          result = await send({ type: 'demo', subscriptionId: details.subscriptionId, success })
        }
      } else {
        result = await send({ type: action.type, subscriptionId: ongoing?.subscriptionId,
          ...(action.type === 'change' ? { plan: action.plan } : {}) })
      }
      const next = billingView.parse(result.data)
      client.setQueryData(key, next)
      if (failedAttempt && next.subscription?.status === 'created') {
        setNotice({ view: next, text: 'Payment failed. You can resume checkout.' })
      } else if (action.type === 'cancel' && next.subscription && ended(next.subscription.status)) {
        setNotice({ view: next, text: 'Cancelled. Your current plan is Free.' })
      } else if (next.plan !== data.plan && next.subscription?.status === 'active') {
        setNotice({ view: next, text: 'Your plan is now ' + next.plan + '.' })
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Please refresh and try again.')
    } finally {
      await query.refetch()
      setBusy(false)
    }
  }

  if (query.isPending) return <p className="message" role="status">Loading billing…</p>
  if (!data) return <div className="message" role="alert">Could not load billing.{' '}
    <button className="text-button" onClick={() => query.refetch()}>Try again</button></div>
  const message = notice && data.provider === notice.view.provider && data.plan === notice.view.plan &&
    sub?.subscriptionId === notice.view.subscription?.subscriptionId && sub?.status === notice.view.subscription?.status
    ? notice.text : statusMessage(data)
  return (
    <>
      <section className="hero billing-hero">
        <Lake />
        <div className="verdict">
          <h2>Current plan</h2>
          <div className="name" key={data.plan}>{data.plan}</div>
          <p>{data.provider === 'demo' ? 'Local demo · No real charges' :
            data.provider === 'razorpay' ? 'Razorpay Test Mode' : 'Checkout unavailable'}</p>
        </div>
      </section>
      <section className="billing-body" aria-busy={busy} aria-label="Subscription settings">
        <div className="billing-heading">
          <h2>Monthly plans</h2>
          <div className="billing-links">
            {ongoing && <button className="text-button" disabled={blocked} onClick={() => run({ type: 'refresh' })}>
              <Icon name="reset" size={16} /> Refresh status</button>}
            <Link to="/plans">Plan finder <Icon name="arrow" size={16} /></Link>
          </div>
        </div>
        {query.isError ? <p role="alert" className="form-error">
          Billing may be out of date.{' '}
          <button className="text-button" disabled={query.isFetching} onClick={() => query.refetch()}>Try again</button>
        </p> : error && <p role="alert" className="form-error">{error}</p>}
        <div role="status" className="bill-status">
          {busy ? 'Confirming billing status…' : !query.isError && message}
        </div>
        <div className="tiers">
          {plans.map(plan => {
            const name = plan.name
            const current = name === data.plan
            const interval = schedules.find(item => item.minutes === plan.minInterval)?.label
            const canStart = !ongoing || ongoing.status === 'active' || (retry && ongoing.plan === name)
            return (
              <article key={name} className="tier" aria-current={current || undefined}>
                <h3>{name}{current && <span><Icon name="check" size={14} /> Current</span>}</h3>
                <p className="bill-amount">{price(name)} <small>/ month</small></p>
                <ul>
                  <li><Icon name="globe" /> {plan.siteLimit ?? 'Unlimited'} {plan.siteLimit === 1 ? 'website' : 'websites'}</li>
                  <li><Icon name="clock" /> {plan.minInterval === 15 ? 'Audits every 15 min' : interval + ' audits'}</li>
                  <li><Icon name="feather" /> {plan.ai ? 'AI suggestions' : 'Audit reports'}</li>
                  {plan.priority && <li><Icon name="plus" /> Priority queue</li>}
                </ul>
                {name !== 'Free' && !current && <button className="primary" disabled={blocked || !canStart}
                  onClick={() => setIntent({ type: ongoing?.status === 'active' ? 'change' : 'checkout', plan: name })}>
                  {retry && ongoing.plan === name ? 'Resume checkout' : (ongoing?.status === 'active' ? 'Switch to ' : 'Choose ') + name}
                  <Icon name="arrow" size={17} />
                </button>}
              </article>
            )
          })}
        </div>
        {ongoing && <div className="bill-footer">
          <span>{ongoing.plan} · {ongoing.status === 'created' ? 'Checkout started' : ongoing.status}
            {ongoing.currentEnd && data.provider === 'razorpay' && ongoing.status === 'active' &&
              ' · Cycle ends ' + new Date(ongoing.currentEnd).toLocaleDateString('en-GB')}</span>
          <button className="danger" disabled={blocked} onClick={() => setIntent({ type: 'cancel', plan: 'Free' })}>
            {retry ? 'Cancel checkout' : 'Cancel subscription'}
          </button>
        </div>}
      </section>
      {intent && !blocked && <Confirm action={intent} data={data} close={() => setIntent(null)} submit={result => run(intent, result)} />}
    </>
  )
}
