import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Account } from '@flowpilot/shared/accounts'
import { plans, schedules, supportsSchedule, type Plan, type Interval } from '@flowpilot/shared/plans'
import { website, type WebsiteInfo, type WebsiteInput } from '@flowpilot/shared/websites'
import { Icon } from '../../components/Icon.tsx'
import { Lake } from '../../components/Lake.tsx'
import { api, ApiError, getSession, sessionKey } from '../auth/api.ts'
import { dueLabel, refreshAfter, timeLabel } from '../audits/timing.ts'
import './websites.css'

type EditorProps = {
  site?: WebsiteInfo
  plan: Plan
  saving: boolean
  cancel?: () => void
  save: (data: WebsiteInput) => void
}

function SiteEditor({ site, plan, saving, cancel, save }: EditorProps) {
  const [url, setUrl] = useState(site?.url ?? '')
  const [minutes, setMinutes] = useState<Interval>(site?.intervalMinutes ?? 1440)
  const address = useRef<HTMLInputElement>(null)
  const openedByUser = Boolean(cancel)
  useEffect(() => {
    if (openedByUser) address.current?.focus()
  }, [openedByUser])
  const unchanged = site?.url === url.trim() && site.intervalMinutes === minutes
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!saving && !unchanged && url.trim()) save({ url: url.trim(), intervalMinutes: minutes })
  }

  return (
    <form className="site-editor" onSubmit={submit} aria-busy={saving}>
      <div>
        <label className="field" htmlFor="website"><Icon name="globe" /> Website URL</label>
        <input id="website" ref={address} required type="text" inputMode="url" autoCapitalize="none"
          autoComplete="url" spellCheck={false} placeholder="Enter a public web address" value={url}
          onChange={event => setUrl(event.target.value)} disabled={saving} maxLength={2048} />
      </div>
      <fieldset disabled={saving}>
        <legend className="field"><Icon name="clock" /> Audit interval</legend>
        <div className="options">
          {schedules.map(schedule => {
            const locked = !supportsSchedule(plan, schedule.minutes)
            return (
              <label key={schedule.minutes} className={locked ? 'locked' : ''}
                title={locked ? (schedule.minutes === 15 ? 'Business plan' : 'Pro and Business plans') : undefined}>
                <input type="radio" className="sr-only" name="interval" value={schedule.minutes}
                  checked={minutes === schedule.minutes} disabled={locked} onChange={() => setMinutes(schedule.minutes)} />
                {locked && <Icon name="lock" size={14} />}
                {schedule.label}
              </label>
            )
          })}
        </div>
      </fieldset>
      <div className="site-actions">
        {cancel && <button type="button" className="text-button" onClick={cancel} disabled={saving}>Cancel</button>}
        <button type="submit" className="primary" disabled={saving || unchanged || !url.trim()}>
          {saving ? <span className="site-progress" /> : <Icon name={site ? 'check' : 'plus'} />}
          {saving ? 'Saving…' : site ? 'Save changes' : 'Add website'}
        </button>
      </div>
    </form>
  )
}

function SiteRow({ site, locked, pending, edit, toggle }: {
  site: WebsiteInfo; locked: boolean; pending: boolean; edit: () => void; toggle: () => void
}) {
  const address = new URL(site.url)
  const label = address.host + (address.pathname === '/' ? '' : address.pathname) + address.search
  const frequency = schedules.find(item => item.minutes === site.intervalMinutes)?.label
  const verified = new Date(site.verifiedAt)
  // Preview the toggle without changing the last confirmed row in the query cache.
  const paused = pending ? !site.paused : site.paused
  return (
    <li className="site-row" aria-busy={pending}>
      <div className="site-identity">
        <span className="site-symbol"><Icon name="globe" size={23} /></span>
        <div>
          <a href={site.url} target="_blank" rel="noreferrer" title={site.url}>
            <span>{label}</span><Icon name="external" size={14} />
          </a>
          <p>Verified <time dateTime={site.verifiedAt} title={verified.toLocaleString()}>
            {verified.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
          </time></p>
        </div>
      </div>
      <div className="site-frequency">
        <Icon name="clock" size={17} /> {frequency}
        {paused ? <span>{site.pausedByPlan ? 'Paused by plan' : 'Paused'}</span> :
          <small>
            {site.retryAt ? <time dateTime={site.retryAt}>Retry at {timeLabel(site.retryAt)}</time> :
              site.active ? <span className="active-run">{site.active === 'running' ? 'Checking…' : 'Queued'}</span> :
                <time dateTime={site.nextRunAt}>Next {dueLabel(site.nextRunAt)}</time>}
          </small>}
      </div>
      <div className="site-actions">
        <Link className="report-link" to={'/websites/' + site.id}>Report <Icon name="arrow" size={16} /></Link>
        <button type="button" className="text-button" onClick={edit} disabled={locked}>
          <Icon name="edit" size={16} /> Edit
        </button>
        <button type="button" className="site-toggle" onClick={toggle} disabled={locked}>
          {pending ? <span className="site-progress" /> : <Icon name={site.paused ? 'play' : 'pause'} size={17} />}
          {site.paused ? (pending ? 'Resuming…' : 'Resume') : (pending ? 'Pausing…' : 'Pause')}
        </button>
      </div>
    </li>
  )
}

export function Websites({ user }: { user: Account }) {
  const plan = plans.find(item => item.name === user.plan)!
  const client = useQueryClient()
  const queryKey = ['websites', user.id]
  const [editor, setEditor] = useState<WebsiteInfo | 'new' | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')

  async function send(path: string, body?: object, method?: 'POST' | 'PATCH') {
    try {
      return await api(path, body, method)
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'SESSION_EXPIRED') throw error
      const current = await getSession()
      client.setQueryData(sessionKey, current)
      if (current?.id !== user.id) throw error
      return api(path, body, method)
    }
  }

  const sites = useQuery({
    queryKey,
    queryFn: async () => website.array().parse((await send('websites')).data),
    retry: false,
    refetchOnWindowFocus: !editor && !pending,
    refetchInterval: query => {
      if (editor || pending) return false
      const active = query.state.data?.filter(site => !site.paused)
      if (!active?.length) return false
      return active.reduce((soonest, site) =>
        Math.min(soonest, refreshAfter(site.nextRunAt, Boolean(site.active), site.retryAt)), 60_000)
    },
  })
  const count = sites.data?.length ?? 0
  const empty = count === 0
  const full = plan.siteLimit !== null && count >= plan.siteLimit
  const used = plan.siteLimit === null ? count + ' added' : count > plan.siteLimit
    ? (sites.data?.filter(site => !site.paused).length ?? 0) + ' of ' + plan.siteLimit + ' active'
    : count + ' of ' + plan.siteLimit + ' used'
  const editing = editor && editor !== 'new' ? editor : undefined
  const showForm = empty || editor !== null

  function open(next: typeof editor) {
    setError('')
    setEditor(next)
  }

  async function save(input: WebsiteInput | { paused: boolean }, site?: WebsiteInfo) {
    if (pending) return
    setPending('paused' in input && site ? site.id : 'form')
    setError('')
    try {
      await client.cancelQueries({ queryKey })
      const result = site
        ? await send('websites/' + site.id, { ...input, version: site.version }, 'PATCH')
        : await send('websites', input)
      const saved = website.parse(result.data)
      client.setQueryData<WebsiteInfo[]>(queryKey, (old = []) =>
        site ? old.map(row => row.id === site.id ? saved : row) : [...old, saved])
      setEditor(null)
    } catch (error) {
      if (error instanceof ApiError && ['SITE_CHANGED', 'SITE_NOT_FOUND', 'SITE_LIMIT', 'ACCOUNT_CHANGED'].includes(error.code)) {
        setEditor(null)
        await Promise.all([sites.refetch(), client.invalidateQueries({ queryKey: sessionKey })])
      }
      setError(error instanceof Error ? error.message : 'Please try again.')
    } finally {
      setPending(null)
    }
  }

  return (
    <>
      <section className="hero sites-hero">
        <Lake />
        <div className="verdict">
          <h2>{plan.name} plan</h2>
          <div className="name">Websites</div>
          <p>
            {sites.data && <span>{used}</span>}
            <Link to="/plans">Compare plans</Link>
          </p>
        </div>
      </section>
      <section className="site-panel" aria-label="Website management">
        {sites.isPending && <p role="status">Loading websites…</p>}
        {sites.isError && <div role="alert" className="form-error">{sites.error.message}{' '}
          <button className="text-button" onClick={() => sites.refetch()}>Try again</button></div>}
        {sites.data && <>
          <div className="site-heading">
            <h2>{editing ? 'Edit website' : empty ? 'Add your first website' : editor ? 'Add website' : 'Audit schedules'}</h2>
            {!showForm && !full && <button className="primary" onClick={() => open('new')} disabled={!!pending}>
              <Icon name="plus" /> Add website
            </button>}
          </div>
          {showForm && <SiteEditor key={editing?.id ?? 'new'} site={editing} plan={plan}
            saving={pending === 'form'} cancel={empty ? undefined : () => open(null)}
            save={input => save(input, editing)} />}
          <span className="sr-only" role="status">
            {pending === 'form' ? 'Saving website' : pending ? 'Updating schedule' : ''}
          </span>
          {error && <p role="alert" className="form-error">{error}</p>}
          {!empty && <ul className="site-list">
            {sites.data.map(site => <SiteRow key={site.id} site={site} locked={!!pending || !!editor}
              pending={pending === site.id} edit={() => open(site)}
              toggle={() => save({ paused: !site.paused }, site)} />)}
          </ul>}
        </>}
      </section>
    </>
  )
}
