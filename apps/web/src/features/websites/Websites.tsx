import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-hot-toast'
import type { Account } from '@flowpilot/shared/accounts'
import { accessPlan, schedules, supportsSchedule, type Plan, type Interval } from '@flowpilot/shared/plans'
import { website, type WebsiteInfo, type WebsiteInput } from '@flowpilot/shared/websites'
import { useCatalog } from '../plans/catalog.ts'
import { Icon } from '../../components/Icon.tsx'
import { Woodcut } from '../../components/Woodcut.tsx'
import { Pagination, useDebounce } from '../../components/Pagination.tsx'
import { Skeleton } from '../../components/Skeleton.tsx'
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
  serverError?: string
  clearError?: () => void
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

function SiteEditor({ site, owner, draft, count, plan, saving, serverError, clearError, cancel, save }: EditorProps) {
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
  const errorText = invalid ? 'Enter a public domain like example.com, without a login or custom port.' : serverError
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
        <label className="field" htmlFor={site ? 'website-edit' : 'website'}><Icon name="globe" /> Website URL</label>
        <input id={site ? 'website-edit' : 'website'} ref={address} required type="text" inputMode="url" autoCapitalize="none"
          autoComplete="url" spellCheck={false} placeholder="example.com or https://example.com" value={url}
          aria-invalid={Boolean(errorText)} aria-describedby={errorText ? 'url-error' : undefined}
          onChange={event => { setUrl(event.target.value); setInvalid(false); clearError?.() }} disabled={saving} maxLength={2048} />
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
      {errorText && <p role="alert" id="url-error" className="form-error">{errorText}</p>}
    </form>
  )
}

function Modal({ busy, close, label, children }: { busy: boolean; close: () => void; label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className="bill-dialog site-modal" aria-labelledby={label}
      onCancel={event => busy ? event.preventDefault() : close()}>
      {children}
    </dialog>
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
      {site.score != null ? <strong>{site.limited ? 'Limited coverage' : 'Last score'}<span className="sr-only"> {site.score} of 100</span></strong>
        : <strong className="form-error">Audit failed</strong>}
      <time dateTime={site.lastRunAt}>{dueLabel(site.lastRunAt)}</time>
    </div>
  </div>
}

function SiteRow({ site, locked, pending, edit, remove, toggle }: {
  site: WebsiteInfo; locked: boolean; pending: boolean; edit: () => void; remove: () => void; toggle: () => void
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
          <p>Last verified · <time dateTime={site.verifiedAt} title={verified.toLocaleString()}>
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
        <Link className="report-link" to={'/websites/' + site.id}>
          {site.lastRunAt ? 'View report' : site.active ? 'View progress' : 'View details'} <Icon name="arrow" size={16} />
        </Link>
        <button type="button" className="text-button" title="Edit website" onClick={edit} disabled={locked}>
          <Icon name="edit" size={16} /> <span>Edit</span>
        </button>
        <button type="button" className="text-button danger" title="Delete website" onClick={remove} disabled={locked}>
          <Icon name="trash" size={16} /> <span>Delete</span>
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
  const client = useQueryClient()
  const queryKey = ['websites', user.id]
  const [editor, setEditor] = useState<WebsiteInfo | 'new' | null>(null)
  const [deleting, setDeleting] = useState<WebsiteInfo | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search, 300)
  const [paging, setPaging] = useState({ key: '', page: 1 })
  const page = paging.key === debouncedSearch ? paging.page : 1
  const setPage = (next: number) => setPaging({ key: debouncedSearch, page: next })

  async function send(path: string, body?: object, method?: 'POST' | 'PATCH' | 'DELETE') {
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
    queryKey: [...queryKey, page, debouncedSearch],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: '10' })
      if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim())
      const res = await send('websites?' + params)
      return {
        items: website.array().parse(res.data),
        meta: res.meta as {
          page: number; limit: number; total: number; totalPages: number
          allCount: number; activeCount: number; pausedByPlanCount: number
        },
      }
    },
    retry: false,
    refetchOnWindowFocus: !editor && !pending,
    refetchInterval: query => {
      if (editor || pending) return false
      const active = query.state.data?.items.filter(site => !site.paused)
      if (!active?.length) return false
      return active.reduce((soonest, site) =>
        Math.min(soonest, refreshAfter(site.nextRunAt, Boolean(site.active), site.retryAt)), 60_000)
    },
  })
  const rows = sites.data?.items ?? []
  const meta = sites.data?.meta
  const count = meta?.allCount ?? rows.length
  const empty = count === 0
  const full = plan.siteLimit !== null && count >= plan.siteLimit
  const used = plan.siteLimit === null ? count + ' added' : count > plan.siteLimit
    ? (meta?.activeCount ?? rows.filter(site => !site.paused).length) + ' of ' + plan.siteLimit + ' active'
    : count + ' of ' + plan.siteLimit + ' used'
  const faster = rows.filter(row => !row.paused && row.intervalMinutes > plan.minInterval)
  const frequency = schedules.find(row => row.minutes === plan.minInterval)?.label
  const editing = editor && editor !== 'new' ? editor :
    draft?.siteId ? rows.find(site => site.id === draft.siteId) : undefined
  const addModal = !empty && (editor === 'new' || (!!draft && !full && !draft.siteId))
  const modalOpen = Boolean(editing) || addModal
  function clearDraft() {
    if (!draft) return
    setDraft(null)
    if (location.state?.draft) navigate('/dashboard', { replace: true, state: null })
  }

  function open(next: typeof editor) {
    setError('')
    clearDraft()
    setAdded('')
    setDeleting(null)
    setEditor(next)
  }

  async function removeSite(site: WebsiteInfo) {
    if (pending) return
    setPending(site.id)
    setError('')
    try {
      await client.cancelQueries({ queryKey })
      await send('websites/' + site.id, undefined, 'DELETE')
      await client.invalidateQueries({ queryKey })
      client.removeQueries({ queryKey: ['audits', user.id, site.id] })
      setDeleting(null)
      toast.success('Website removed.')
    } catch (error) {
      if (error instanceof ApiError && ['SITE_NOT_FOUND', 'ACCOUNT_CHANGED'].includes(error.code)) {
        setDeleting(null)
        await Promise.all([sites.refetch(), client.invalidateQueries({ queryKey: sessionKey })])
      }
      const msg = error instanceof Error ? error.message : 'Please try again.'
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(null)
    }
  }

  async function save(input: WebsiteInput | { paused: boolean }, site?: WebsiteInfo) {
    if (pending) return
    setAdded('')
    setPending('paused' in input && site ? site.id : 'form')
    setError('')
    try {
      await client.cancelQueries({ queryKey })
      const result = site
        ? await send('websites/' + site.id, { ...input, version: site.version }, 'PATCH')
        : await send('websites', input)
      const saved = website.parse(result.data)
      await client.invalidateQueries({ queryKey })
      setEditor(null)
      clearDraft()
      if (!site) {
        setAdded(saved.id)
        toast.success('Website added — first audit queued.')
      } else {
        toast.success('paused' in input ? (saved.paused ? 'Schedule paused.' : 'Schedule resumed.') : 'Website updated.')
      }
    } catch (error) {
      if (error instanceof ApiError && ['SITE_CHANGED', 'SITE_NOT_FOUND', 'SITE_LIMIT', 'ACCOUNT_CHANGED'].includes(error.code)) {
        setEditor(null)
        await Promise.all([sites.refetch(), client.invalidateQueries({ queryKey: sessionKey })])
      }
      const msg = error instanceof Error ? error.message : 'Please try again.'
      setError(msg)
      if ('paused' in input) toast.error(msg)
    } finally {
      setPending(null)
    }
  }

  return (
    <>
      <section className="hero sites-hero">
        <Woodcut scene="sail" />
        <div className="verdict">
          <h2>{plan.name} plan</h2>
          <div className="name">Websites</div>
          <p>
            {sites.data && <span>{used}</span>}
            {(!full || added || empty) && <Link to="/billing">Manage plan</Link>}
          </p>
        </div>
      </section>
      <section className="site-panel" aria-label="Website management">
        {sites.isPending && <Skeleton variant="list" />}
        {sites.isError && <div role="alert" className="form-error">{sites.error.message}{' '}
          <button className="text-button" onClick={() => sites.refetch()}>Try again</button></div>}
        {sites.data && <>
          <div className="site-heading">
            <h2>{empty ? 'Add your first website' : 'Audit schedules'}</h2>
            <div className="site-toolbar">
              {(count > 1 || search) && <input id="site-search" name="siteSearch" type="search" autoComplete="off"
                placeholder="Search websites" aria-label="Search websites" value={search} onChange={e => setSearch(e.target.value)} />}
              {!empty && !full && <button className="primary" onClick={() => open('new')} disabled={!!pending}>
                <Icon name="plus" /> Add website
              </button>}
            </div>
          </div>
          {faster.length > 0 && location.state?.planUpdate === plan.name && !modalOpen &&
            <div className="saved-site">
              <Icon name="clock" />
              <span>{plan.name} includes {frequency?.toLowerCase()} audits. Existing schedules have stayed the same.</span>
              <button className="text-button" onClick={() => open(faster[0])}>Review schedule</button>
            </div>}
          {empty && <ol className="first-steps">
            <li>Add a public URL</li><li>First audit starts automatically</li><li>Open the report for your score and fixes</li>
          </ol>}
          {full && !empty && !added && <div className="limit-message">
            <span>{plan.name} includes {plan.siteLimit} {plan.siteLimit === 1 ? 'website' : 'websites'}. Edit or delete a site to free a slot.</span>
            <Link to="/billing">Upgrade for more <Icon name="arrow" size={15} /></Link>
          </div>}
          {empty && <SiteEditor key="new" plan={plan} owner={user.id}
            draft={draft?.siteId ? undefined : draft} count={1}
            saving={pending === 'form'} serverError={error} clearError={() => setError('')}
            save={input => save(input)} />}
          <span className="sr-only" role="status">
            {pending === 'form' ? 'Saving website' : pending ? 'Updating schedule' : ''}
          </span>
          {added && <div className="saved-site" role="status">
            <Icon name="check" /><span>Website added. {rows.find(row => row.id === added)?.active
              ? 'Your first audit is on its way.' : 'Your first audit has finished.'}</span>
            <Link to={'/websites/' + added}>Open live report <Icon name="arrow" size={16} /></Link>
          </div>}
          {(meta?.pausedByPlanCount ?? 0) > 0 && <p className="field-hint">For sites paused by your plan, choose a supported interval and free an active slot before resuming.</p>}
          {error && !empty && !modalOpen && !deleting && <p role="alert" className="form-error">{error}</p>}
          {!empty && !rows.length && debouncedSearch.trim() && <p className="field-hint">No websites match "{debouncedSearch.trim()}".</p>}
          {!empty && !!rows.length && <ul className="site-list">
            {rows.map(site => <SiteRow key={site.id} site={site} locked={!!pending}
              pending={pending === site.id} edit={() => open(site)}
              remove={() => { setError(''); setDeleting(site) }}
              toggle={() => save({ paused: !site.paused }, site)} />)}
          </ul>}
          {meta && <Pagination page={page} totalPages={meta.totalPages} total={meta.total} pageSize={10} onChange={setPage} />}
          {modalOpen && <Modal busy={pending === 'form'} close={() => open(null)} label="site-modal-title">
            <h2 id="site-modal-title">{editing ? 'Edit website' : 'Add website'}</h2>
            <SiteEditor key={editing?.id ?? 'new-modal'} site={editing} plan={plan} owner={user.id}
              draft={editing ? (draft?.siteId === editing.id ? draft : undefined) : (draft?.siteId ? undefined : draft)}
              count={editing ? count : count + 1}
              saving={pending === 'form'} serverError={error} clearError={() => setError('')}
              cancel={() => open(null)} save={input => save(input, editing)} />
          </Modal>}
          {deleting && <Modal busy={pending === deleting.id} close={() => setDeleting(null)} label="delete-site-title">
            <h2 id="delete-site-title">Delete {new URL(deleting.url).host}?</h2>
            <p>Scheduled audits will stop and all saved report history for this website will be removed.</p>
            {error && <p role="alert" className="form-error">{error}</p>}
            <div className="site-actions">
              <button type="button" className="text-button" disabled={pending === deleting.id} onClick={() => setDeleting(null)}>Cancel</button>
              <button type="button" className="primary danger-btn" disabled={pending === deleting.id} onClick={() => removeSite(deleting)}>
                {pending === deleting.id ? 'Deleting…' : 'Delete website'}
              </button>
            </div>
          </Modal>}
        </>}
      </section>
    </>
  )
}
