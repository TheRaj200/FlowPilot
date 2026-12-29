import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Account } from '@flowpilot/shared/accounts'
import { accessPlan, schedules, supportsSchedule, type Plan, type Interval } from '@flowpilot/shared/plans'
import { website, type WebsiteInfo, type WebsiteInput } from '@flowpilot/shared/websites'
import { useCatalog } from '../plans/catalog.ts'
import { Icon } from '../../components/Icon.tsx'
import { Lake } from '../../components/Lake.tsx'
import { api, ApiError, getSession, sessionKey } from '../auth/api.ts'
import { dueLabel, refreshAfter, timeLabel } from '../audits/timing.ts'
import './websites.css'

type EditorProps = {
  site?: WebsiteInfo
  owner: string
  draft?: WebsiteInput
  count: number
  plan: Plan
  saving: boolean
  cancel?: () => void
  save: (data: WebsiteInput) => void
}

function looksPublic(input: string) {
  if (!input || /[\s\\]/.test(input) || /^[/?#]/.test(input)) return false
  try {
    const url = new URL(input.includes('://') ? input : 'https://' + input)
    const host = url.hostname.replace(/\.$/, '')
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.port &&
      host.includes('.') && !/\.(localhost|local|internal|home|lan|onion|\d+)$/i.test(host) &&
      host.split('.').every(part => /^[a-z\d]([a-z\d-]{0,61}[a-z\d])?$/.test(part))
  } catch {
    return false
  }
}

function SiteEditor({ site, owner, draft, count, plan, saving, cancel, save }: EditorProps) {
  const catalog = useCatalog()
  const [url, setUrl] = useState(draft?.url ?? site?.url ?? '')
  const initial = draft?.intervalMinutes ?? site?.intervalMinutes ?? 1440
  const [minutes, setMinutes] = useState<Interval>(supportsSchedule(plan, initial) ? initial : 1440)
  const [invalid, setInvalid] = useState(false)
  const address = useRef<HTMLInputElement>(null)
  const openedByUser = Boolean(cancel)
  useEffect(() => {
    if (openedByUser) address.current?.focus()
  }, [openedByUser])
  const unchanged = site?.url === url.trim() && site.intervalMinutes === minutes
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!looksPublic(url.trim())) {
      setInvalid(true)
      address.current?.focus()
      return
    }
    if (!saving && !unchanged) save({ url: url.trim(), intervalMinutes: minutes })
  }

  return (
    <form noValidate className="site-editor" onSubmit={submit} aria-busy={saving}>
      <div>
        <label className="field" htmlFor="website"><Icon name="globe" /> Website URL</label>
        <input id="website" ref={address} required type="text" inputMode="url" autoCapitalize="none"
          autoComplete="url" spellCheck={false} placeholder="example.com or https://example.com" value={url}
          aria-invalid={invalid} aria-describedby={invalid ? 'url-error' : undefined}
          onChange={event => { setUrl(event.target.value); setInvalid(false) }} disabled={saving} maxLength={2048} />
      </div>
      <fieldset disabled={saving}>
        <legend className="field"><Icon name="clock" /> Audit interval</legend>
        <div className="options">
          {schedules.map(schedule => {
            const locked = !supportsSchedule(plan, schedule.minutes)
            if (locked) {
              const suggestion = catalog.data?.find(item => supportsSchedule(item, schedule.minutes) &&
                (!item.siteLimit || item.siteLimit >= count) && (!plan.ai || item.ai))
              return <Link className="locked" key={schedule.minutes}
                to={suggestion ? '/billing?select=' + suggestion.id : '/billing'}
                state={{ owner, draft: { url: looksPublic(url.trim()) ? url.trim() : '', intervalMinutes: schedule.minutes, siteId: site?.id } }}
                aria-label={schedule.label + ' · Upgrade' + (suggestion ? ' to ' + suggestion.name : '')}
                onClick={e => { if (saving) e.preventDefault() }}>
                {schedule.label}
                <small><Icon name="lock" size={12} />{suggestion?.name ?? 'Upgrade'}</small>
              </Link>
            }
            return (
              <label key={schedule.minutes}>
                <input type="radio" className="sr-only" name="interval" value={schedule.minutes}
                  checked={minutes === schedule.minutes} onChange={() => setMinutes(schedule.minutes)} />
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
      {invalid && <p role="alert" id="url-error" className="form-error">Enter a public domain like example.com, without a login or custom port.</p>}
    </form>
  )
}

function LastAudit({ site }: { site: WebsiteInfo }) {
  if (!site.lastRunAt) return <div className="last-audit">
    <Icon name="clock" size={18} />{site.active ? 'First audit' : 'No results yet'}
  </div>
  return <div className="last-audit">
    {site.score != null && <span className="score-ring" aria-hidden="true">
      <svg viewBox="0 0 44 44" fill="none" strokeWidth="3">
        <circle cx="22" cy="22" r="19" stroke="var(--line)" />
        <circle cx="22" cy="22" r="19" pathLength="100" stroke="currentColor"
          strokeDasharray={site.score + ' 100'} strokeLinecap={site.score ? 'round' : 'butt'} />
      </svg>
      {site.score}
    </span>}
    <div>
      {site.score != null ? <strong>Last score<span className="sr-only"> {site.score} of 100</span></strong>
        : <strong className="form-error">Audit failed</strong>}
      <time dateTime={site.lastRunAt}>{dueLabel(site.lastRunAt)}</time>
    </div>
  </div>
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
          <p>URL reachable · <time dateTime={site.verifiedAt} title={verified.toLocaleString()}>
            {verified.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
          </time></p>
        </div>
      </div>
      <LastAudit site={site} />
      <div className="site-frequency">
        <Icon name="clock" size={17} /> {frequency}
        {paused ? <span title={site.pausedByPlan ? 'Check your website limit and edit the interval before resuming.' : undefined}>
          {site.pausedByPlan ? 'Paused by plan' : 'Paused'}</span> :
          <small>
            {site.retryAt ? <time dateTime={site.retryAt}>Retry at {timeLabel(site.retryAt)}</time> :
              site.active ? <span className="active-run">{site.active === 'running' ? 'Checking…' : 'Queued'}</span> :
                <time dateTime={site.nextRunAt}>Next {dueLabel(site.nextRunAt)}</time>}
          </small>}
      </div>
      <div className="site-actions">
        <Link className="report-link" to={'/websites/' + site.id}>View report <Icon name="arrow" size={16} /></Link>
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
  const plan = accessPlan(user)
  const location = useLocation()
  const navigate = useNavigate()
  const [draft, setDraft] = useState(() => location.state?.owner === user.id ? location.state.draft : null)
  const [added, setAdded] = useState('')
  const [notice, setNotice] = useState('')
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
  const editing = editor && editor !== 'new' ? editor :
    draft?.siteId ? sites.data?.find(site => site.id === draft.siteId) : undefined
  const showForm = empty || editor !== null || !!editing || (!!draft && !full && !draft.siteId)
  function clearDraft() {
    if (!draft) return
    setDraft(null)
    if (location.state?.draft) navigate('/dashboard', { replace: true, state: null })
  }

  function open(next: typeof editor) {
    setError('')
    clearDraft()
    setNotice('')
    setAdded('')
    setEditor(next)
  }

  async function save(input: WebsiteInput | { paused: boolean }, site?: WebsiteInfo) {
    if (pending) return
    setAdded('')
    setNotice('')
    setPending('paused' in input && site ? site.id : 'form')
    setError('')
    try {
      await client.cancelQueries({ queryKey })
      const result = site
        ? await send('websites/' + site.id, { ...input, version: site.version }, 'PATCH')
        : await send('websites', input)
      const saved = website.parse(result.data)
      client.setQueryData<WebsiteInfo[]>(queryKey, (old = []) =>
        site ? old.map(row => row.id !== site.id ? row : row.url === saved.url ? { ...row, ...saved } : saved) : [...old, saved])
      setEditor(null)
      clearDraft()
      if (!site) setAdded(saved.id)
      else setNotice('paused' in input ? (saved.paused ? 'Schedule paused.' : 'Schedule resumed.') : 'Website updated.')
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
            {(!full || added || showForm) && <Link to="/billing">Manage plan</Link>}
          </p>
        </div>
      </section>
      <section className="site-panel" aria-label="Website management">
        {sites.isPending && <p role="status">Loading websites…</p>}
        {sites.isError && <div role="alert" className="form-error">{sites.error.message}{' '}
          <button className="text-button" onClick={() => sites.refetch()}>Try again</button></div>}
        {sites.data && <>
          <div className="site-heading">
            <h2>{editing ? 'Edit website' : empty ? 'Add your first website' : showForm ? 'Add website' : 'Audit schedules'}</h2>
            {!showForm && !full && <button className="primary" onClick={() => open('new')} disabled={!!pending}>
              <Icon name="plus" /> Add website
            </button>}
          </div>
          {empty && <ol className="first-steps">
            <li>Add a public URL</li><li>First audit starts automatically</li><li>Open the report for your score and fixes</li>
          </ol>}
          {full && !showForm && !added && <div className="limit-message">
            <span>{plan.name} includes {plan.siteLimit} {plan.siteLimit === 1 ? 'website' : 'websites'}. Edit a URL to replace a site. Pausing keeps its slot.</span>
            <Link to="/billing">Upgrade for more <Icon name="arrow" size={15} /></Link>
          </div>}
          {showForm && <SiteEditor key={editing?.id ?? 'new'} site={editing} plan={plan} owner={user.id}
            draft={draft} count={editing ? count : count + 1}
            saving={pending === 'form'} cancel={empty ? undefined : () => open(null)}
            save={input => save(input, editing)} />}
          <span className="sr-only" role="status">
            {pending === 'form' ? 'Saving website' : pending ? 'Updating schedule' : ''}
          </span>
          {added && <div className="saved-site" role="status">
            <Icon name="check" /><span>Website added. {sites.data.find(row => row.id === added)?.active
              ? 'Your first audit is on its way.' : 'Your first audit has finished.'}</span>
            <Link to={'/websites/' + added}>Open live report <Icon name="arrow" size={16} /></Link>
          </div>}
          {notice && <p className="field-hint" role="status">{notice}</p>}
          {sites.data.some(row => row.pausedByPlan) && <p className="field-hint">For sites paused by your plan, choose a supported interval and free an active slot before resuming.</p>}
          {error && <p role="alert" className="form-error">{error}</p>}
          {!empty && <ul className="site-list">
            {sites.data.map(site => <SiteRow key={site.id} site={site} locked={!!pending || showForm}
              pending={pending === site.id} edit={() => open(site)}
              toggle={() => save({ paused: !site.paused }, site)} />)}
          </ul>}
        </>}
      </section>
    </>
  )
}
