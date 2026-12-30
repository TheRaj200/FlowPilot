import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-hot-toast'
import { billingView, checkout, isUpgrade, type BillingView } from '@flowpilot/shared/billing'
import { schedules } from '@flowpilot/shared/plans'
import type { Account } from '@flowpilot/shared/accounts'
import { api, ApiError, getSession, sessionKey } from '../auth/api.ts'
import { Icon } from '../../components/Icon.tsx'
import { Woodcut } from '../../components/Woodcut.tsx'
import { Skeleton } from '../../components/Skeleton.tsx'
import { openCheckout } from './razorpay.ts'
import { matchPlan } from '../plans/catalog.ts'
import { afterBilling, replacesOrder, reportPath, type Intent } from './journey.ts'
import { date, Membership, Payments } from './Membership.tsx'
import { price } from './price.ts'
import './billing.css'


function Confirm({ action, data, close, submit }: {
  action: Intent; data: BillingView; close: () => void; submit: (success: boolean) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const demo = data.provider === 'demo'
  const selected = action.type === 'checkout' ? action.offer : null
  const current = data.membership
  const replacing = replacesOrder(data.pending, action)
  const renewing = current && current.offer.id === selected?.id
  const title = selected ? (renewing ? 'Renew ' : '') + selected.name + (renewing ? '?' : ' checkout') :
    action.type === 'discard' ? 'Cancel checkout?' : action.type === 'undo' ? 'Keep renewal available?' : 'Switch to Free at expiry?'
  return (
    <dialog className="bill-dialog" ref={ref} onCancel={close} aria-labelledby="confirm-title">
      <p className="mode-caption">{demo ? 'Local demo' : 'Razorpay Test Mode'}</p>
      <h2 id="confirm-title">{title}</h2>
      {replacing && <p className="replacement">This will close your unfinished {data.pending?.offer.name} checkout first.</p>}
      {selected ? <>
        <p className="bill-amount">{price(selected.amount)} <small>/ month</small></p>
        <p>{renewing ? 'One month will be added after ' + date(current.endsAt) + '. New limits apply immediately.' :
          current ? 'This replaces your current plan immediately. Unused days do not carry over.' :
          'One month of access starts when payment is confirmed.'} No auto-debit.</p>
      </> : <p>{action.type === 'discard' ? 'Your current plan stays unchanged.' :
        action.type === 'undo' ? 'You can renew manually in the final seven days. No payment will be taken.' :
        'Your benefits stay active until ' + date(current!.endsAt) + '. Then one active site keeps a daily schedule. Extra sites pause and reports stay saved.'}</p>}
      <button className="primary" onClick={() => submit(true)}>
        {selected ? demo ? 'Simulate payment' : 'Open Razorpay' : action.type === 'discard' ? 'Cancel checkout' : action.type === 'undo' ? 'Undo change' : 'Schedule change'}<Icon name="arrow" />
      </button>
      <div className="bill-dialog-links">
        <button className="text-button" onClick={close}>Go back</button>
        {selected && demo && <button className="danger" onClick={() => submit(false)}>Simulate failure</button>}
      </div>
    </dialog>
  )
}

export function Billing({ user }: { user: Account }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const key = ['billing', user.id]
  const [intent, setIntent] = useState<Intent | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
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
    refetchInterval: state => busy || intent ? false : state.state.data?.pending ? 5000 : 30000,
    refetchOnWindowFocus: !busy && !intent,
  })
  const data = query.data
  const current = data?.membership
  const pending = data?.pending
  const blocked = busy || query.isError || data?.provider === 'unavailable'
  const grant = current?.orderId
  const previous = useRef(data)
  const chosen = matchPlan(data?.catalog, params.get('select'))
  const report = reportPath(params)

  // React both to synchronous verification and a later confirmation from the status poll.
  useLayoutEffect(() => {
    if (!data) return
    const before = previous.current
    if (before === data) return
    previous.current = data
    const target = afterBilling(before, data, report)
    if (!target && data.plan === user.plan) return
    if (client.getQueryData<Account>(sessionKey)?.id !== user.id) return
    void client.cancelQueries({ queryKey: sessionKey })
    client.setQueryData<Account | null>(sessionKey, old => old?.id === user.id
      ? { ...old, plan: data.plan, entitlements: current?.offer, planEndsAt: current?.endsAt } : old)
    client.removeQueries({ queryKey: ['audits', user.id] })
    client.removeQueries({ queryKey: ['websites', user.id] })
    void client.invalidateQueries({ queryKey: ['admin', user.id] })
    void client.invalidateQueries({ queryKey: sessionKey })
    if (target) {
      navigate(target, {
        replace: true,
        state: { owner: user.id, planUpdate: data.plan, end: current && date(current.endsAt),
          draft: location.state?.owner === user.id ? location.state.draft : undefined },
      })
    }
  }, [client, data, current, location.state, navigate, report, user.plan, user.id])

  async function run(action: Intent | { type: 'refresh'; orderId: string }, success = true) {
    if (!data || blocked) return
    setIntent(null)
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await client.cancelQueries({ queryKey: key })
      if (pending && replacesOrder(pending, action)) {
        const checked = billingView.parse((await send({ type: 'discard', orderId: pending.orderId })).data)
        client.setQueryData(key, checked)
        // A capture can win the race against cancellation. Never open a second payment then.
        if (checked.pending || checked.membership?.orderId !== grant) return
      }
      let result
      if (action.type === 'checkout') {
        const { id, version } = action.offer
        const details = checkout.parse((await send({ type: 'checkout', plan: id, version })).data)
        if (details.offer.amount !== action.offer.amount || details.offer.id !== id || details.offer.version !== version) {
          throw new ApiError('PRICE_CHANGED')
        }
        if (details.keyId) {
          const proof = await openCheckout(details, user.email)
          result = typeof proof === 'string'
            ? await send({ type: 'refresh', orderId: details.orderId })
            : await send({ type: 'verify', response: proof })
        } else result = await send({ type: 'demo', orderId: details.orderId, success })
      } else result = await send(action)
      const next = billingView.parse(result.data)
      client.setQueryData(key, next)
      if (action.type === 'cancel') { setNotice('Your current plan stays active until expiry.'); toast.success('Switch to Free scheduled.') }
      if (action.type === 'undo') { setNotice('Scheduled change removed. Renewal remains manual.'); toast.success('Scheduled change cancelled.') }
      if (action.type === 'discard' && !next.pending) { setNotice('Checkout cancelled. Your plan is unchanged.'); toast.success('Checkout cancelled.') }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Please refresh and try again.'
      setError(msg)
      toast.error(msg)
      await query.refetch()
      if (error instanceof ApiError && error.code === 'PRICE_CHANGED') void client.invalidateQueries({ queryKey: ['plans'] })
    } finally {
      setBusy(false)
    }
  }

  if (query.isPending) return <Skeleton variant="billing" />
  if (!data) return <div className="message" role="alert">Could not load billing.{' '}
    <button className="text-button" onClick={() => query.refetch()}>Try again</button></div>
  const available = current ? data.catalog.filter(next => isUpgrade(current.offer, next)) : data.catalog.filter(next => next.amount > 0)
  const payment = data.receipts?.find(receipt => receipt.orderId === current?.orderId)
  const message = pending?.status === 'failed' ? 'Payment failed. Your current plan is unchanged.' :
    pending?.status === 'authorized' ? 'Waiting for capture. Refresh status before trying another payment.' :
    pending ? 'Checkout incomplete. Your current plan is unchanged.' : notice
  return (
    <>
      <section className="hero billing-hero">
        <Woodcut scene="bridge" />
        <div className="verdict">
          <h2 className="paid-caption">Current plan <span>Active</span></h2>
          <div className={'name' + (data.plan.length > 10 ? ' long-name' : '')} key={data.plan}>{data.plan}</div>
          <p>{current ? price(current.offer.amount) + ' paid' + (payment ? ' on ' + date(payment.paidAt) : '') :
            data.provider === 'razorpay' ? 'Razorpay Test Mode · No real charges' : data.provider === 'demo' ? 'Local demo · No real charges' : 'Checkout unavailable'}</p>
        </div>
      </section>
      <section className="billing-body" aria-busy={busy} aria-label="Subscription settings">
        {current && <Membership now={query.dataUpdatedAt} data={data} blocked={blocked} choose={setIntent} />}
        <div className="billing-heading">
          <div><h2>{current ? available.length ? 'Available upgrades' : 'Subscription options' : 'Monthly plans'}</h2>
            <p className="renewal-note">{current ? data.provider === 'razorpay' ? 'Razorpay Test Mode · No real charges' :
              data.provider === 'demo' ? 'Local demo · No real charges' : 'Checkout unavailable' : 'One month at a time · No auto-debit'}</p>
          </div>
          <div className="billing-links">
            {pending && <button className="text-button" disabled={blocked} onClick={() => run({ type: 'refresh', orderId: pending.orderId })}>
              <Icon name="reset" size={16} />Refresh status</button>}
            {location.state?.draft && location.state.owner === user.id &&
              <Link to="/dashboard" state={location.state}><Icon name="back" size={16} />Back to website</Link>}
            {report && <Link to={report}><Icon name="back" size={16} />Back to report</Link>}
            <Link to="/plans">Compare plans <Icon name="arrow" size={16} /></Link>
          </div>
        </div>
        {current && chosen && !available.includes(chosen) && chosen.id !== current.offer.id &&
          <p className="renewal-note">{chosen.id === 'Free' ? 'Manage your switch to Free under Manage subscription.' :
            'This option removes benefits. Choose it when your paid term ends.'}</p>}
        {params.has('select') && !chosen && <p className="form-error" role="alert">That plan is no longer available. Choose another option below.</p>}
        {query.isError ? <p role="alert" className="form-error">Billing may be out of date.{' '}
          <button className="text-button" onClick={() => query.refetch()}>Try again</button>
        </p> : error && <p role="alert" className="form-error">{error}</p>}
        <div role="status" className="bill-status">
          {busy ? 'Confirming billing status…' : !query.isError && message}
        </div>
        {pending && <div className="pending-order">
          <strong>{pending.offer.name} · {price(pending.offer.amount)}</strong>
          {pending.status !== 'authorized' && <>
            <button className="text-button" disabled={blocked} onClick={() => setIntent({ type: 'checkout', offer: pending.offer })}>Resume checkout</button>
            <button className="danger" disabled={blocked} onClick={() => setIntent({ type: 'discard', orderId: pending.orderId })}>Cancel checkout</button>
          </>}
        </div>}
        {!!available.length && <div className={'tiers purchase-options' + (current ? ' upgrades' : '')}>
          {[...available].sort((a, b) => Number(b === chosen) - Number(a === chosen)).map(plan => {
            const interval = schedules.find(item => item.minutes === plan.minInterval)?.label
            return (
              <article key={plan.id} className={'tier' + (chosen === plan ? ' chosen-tier' : '')}>
                <h3>{plan.name}{chosen === plan && <span>Selected</span>}</h3>
                <p className="bill-amount">{price(plan.amount)} <small>/ month</small></p>
                <ul>
                  <li><Icon name="globe" />{plan.siteLimit ?? 'Unlimited'} {plan.siteLimit === 1 ? 'website' : 'websites'}</li>
                  <li><Icon name="clock" />{plan.minInterval === 15 ? 'Audits every 15 min' : interval + ' audits'}</li>
                  <li><Icon name="feather" />{plan.ai ? 'AI suggestions' : 'Audit reports'}</li>
                  {plan.priority && <li><Icon name="plus" />Priority queue</li>}
                </ul>
                {plan.amount > 0 && <button className="primary" disabled={blocked || pending?.status === 'authorized'}
                  onClick={() => setIntent({ type: 'checkout', offer: plan })}>
                  {pending?.offer.id === plan.id && pending.offer.version === plan.version ? 'Resume ' + plan.name :
                    (current ? 'Upgrade to ' : 'Choose ') + plan.name}<Icon name="arrow" size={17} />
                </button>}
              </article>
            )
          })}
        </div>}
        <Payments rows={data.receipts ?? []} />
      </section>
      {intent && !blocked && <Confirm action={intent} data={data} close={() => setIntent(null)} submit={result => run(intent, result)} />}
    </>
  )
}
