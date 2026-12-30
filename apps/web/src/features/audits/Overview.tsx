import type { Report } from '@flowpilot/shared/audits'
import { Icon } from '../../components/Icon.tsx'

export function coverageLabel(report: Report) {
  if (report.coverage?.limited || (!report.coverage && report.pages.length === 1)) return 'Limited coverage'
  if (!report.coverage) return 'HTML sample'
  return report.pages.length === 1 ? 'Single page' : 'Sampled pages'
}

export function Coverage({ report }: { report: Report }) {
  const total = report.pages.length
  const rendered = report.pages.filter(page => page.source === 'rendered').length
  const limited = report.pages.filter(page => page.source === 'limited').length
  if (!report.coverage) return <p className="scope-note">
    <strong>Earlier HTML-only audit.</strong> This score covers {total === 1 ? 'one page' : total + ' pages'}.
    JavaScript content was not measured. The next scheduled run uses the updated crawler.
  </p>
  return <p className="scope-note">
    <strong>{total} {total === 1 ? 'page' : 'pages'} sampled</strong>
    {rendered > 0 && ' · ' + rendered + ' rendered with JavaScript'}
    {' · '}{report.coverage.sitemapUrls.toLocaleString()} sitemap URLs found
    {limited > 0 ? ' · ' + limited + (limited === 1 ? ' page' : ' pages') + ' returned only initial HTML.' :
      report.coverage.limited ? ' · Some requests could not be checked.' : ' · Score based on measured checks only.'}
  </p>
}

export function Overview({ report, findings, pages }: { report: Report; findings: (title?: string) => void; pages: () => void }) {
  const home = report.pages[0]
  const total = report.categories.reduce((n, item) => n + item.total, 0)
  const passed = report.categories.reduce((n, item) => n + item.passed, 0)
  const rules = [...new Set(report.issues.map(issue => issue.title))]
  const photos = report.pages.reduce((n, page) => n + page.images, 0)
  const missing = report.pages.reduce((n, page) => n + page.missingAlt, 0)
  return <div className="overview">
    <section>
      <div className="overview-title"><h3>{rules.length ? 'What to fix first' : 'Checks passed'}</h3>
        <span>{passed} of {total} passed</span></div>
      {rules.length ? <>
        {rules.slice(0, 3).map(title => {
          const rows = report.issues.filter(row => row.title === title)
          return <button className="issue-preview" onClick={() => findings(title)} key={title}>
            <span className={'severity ' + rows[0].severity}>{rows[0].severity}</span>
            <strong>{title}</strong><small>{rows.length} {rows.length === 1 ? 'finding' : 'findings'}</small>
            <Icon name="arrow" size={16} />
          </button>
        })}
        <button className="text-button" onClick={() => findings()}>See all findings <Icon name="arrow" size={16}/></button>
      </> : <>
        <p>{report.coverage?.limited || !report.coverage
          ? 'No issues found in the available content. Check Pages to see what was measured.'
          : 'All measured checks passed on the sampled pages.'}</p>
        <dl className="observations">
          <div><dt>Homepage</dt><dd>{home.https ? 'HTTPS' : 'HTTP'} · {home.status}</dd></div>
          <div><dt>Heading structure</dt><dd>{home.headings[0]} H1 · {home.headingSkips} skipped levels</dd></div>
          <div><dt>Structured data</dt><dd>{home.structuredData ? 'Detected' : 'Not detected'}</dd></div>
        </dl>
      </>}
      <p>{photos ? photos + ' image elements · ' + missing + ' missing alt attributes' : 'No images detected in this sample.'}
        {' · '}{report.links.length} internal paths checked</p>
    </section>
    <section>
      <div className="overview-title"><h3>Homepage</h3>
        <button className="text-button" onClick={pages}>Page details <Icon name="arrow" size={16}/></button>
      </div>
      <a className="home-address" href={home.url} target="_blank" rel="noreferrer">{home.url}<Icon name="external" size={14}/></a>
      <strong className="home-title">{home.title || 'Missing page title'}</strong>
      <p>{home.description || 'No meta description found.'}</p>
      <dl className="timings">
        <div><dt>HTML response</dt><dd>{home.responseMs.toLocaleString()} ms</dd></div>
        <div><dt>HTML size</dt><dd>{Math.ceil(home.bytes / 1024)} KiB</dd></div>
        <div><dt>Headings</dt><dd>{home.headings.reduce((a, b) => a + b, 0)}</dd></div>
      </dl>
    </section>
  </div>
}
