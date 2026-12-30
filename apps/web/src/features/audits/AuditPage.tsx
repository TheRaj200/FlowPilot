import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'react-hot-toast'
import { Overview, Coverage, coverageLabel } from './Overview.tsx'
import { RunPicker, when } from './RunPicker.tsx'
import { useCatalog } from '../plans/catalog.ts'
import { price } from '../billing/price.ts'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { history, runDetail, type Report, type RunSummary, type Sample, type Suggestions } from '@flowpilot/shared/audits'
import type { Account } from '@flowpilot/shared/accounts'
import { api, ApiError, getSession, sessionKey } from '../auth/api.ts'
import { Icon } from '../../components/Icon.tsx'
import { Woodcut } from '../../components/Woodcut.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { Skeleton } from '../../components/Skeleton.tsx'
import { refreshAfter, timeLabel } from './timing.ts'
import { Fixes } from './Fixes.tsx'
import './audits.css'

const working = (run?: RunSummary) => run?.status === 'queued' || run?.status === 'running'
const pathOf = (address: string) => new URL(address).pathname

function PageMeasurements({ report }: { report: Report }) {
  return report.pages.map((page, i) => (
    <details className="audit-page" key={page.url} open={i === 0}>
      <summary><strong>{pathOf(page.url) === '/' ? 'Homepage' : pathOf(page.url)}</strong>
        <span>{page.https ? 'HTTPS' : 'HTTP'} {page.status}</span>
        <span>{page.responseMs.toLocaleString()} ms</span>
        <span>{Math.ceil(page.bytes / 1024)} KiB</span><Icon name="chevron" />
      </summary>
      <dl>
        <div><dt>Address</dt><dd>{page.url}</dd></div>
        <div><dt>Content</dt><dd>{page.source === 'rendered' ? 'Rendered JavaScript' : page.source === 'limited' ? 'Initial HTML · Limited coverage' : 'Initial HTML'}</dd></div>
        <div><dt>Title · {page.title.length} chars</dt><dd>{page.title || 'Missing'}</dd></div>
        <div><dt>Meta · {page.description.length} chars</dt><dd>{page.description || 'Missing'}</dd></div>
        <div><dt>Headings</dt><dd className="heading-counts">{page.headings.map((count, i) =>
          <span key={i}>H{i + 1} × {count}</span>)}</dd></div>
        <div><dt>Images</dt><dd>{page.images} total · {page.missingAlt} missing the alt attribute</dd></div>
        <div><dt>Schema.org</dt><dd>{page.structuredData ? 'Detected' : 'Not detected'}</dd></div>
        {page.metadata && <>
          <div><dt>Canonical</dt><dd>{page.metadata.canonical ?? 'Not detected'}</dd></div>
          <div><dt>Indexing</dt><dd>{page.metadata.noindex ? 'Meta noindex detected' : 'No meta noindex detected'}</dd></div>
          <div><dt>Open Graph</dt><dd>{page.metadata.openGraph ? 'Title and description detected' : 'Incomplete or missing'}</dd></div>
          <div><dt>Resources</dt><dd>{page.metadata.scripts} script sources · {page.metadata.styles} stylesheets</dd></div>
          <div><dt>Controls</dt><dd>{page.metadata.inputs} fields · {page.metadata.buttons} buttons · {page.metadata.unlabeledInputs + page.metadata.unlabeledButtons} labels to review</dd></div>
          <div><dt>Internal paths</dt><dd>{page.metadata.internal} eligible paths detected</dd></div>
        </>}
      </dl>
    </details>
  ))
}

// Presentation-only fixture. Keep sample values out of saved reports and scoring.
const pageSpeedSample = [
  ['Largest Contentful Paint', '2.1 s'],
  ['Interaction to Next Paint', '180 ms'],
  ['Cumulative Layout Shift', '0.06'],
]

function PageSpeedPreview() {
  return (
    <details className="vitals-preview">
      <summary>PageSpeed Insights <span>Static demo · Not measured</span><Icon name="chevron" /></summary>
      <p>These example Core Web Vitals are the same for every site. They do not affect your score.</p>
      <dl>
        {pageSpeedSample.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
    </details>
  )
}

function CrawlCheck({ item, title }: { item: Sample; title: string }) {
  return <li className="crawl-check">
    <div><strong>{title}</strong><p>{item.url}</p></div>
    <span className={item.reason ? 'attention' : ''}>{item.reason ?? 'HTTP ' + item.status}</span>
  </li>
}

const panels = ['Overview', 'Findings', 'AI fixes', 'Pages', 'Technical'] as const

function Upgrade({ siteId, runId }: { siteId: string; runId: string }) {
  const catalog = useCatalog()
  const suggested = catalog.data?.find(offer => offer.ai)
  const query = new URLSearchParams({ site: siteId, run: runId })
  if (suggested) query.set('select', suggested.id)
  return <div className="ai-preview">
    <div><h3>Turn findings into fixes</h3>
      <p>Get a prioritized action and a way to verify each fix. You’ll return to this audit after upgrading.</p>
    </div>
    <Link className="primary" to={'/billing?' + query}>
      {suggested ? 'Review ' + suggested.name + ' · ' + price(suggested.amount) + '/mo' : 'Explore AI plans'} <Icon name="arrow" size={17} />
    </Link>
  </div>
}

function Results({ report, ai, request, siteId, runId }: {
  report: Report; ai: Suggestions | null; request: () => Promise<void>; siteId: string; runId: string
}) {
  const [params, setParams] = useSearchParams()
  const [panel, setPanel] = useState<typeof panels[number]>(params.get('panel') === 'ai' ? 'AI fixes' : 'Overview')
  const [severity, setSeverity] = useState('All')
  const [category, setCategory] = useState('All')
  const [rule, setRule] = useState('')
  const filtered = report.issues.filter(row => (!rule || rule === row.title) && (severity === 'All' || row.severity === severity) &&
    (category === 'All' || row.category === category))
  const filterKey = `${severity}|${category}|${rule}`
  const [findingsPaging, setFindingsPaging] = useState({ key: 'All|All|', page: 1 })
  const findingsPage = findingsPaging.key === filterKey ? findingsPaging.page : 1
  const setFindingsPage = (next: number) => setFindingsPaging({ key: filterKey, page: next })
  const findingsPerPage = 10
  const findingsPages = Math.max(1, Math.ceil(filtered.length / findingsPerPage))
  const visibleFindings = filtered.slice((findingsPage - 1) * findingsPerPage, findingsPage * findingsPerPage)
  const [linksPage, setLinksPage] = useState(1)
  const linksPerPage = 10
  const linksPages = Math.max(1, Math.ceil(report.links.length / linksPerPage))
  const visibleLinks = report.links.slice((linksPage - 1) * linksPerPage, linksPage * linksPerPage)
  function show(name: typeof panels[number]) {
    setPanel(name)
    if (params.has('panel') && name !== 'AI fixes') {
      params.delete('panel')
      setParams(params, { replace: true })
    }
  }
  const counts = { Overview: undefined, Findings: report.issues.length, Pages: report.pages.length,
    'AI fixes': ai?.items.length || undefined, Technical: undefined }
  return (
    <>
      <section className="audit-metrics" aria-label="Category scores">
        {report.categories.map(category => (
          <div key={category.name} title={category.total ? category.passed + ' of ' + category.total + ' checks passed' : 'No applicable checks'}>
            <div className="metric-label"><span>{category.name}</span><strong>{category.score ?? 'N/A'}</strong></div>
            <div className={'metric-line' + (category.passed < category.total ? ' needs-review' : '')}>
              {category.score !== null && <span style={{ width: category.score + '%' }} />}
            </div>
            <p className="metric-note">{category.total ? category.passed + ' of ' + category.total + ' checks passed'
              : 'No applicable checks · excluded from score'}</p>
          </div>
        ))}
      </section>
      <section className="audit-results" aria-label="Report details">
        <div className="audit-switch has-fixes">
          {panels.map(name => (
            <button key={name} aria-pressed={name === panel} onClick={() => show(name)}>
              {name === 'AI fixes' && (ai?.status === 'queued' || ai?.status === 'running'
                ? <i className="site-progress" aria-hidden="true" /> : <Icon name={ai ? 'feather' : 'lock'} size={16} />)}
              {name}{counts[name] !== undefined &&
                <span className={name === 'AI fixes' ? 'fix-count' : undefined}>{counts[name]}</span>}
            </button>
          ))}
        </div>
        {ai && <span className="sr-only" role="status">
          {ai.status === 'ready' && ai.items.length > 0 ? ai.items.length + ' AI fixes ready' :
            ai.status === 'queued' || ai.status === 'running' ? 'Preparing AI fixes' : ''}
        </span>}
        <div key={panel} className="audit-list">
          {panel === 'Overview' && <>
            <Coverage report={report} />
            <Overview report={report} findings={title => { setRule(title ?? ''); setCategory('All'); setSeverity('All'); show('Findings') }} pages={() => show('Pages')} />
          </>}
          {panel === 'AI fixes' && !ai && <Upgrade siteId={siteId} runId={runId} />}
          {panel === 'AI fixes' && ai && <Fixes report={report} ai={ai} request={request} />}
          {panel === 'Findings' && (report.issues.length ? <>
            {rule ? <div className="overview-title selected-rule">
              <strong>{rule} · {filtered.length}</strong>
              <button className="text-button" onClick={() => setRule('')}>Show all findings</button>
            </div> : <div className="finding-filters">
              <div role="group" aria-label="Severity">
                {['All', 'high', 'medium', 'low'].map(option =>
                  <button key={option} aria-pressed={severity === option} onClick={() => setSeverity(option)}>{option}</button>)}
              </div>
              <div role="group" aria-label="Category">
                {['All', ...new Set(report.issues.map(row => row.category))].map(option =>
                  <button key={option} aria-pressed={category === option} onClick={() => setCategory(option)}>{option === 'All' ? 'All categories' : option}</button>)}
              </div>
            </div>}
            {!filtered.length && <p className="audit-note">No findings match these filters.</p>}
            <ol>{visibleFindings.map(issue => <li key={issue.id} className="audit-finding">
              <span className={'severity ' + issue.severity}>{issue.severity}</span>
              <div><strong>{issue.title}</strong><p>{issue.evidence}</p></div>
              <span>{issue.category}</span>
              <a title={issue.url} href={issue.url} target="_blank" rel="noreferrer">{pathOf(issue.url)}<Icon name="external" size={14} /></a>
            </li>)}
          </ol>
            <Pagination page={findingsPage} totalPages={findingsPages} total={filtered.length} pageSize={findingsPerPage} onChange={setFindingsPage} />
          </> : <div className="audit-empty">
            <p className="audit-note">No findings — all measured checks passed on the sampled pages.</p>
            <button className="text-button" onClick={() => show('Pages')}>Inspect sampled pages <Icon name="arrow" size={16} /></button>
          </div>)}
          {panel === 'Pages' && <>
            <p className="audit-note">Times include the HTML download. Sizes exclude images, scripts and stylesheets.</p>
            <PageMeasurements report={report} />
            <PageSpeedPreview />
          </>}
          {panel === 'Technical' && <><ul>
            <li><Coverage report={report} /></li>
            {report.coverage && <li className="audit-note">{report.coverage.discoveredPaths} unique internal paths discovered · {report.links.length} sampled · {report.coverage.fromSitemap} selected from the sitemap</li>}
            <CrawlCheck title="Robots policy" item={report.robots} />
            <CrawlCheck title="Sitemap" item={report.sitemap} />
            {visibleLinks.map(link => <CrawlCheck key={link.url} title="Internal path" item={link} />)}
            {!report.links.length && <li className="audit-note">No eligible internal links found.</li>}
          </ul>
          <Pagination page={linksPage} totalPages={linksPages} total={report.links.length} pageSize={linksPerPage} onChange={setLinksPage} />
          </>}
        </div>
      </section>
    </>
  )
}

function ErrorMessage({ error, retry }: { error: Error; retry: () => void }) {
  return <p className="message" role="alert">{error.message} <button className="text-button" onClick={retry}>Try again</button></p>
}

export function AuditPage({ userId, siteId, plan }: { userId: string; siteId: string; plan: Account['plan'] }) {
  const client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const requested = params.get('run') ?? ''
  const selected = /^[a-f0-9]{24}$/.test(requested) ? requested : ''
  const setSelected = (id: string) => setParams(id ? { run: id } : {}, { replace: true })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const root = 'websites/' + encodeURIComponent(siteId) + '/runs'
  const key = ['audits', userId, siteId]

  async function send(path: string, body?: object) {
    try {
      return await api(root + path, body)
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'SESSION_EXPIRED') throw error
      const current = await getSession()
      client.setQueryData(sessionKey, current)
      if (current?.id !== userId) throw error
      return api(root + path, body)
    }
  }

  const list = useInfiniteQuery({
    queryKey: key,
    initialPageParam: '',
    queryFn: async ({ pageParam }) => history.parse((await send(pageParam ? '?before=' + pageParam : '')).data),
    getNextPageParam: page => page.hasMore ? page.runs.at(-1)?.id : undefined,
    refetchInterval: query => {
      const first = query.state.data?.pages[0]
      if (!first) return false
      const active = first.runs[0]
      if (first.paused && !working(active)) return false
      return refreshAfter(first.nextRunAt, working(active), active?.retryAt)
    },
    retry: 1,
  })
  const site = list.data?.pages[0]
  const rows = list.data?.pages.flatMap(page => page.runs) ?? []
  const latest = rows[0]
  const summary = selected ? rows.find(item => item.id === selected) : latest
  // An upgrade may return to a run older than the first history page.
  const detailId = selected || latest?.id
  const detail = useQuery({
    queryKey: [...key, detailId, plan],
    enabled: !!site && (summary?.status === 'completed' || (!!selected && !summary)),
    queryFn: async () => runDetail.parse((await send('/' + detailId)).data),
    refetchInterval: query => {
      const ai = query.state.data?.suggestions
      if (ai?.status !== 'queued' && ai?.status !== 'running') return false
      return ai.retryAt ? refreshAfter(ai.retryAt, true, ai.retryAt) : 2500
    },
    staleTime: 15_000, retry: 1,
  })
  const run = summary ?? detail.data
  async function requestFixes() {
    await send('/' + detailId + '/suggestions', {})
    await detail.refetch({ throwOnError: true })
  }
  const [now, setNow] = useState(() => Date.now())
  const due = site ? Date.parse(site.nextRunAt) : 0
  useEffect(() => {
    if (due <= now) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, due - Date.now()) + 100)
    return () => window.clearTimeout(timer)
  }, [due, now])

  async function request() {
    setBusy(true)
    setError('')
    try {
      await send('', {})
      setSelected('')
      toast.success('Audit queued.')
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Could not queue this audit.'
      setError(msg)
      toast.error(msg)
    } finally {
      await list.refetch()
      setBusy(false)
    }
  }

  if (list.isError && !site) return <ErrorMessage error={list.error} retry={() => list.refetch()} />
  if (!site) return <Skeleton variant="page" />
  const data = detail.data?.report
  const label = !run ? 'No audits' : run.retryAt ? 'Waiting' : run.status === 'queued' ? 'Queued' :
    run.status === 'running' ? 'Checking…' : run.status === 'failed' ? 'Failed' : run.score
  return (
    <>
      <section className="hero audit-hero">
        <Woodcut scene="cranes" />
        <div className="verdict" role="status">
          <Link className="crumb" to="/dashboard"><Icon name="back" size={16} />Dashboard</Link>
          <h2>{new URL(site.url).host}</h2>
          <div className={'name' + (typeof label === 'string' ? ' run-state' : '')} key={label}>
            {label}{run?.score != null && <small>/ 100</small>}
          </div>
          <p>{run?.score != null ? data ? data.issues.length + (data.issues.length === 1 ? ' finding' : ' findings') +
            ' · ' + coverageLabel(data) : 'Overall audit score' :
            working(run) ? 'Results appear here automatically.' : 'Website audit'}</p>
        </div>
      </section>
      <div className="run-bar">
        {run && <RunPicker rows={summary ? rows : [...rows, run]} run={run} select={setSelected}
          more={list.hasNextPage} loading={list.isFetchingNextPage} load={() => void list.fetchNextPage()} />}
        {selected && latest && selected !== latest.id &&
          <button className="text-button" onClick={() => setSelected('')}>View latest</button>}
        <div className="run-action">
          <div className="due-hint" role="status">{site.paused ? 'Schedule paused' : latest?.retryAt ?
            <><Icon name="clock" size={16} /><time dateTime={latest.retryAt}>Retry at {timeLabel(latest.retryAt)}</time></> :
            working(latest) ? <><span className="site-progress" /> {latest.status === 'queued' ? 'Audit queued' :
              latest.attempts > 1 ? 'Attempt ' + latest.attempts + ' in progress' : 'Audit in progress'}</> :
            due > now ? <time dateTime={site.nextRunAt}>Next audit {when(site.nextRunAt)}</time> : 'Ready to run'}</div>
          <Link className="schedule-link" to="/dashboard" state={{ owner: userId, draft: { siteId } }}>Edit schedule</Link>
          <button className="primary" onClick={request} disabled={busy || site.paused || working(latest) || due > now}
            title={due > now ? 'Manual re-runs open after the next scheduled interval.' : undefined}>
            {busy ? 'Queuing…' : 'Run audit'}<Icon name="arrow" size={16} />
          </button>
        </div>
      </div>
      {run && !working(run) && run.url !== site.url && (
        <p className="audit-note past-address" role="status">
          {latest?.url !== site.url ? 'No audit has completed for this address yet. ' : ''}
          This report checked a previous address, {run.url}.
        </p>
      )}
      {error && <p className="audit-note form-error" role="alert">{error}</p>}
      {list.isError && <ErrorMessage error={list.error} retry={() => list.refetch()} />}
      {run?.status === 'failed' && <p className="audit-note" role="alert">
        {run.error} {due > now && !site.paused ? 'You can re-run automatically at the next scheduled time or adjust the schedule.' : ''}
      </p>}
      {run?.retryAt && <p className="audit-note" role="status">{run.error} {site.paused
        ? 'Retries are paused.' : 'The next attempt is automatic.'}</p>}
      {run && run.attempts > 1 && !working(run) && (run.retries.length ?
        <details className="attempts">
          <summary>{run.status === 'completed' ? 'Completed' : 'Failed'} after {run.attempts} attempts <Icon name="chevron" size={16} /></summary>
          {run.retries.map(item => <p key={item.at}>
            <time dateTime={item.at}>{timeLabel(item.at)}</time> · {item.reason} Retry scheduled for {timeLabel(item.retryAt)}.
          </p>)}
        </details> : <p className="audit-note">{run.attempts} attempts</p>)}
      {run?.status === 'completed' && detail.isPending && <Skeleton variant="report" />}
      {detail.isError && <ErrorMessage error={detail.error} retry={() => detail.refetch()} />}
      {data && run && <Results siteId={siteId} runId={run.id} report={data} key={run.id} ai={detail.data?.suggestions ?? null} request={requestFixes} />}
    </>
  )
}
