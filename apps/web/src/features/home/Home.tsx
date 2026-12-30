import { useRef } from 'react'
import { Link, Navigate } from 'react-router'
import { defaults } from '@flowpilot/shared/billing'
import { schedules } from '@flowpilot/shared/plans'
import { ThemeButton } from '../../components/Header.tsx'
import { Icon } from '../../components/Icon.tsx'
import { useSession } from '../auth/api.ts'
import { price } from '../billing/price.ts'
import { planDestination, useCatalog } from '../plans/catalog.ts'
import { ReportPreview } from './ReportPreview.tsx'
import './home.css'

const features = [
  { icon: 'clock' as const, title: 'Scheduled audits', body: 'Check your site daily, hourly or every 15 minutes without manual runs.' },
  { icon: 'report' as const, title: 'Clear reports', body: 'Track your scores and see exactly which pages need work first.' },
  { icon: 'feather' as const, title: 'AI suggestions', body: 'Get practical fixes and verification steps with an AI-enabled plan.' },
]

function Brand() {
  return <a className="home-logo" href="#top">
    <img width="36" height="31" alt="" src="/flowpilot.svg" />FlowPilot
  </a>
}

function StartFree() {
  return <Link className="home-start" to="/signup">Start free <Icon name="arrow" size={22} /></Link>
}

function Navigation() {
  return <>
    <a href="#how-it-works">How it works</a>
    <a href="#sample-report">Sample report</a>
    <a href="#plans">Plans</a>
  </>
}

function HomeHeader() {
  return <header className="home-header">
    <Brand />
    <nav aria-label="Main"><Navigation /></nav>
    <div className="home-tools">
      <ThemeButton />
      <Link to="/login">Sign in</Link>
      <Link className="home-signup" to="/signup">Get started <Icon name="arrow" size={17} /></Link>
      <button type="button" popoverTarget="home-menu" aria-label="Navigation menu">
        <Icon name="menu" size={22} />
      </button>
    </div>
    <nav popover="auto" id="home-menu" aria-label="Mobile" onClick={event => event.currentTarget.hidePopover()}>
      <Navigation />
      <StartFree />
    </nav>
  </header>
}

export function Home() {
  const session = useSession()
  const catalog = useCatalog()
  const report = useRef<HTMLDialogElement>(null)
  if (session.data) return <Navigate to={session.data.role === 'admin' ? '/admin' : '/dashboard'} replace />
  const plans = (catalog.data ?? defaults).slice(0, 3)

  function openReport() {
    report.current?.showModal()
  }

  return <div className="home" id="top">
    <title>FlowPilot · Website audits on autopilot</title>
    <meta name="description" content="Schedule website audits, track SEO, performance and accessibility, and see which issues to fix first. Start with daily checks for one website." />
    <HomeHeader />
    <main>
      <section className="home-hero">
        <div className="home-print" aria-hidden="true" />
        <div className="home-copy">
          <h1>Website audits,<br />on <em>autopilot<span>.</span></em></h1>
          <p>Catch SEO, speed and accessibility issues early. Get a clear list of what to fix after every scan.</p>
          <div className="home-actions">
            <StartFree />
            <button type="button" className="home-preview" onClick={openReport} aria-haspopup="dialog">
              <Icon name="report" size={20} /> View sample report
            </button>
          </div>
          <small>Free: 1 website, daily audits <b>·</b> Upgrade anytime <b>·</b> No card required</small>
        </div>
      </section>
      <section className="home-steps" id="how-it-works" aria-label="How it works" tabIndex={-1}>
        {features.map(({ icon, title, body }) => (
          <article key={title}>
            <div className="home-motif-icon" aria-hidden="true"><Icon name={icon} size={22} /></div>
            <div><h2>{title}</h2><p>{body}</p></div>
          </article>
        ))}
      </section>
      <ReportPreview dialog={report} openReport={openReport} />
      <section className="home-plans" id="plans" aria-label="Monthly plans">
        <div className="home-plans-head">
          <div>
            <div className="home-kicker">Pricing</div>
            <h2>Simple monthly <em>plans<span>.</span></em></h2>
          </div>
          <Link to="/plans">Compare all plans <Icon name="arrow" size={16} /></Link>
        </div>
        <div className="home-plan-grid">
          {plans.map(item => (
            <article key={item.id} className={'home-plan-card' + (item.name === 'Pro' ? ' is-popular' : '')}>
              <div className="home-plan-top">
                <h3>{item.name}</h3>
                {item.name === 'Pro' && <span className="home-plan-tag">Popular</span>}
              </div>
              <div className="home-plan-price">
                <strong>{price(item.amount)}</strong>
                <span>/ month</span>
              </div>
              <ul>
                <li><Icon name="check" size={15} /> {item.siteLimit ?? 'Unlimited'} {item.siteLimit === 1 ? 'website' : 'websites'}</li>
                <li><Icon name="check" size={15} /> {schedules.find(s => s.minutes === item.minInterval)?.label} audits</li>
                <li><Icon name="check" size={15} /> {item.ai ? 'AI fix suggestions' : 'Core audit report'}</li>
                <li><Icon name="check" size={15} /> {item.priority ? 'Priority queue' : 'Standard queue'}</li>
              </ul>
              <Link className={item.name === 'Pro' ? 'home-start' : 'home-plan-btn'} to={planDestination(item)}>
                {item.amount ? `Choose ${item.name}` : 'Start free'} <Icon name="arrow" size={16} />
              </Link>
            </article>
          ))}
        </div>
      </section>
    </main>
    <footer className="home-footer">
      <Brand />
      <div className="home-footer-links">
        <Link to="/plans">Compare plans <Icon name="arrow" size={16} /></Link>
        <Link to="/login">Sign in</Link>
      </div>
      <StartFree />
    </footer>
  </div>
}
