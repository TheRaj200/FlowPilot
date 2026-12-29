import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { useSession } from '../auth/api.ts'
import { offer, type Offer } from '@flowpilot/shared/billing'
import { price } from '../billing/price.ts'
import { schedules, supports, type Interval } from '@flowpilot/shared/plans'
import { Header } from '../../components/Header.tsx'
import { Icon } from '../../components/Icon.tsx'
import { Lake } from '../../components/Lake.tsx'

async function getPlans(signal: AbortSignal) {
  const response = await fetch('/api/v1/plans', { signal })
  if (!response.ok) throw new Error('Cannot load plans')
  const { data } = await response.json()
  return offer.array().min(1).parse(data)
}

function PlanTable({ catalog, active }: { catalog: Offer[]; active: Offer }) {
  return (
    <table>
      <caption className="sr-only">Plan limits. {active.name} is the recommended plan.</caption>
      <thead>
        <tr><th>Plan</th><th>Monthly price</th><th>Websites</th><th>Fastest audit</th><th>AI fixes</th><th>Queue</th></tr>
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
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Finder({ catalog }: { catalog: Offer[] }) {
  const [count, setCount] = useState('1')
  const [minutes, setMinutes] = useState<Interval>(1440)
  const [ai, setAi] = useState(false)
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
      <section className="hero">
        <Lake />
        <div className="verdict" aria-live="polite" aria-atomic="true">
          <h2>Recommended plan</h2>
          <div className={'name' + ((match?.name.length ?? 0) > 10 ? ' long-name' : '')} key={match?.name}>{match?.name ?? '—'}</div>
          <p>{match ? `${sites.toLocaleString('en-US')} ${sites === 1 ? 'site' : 'sites'} · ${frequency}` : 'Check your website count'}</p>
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
        {match ? <PlanTable catalog={catalog} active={match} />
          : <p role="alert" id="count-error">Enter a positive whole number of websites.</p>}
      </section>
    </>
  )
}

export function PlanFinder() {
  const { data: user } = useSession()
  const catalog = useQuery({
    queryKey: ['plans'],
    queryFn: ({ signal }) => getPlans(signal),
    staleTime: 10_000,
    refetchInterval: 30_000,
    retry: 1,
  })
  return (
    <div className="window">
      <title>Plan finder · FlowPilot</title>
      <Header title="Plan finder">
        {user ? <><Link to="/dashboard">Dashboard</Link><Link to="/billing">Billing</Link></> : <>
          <Link to="/login">Sign in</Link>
          <Link className="join" to="/signup"><span>Create account</span><span>Sign up</span></Link>
        </>}
      </Header>
      <main>
        {catalog.data ? <Finder catalog={catalog.data} /> :
          <section className="hero">
            <Lake />
            {catalog.isError ?
              <div role="alert"><h2>Plans unavailable</h2>
                <button className="retry" onClick={() => catalog.refetch()}>Try again</button>
              </div> :
              <p role="status" className="loading">Loading plans…</p>}
          </section>}
      </main>
    </div>
  )
}
