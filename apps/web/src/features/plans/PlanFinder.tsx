import { useState } from 'react'
import { planDestination, useCatalog } from './catalog.ts'
import { Link } from 'react-router'
import { useSession } from '../auth/api.ts'
import type { Offer } from '@flowpilot/shared/billing'
import { price } from '../billing/price.ts'
import { accessPlan, schedules, supports, type Interval, type Plan } from '@flowpilot/shared/plans'
import { Header } from '../../components/Header.tsx'
import { Icon } from '../../components/Icon.tsx'
import { Woodcut } from '../../components/Woodcut.tsx'
import { Skeleton } from '../../components/Skeleton.tsx'

function PlanAction({ item, current, main }: { item: Offer; current?: string; main?: boolean }) {
  const label = current === item.name ? 'Dashboard' : item.amount ? 'Choose ' + item.name : current ? 'Manage plan' : 'Start free'
  return <Link className={main ? 'primary' : 'plan-action'} to={planDestination(item, current)}>
    {label} <Icon name="arrow" size={16} />
  </Link>
}

function PlanTable({ catalog, active, current }: { catalog: Offer[]; active?: Offer; current?: string }) {
  return (
    <table>
      <caption className="sr-only">Plan limits. {active && active.name + ' is the recommended plan.'}</caption>
      <thead>
        <tr><th>Plan</th><th>Monthly price</th><th>Websites</th><th>Fastest audit</th><th>AI fixes</th><th>Queue</th><th><span className="sr-only">Choose a plan</span></th></tr>
      </thead>
      <tbody>
        {catalog.map(plan => (
          <tr key={plan.id} aria-current={plan === active ? 'true' : undefined}>
            <th scope="row">
              <div className="flex items-center gap-2.5">
                <span className="mark">{plan === active && <Icon name="check" size={15} />}</span>
                {plan.name}
              </div>
            </th>
            <td data-label="Monthly price">{price(plan.amount)}</td>
            <td data-label="Websites">{plan.siteLimit ?? 'Unlimited'}</td>
            <td data-label="Fastest audit">{schedules.find(s => s.minutes === plan.minInterval)?.label}</td>
            <td data-label="AI fixes">{plan.ai ? 'Included' : 'No'}</td>
            <td data-label="Queue">{plan.priority ? 'Priority' : 'Standard'}</td>
            <td><PlanAction item={plan} current={current} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function AdminCatalog({ catalog }: { catalog: Offer[] }) {
  return (
    <section className="catalog-view" aria-label="Public plan catalog">
      <div className="hero catalog-head">
        <Woodcut scene="bridge" />
        <div className="verdict">
          <h2>Public catalog</h2>
          <div className="name">{catalog.length} {catalog.length === 1 ? 'plan' : 'plans'}</div>
          <p>Visible to customers</p>
        </div>
      </div>
      <div className="catalog-grid">
        {catalog.map(plan => (
          <article key={plan.id} className={'catalog-card' + (plan.priority ? ' is-featured' : '')}>
            <div className="catalog-card-top">
              <h3>{plan.name}</h3>
              {plan.priority && <span className="admin-pill is-warm">Priority</span>}
            </div>
            <div className="catalog-price">
              <strong>{price(plan.amount)}</strong>
              <span>/ month</span>
            </div>
            <ul className="catalog-features">
              <li><Icon name="check" size={15} /> {plan.siteLimit ?? 'Unlimited'} {plan.siteLimit === 1 ? 'website' : 'websites'}</li>
              <li><Icon name="check" size={15} /> {schedules.find(s => s.minutes === plan.minInterval)?.label} audits</li>
              <li><Icon name="check" size={15} /> {plan.ai ? 'AI fix suggestions' : 'Core audit report'}</li>
              <li><Icon name="check" size={15} /> {plan.priority ? 'Priority queue' : 'Standard queue'}</li>
            </ul>
          </article>
        ))}
      </div>
    </section>
  )
}

function Finder({ catalog, plan }: { catalog: Offer[]; plan?: Plan }) {
  const current = plan?.name
  const [count, setCount] = useState('1')
  const [minutes, setMinutes] = useState<Interval>(plan?.minInterval ?? 1440)
  const [ai, setAi] = useState(plan?.ai ?? false)
  const sites = Number(count)
  const valid = Number.isSafeInteger(sites) && sites > 0
  const match = catalog.find(plan => supports(plan, { sites, minutes, ai }))
  const frequency = schedules.find(s => s.minutes === minutes)?.label

  function reset() {
    setCount('1')
    setMinutes(1440)
    setAi(false)
  }

  return (
    <>
      <section className="hero plan-hero" id="finder">
        <Woodcut scene="bridge" />
        <div className="verdict" aria-live="polite" aria-atomic="true">
          <h2>{match?.name === current && current ? 'Your plan fits' : 'Recommended plan'}</h2>
          <div className={'name' + ((match?.name.length ?? 0) > 10 ? ' long-name' : '')} key={match?.name}>{match?.name ?? '—'}</div>
          <p>{match ? `${sites.toLocaleString('en-US')} ${sites === 1 ? 'site' : 'sites'} · ${frequency} · AI ${ai ? 'on' : 'off'}` : 'Check your website count'}</p>
          {match && <PlanAction main item={match} current={current} />}
        </div>
      </section>
      <section className="settings" aria-label="Audit preferences">
        <div>
          <label className="field" htmlFor="sites"><Icon name="globe" /> Websites</label>
          <div className="stepper">
            <button onClick={() => setCount(String(sites - 1))} disabled={!valid || sites <= 1} aria-label="Fewer websites">
              <Icon name="minus" size={16} />
            </button>
            <input id="sites" inputMode="numeric" value={count} autoComplete="off"
              onChange={e => { if (/^\d*$/.test(e.target.value)) setCount(e.target.value) }}
              onBlur={() => { if (valid) setCount(String(sites)) }}
              onFocus={e => e.target.select()}
              aria-invalid={!valid} aria-describedby={!valid ? 'count-error' : undefined} />
            <button onClick={() => setCount(String(valid ? sites + 1 : 1))}
              disabled={sites === Number.MAX_SAFE_INTEGER} aria-label="More websites">
              <Icon name="plus" size={16} />
            </button>
          </div>
          {!valid && <p role="alert" id="count-error">Enter a whole number of 1 or more.</p>}
        </div>
        <fieldset>
          <legend className="field"><Icon name="clock" /> Audit interval</legend>
          <div className="options">
            {schedules.map(schedule => (
              <label key={schedule.minutes}>
                <input className="sr-only" type="radio" name="interval" value={schedule.minutes}
                  checked={minutes === schedule.minutes} onChange={() => setMinutes(schedule.minutes)} />
                {schedule.label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="ai">
          <span id="ai-label" className="field"><Icon name="feather" /> AI fixes</span>
          <button type="button" className="toggle" role="switch" aria-checked={ai} aria-labelledby="ai-label"
            onClick={() => setAi(!ai)}><span /> {ai ? 'On' : 'Off'}</button>
        </div>
      </section>
      <section className="results" aria-label="Plan comparison">
        <div className="flex items-center justify-between">
          <h2>Compare plans</h2>
          <button onClick={reset} className="reset flex items-center gap-1.5" disabled={count === '1' && minutes === 1440 && !ai}>
            <Icon name="reset" size={16} /> Reset
          </button>
        </div>
        <PlanTable catalog={catalog} active={match} current={current} />
        <p className="field-hint">Priority audits run ahead of standard audits waiting in the queue.</p>
      </section>
    </>
  )
}

export function PlanFinder() {
  const session = useSession()
  const catalog = useCatalog()
  const isAdmin = session.data?.role === 'admin'
  return (
    <div className="window">
      <title>{isAdmin ? 'Public catalog · FlowPilot' : 'Plan finder · FlowPilot'}</title>
      <Header title={isAdmin ? 'Public catalog' : 'Plan finder'} />
      <main>
        {catalog.data ? (isAdmin ? <AdminCatalog catalog={catalog.data} /> : <Finder key={session.data?.id} catalog={catalog.data}
          plan={session.data ? accessPlan(session.data) : undefined} />) :
          catalog.isError ? <section className="hero">
            <Woodcut scene="bridge" />
            <div role="alert"><h2>Plans unavailable</h2>
              <button className="retry" onClick={() => catalog.refetch()}>Try again</button>
            </div>
          </section> : <Skeleton variant="plans" />}
      </main>
    </div>
  )
}
