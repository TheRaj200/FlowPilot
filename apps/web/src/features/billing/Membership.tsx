import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'react-hot-toast'
import { renewalWindow, type BillingView, type Receipt } from '@flowpilot/shared/billing'
import { schedules } from '@flowpilot/shared/plans'
import { Icon } from '../../components/Icon.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import type { Intent } from './journey.ts'
import { price } from './price.ts'

export const date = (value: string | number) => new Date(value).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric',
})

function download(row: Receipt) {
  const body = [
    'FlowPilot    /    Test payment receipt', 'No real money was charged.', '',
    'Plan     ' + row.plan, 'Amount   INR ' + (row.amount / 100).toFixed(2),
    'Status   ' + row.status, 'Date     ' + new Date(row.paidAt).toUTCString(),
    'Mode     ' + (row.provider === 'demo' ? 'Local demo' : 'Razorpay Test Mode'),
    'Order    ' + row.orderId, 'Payment  ' + (row.paymentId ?? 'Unavailable'),
    'Access through    ' + (row.endsAt ? new Date(row.endsAt).toUTCString() : 'See membership'),
  ].join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }))
  a.download = 'FlowPilot-' + row.orderId + '.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  toast.success('Receipt downloaded.')
}

export function Payments({ rows }: { rows: Receipt[] }) {
  const [page, setPage] = useState(1)
  if (!rows.length) return null
  const pageSize = 5
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(page, totalPages)
  const visible = rows.slice((current - 1) * pageSize, current * pageSize)
  return <section className="payments">
    <h2>Payment history</h2>
    <ul>{visible.map(row => <li key={row.orderId}>
      <time dateTime={row.paidAt}>{date(row.paidAt)}</time>
      <div><strong>{row.plan}</strong><small>{row.paymentId || row.orderId}</small></div>
      <strong>{price(row.amount)}</strong>
      <span>{row.status === 'paid' ? 'Paid' : 'Refunded'}</span>
      <button type="button" className="text-button" onClick={() => download(row)}>Download receipt <Icon name="download" size={16} /></button>
    </li>)}</ul>
    <Pagination page={current} totalPages={totalPages} total={rows.length} pageSize={pageSize} onChange={setPage} />
    {rows.length === 25 && <p className="field-hint">Showing the latest 25 payments.</p>}
  </section>
}

export function Membership({ data, blocked, choose, now }: {
  now: number
  data: BillingView; blocked: boolean; choose: (action: Intent) => void
}) {
  const current = data.membership
  if (!current) return null
  const { offer, endsAt, orderId, endRequested } = current
  const expiry = Date.parse(endsAt)
  const days = Math.max(0, Math.ceil((expiry - now) / 86400000))
  const renew = data.catalog.find(row => row.id === offer.id)
  const usage = data.usage
  const hasCheckout = !!data.pending
  return <section className="subscription">
    <div className="access">
      <h2>Plan & usage</h2>
      <p>{endRequested ? 'Switch to Free scheduled for ' + date(endsAt) :
        days + (days === 1 ? ' day' : ' days') + ' left · No auto-debit'}</p>
      <dl className="allowances">
        <div><dt><Icon name="globe" size={18} />Websites</dt>
          <dd>{usage?.sites ?? '—'} {offer.siteLimit ? 'of ' + offer.siteLimit : '· Unlimited'}</dd>
          {usage && offer.siteLimit && <progress max={offer.siteLimit} value={usage.sites} aria-label="Website slots used" />}
          {usage && usage.active < usage.sites && <small>{usage.active} active · {usage.sites - usage.active} paused</small>}
        </div>
        <div><dt><Icon name="clock" size={18} />Fastest audit</dt><dd>{schedules.find(s => s.minutes === offer.minInterval)?.label}</dd>
          <Link to="/dashboard">Manage schedules <Icon name="arrow" size={14} /></Link></div>
        <div><dt><Icon name="feather" size={18} />AI suggestions</dt>
          <dd>{offer.ai ? 'Included' : 'Unavailable'}</dd>{offer.priority && <small>Priority queue</small>}</div>
      </dl>
    </div>
    <div className="term">
      <h3>{endRequested ? 'Free starts ' + date(endsAt) : 'Access until ' + date(endsAt)}</h3>
      {endRequested ? <button className="text-button" disabled={blocked || hasCheckout}
        onClick={() => choose({ type: 'undo', orderId })}>Undo scheduled change</button> :
        !renew ? <p>Choose an available plan when this term ends.</p> :
        expiry - now <= renewalWindow && days > 0 && !hasCheckout ? <button className="primary" disabled={blocked}
          onClick={() => choose({ type: 'checkout', offer: renew })}>Renew {renew.name} · {price(renew.amount)}</button> :
          <p>{hasCheckout ? 'Review your pending checkout below.' : 'Manual renewal opens ' + date(expiry - renewalWindow) + '.'}</p>}
      {!endRequested && <details>
        <summary>Manage subscription <Icon name="chevron" size={17} /></summary>
        <p>Without a new payment, your plan returns to Free at expiry. Scheduling the switch hides the renewal option. You can undo it before expiry.</p>
        <button className="text-button" disabled={blocked || hasCheckout}
          onClick={() => choose({ type: 'cancel', orderId })}>Switch to Free at expiry</button>
      </details>}
    </div>
  </section>
}
