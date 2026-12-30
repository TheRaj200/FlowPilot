import { useState } from 'react'
import { toast } from 'react-hot-toast'
import type { Report, Suggestions } from '@flowpilot/shared/audits'
import { Icon } from '../../components/Icon.tsx'
import { Coverage } from './Overview.tsx'
import { timeLabel } from './timing.ts'
import './fixes.css'

export function Fixes({ report, ai, request }: {
  report: Report
  ai: Suggestions
  request: () => Promise<void>
}) {
  const [pending, setPending] = useState(false)
  const [copy, setCopy] = useState('')
  const [error, setError] = useState('')

  async function generate() {
    setPending(true)
    setError('')
    try {
      await request()
      toast.success('AI fixes queued.')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not request AI fixes.'
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  if (ai.status === 'queued' || ai.status === 'running') {
    return <div className="fix-state" role="status">
      {ai.retryAt ? <>
        <Icon name="clock" />
        <p>{ai.error} Retrying at <time dateTime={ai.retryAt}>{timeLabel(ai.retryAt)}</time>.</p>
      </> : <><span className="site-progress" /><p>Preparing fixes from this report…</p></>}
    </div>
  }
  if (ai.status !== 'ready') {
    return <div className="fix-state">
      <p role="status">{error || ai.error || 'Get prioritized fixes for this saved report.'}</p>
      <button type="button" className="text-button" onClick={generate} disabled={pending}>
        <Icon name={ai.status === 'failed' ? 'reset' : 'feather'} size={16} />
        {pending ? 'Queuing…' : ai.status === 'failed' ? 'Retry AI fixes' : 'Generate fixes'}
      </button>
    </div>
  }
  if (!ai.items.length) return <>
    <Coverage report={report} />
    <div className="empty-fixes"><h3>No fixes generated</h3>
      <p>{report.issues.length ? 'No suggestions were returned for this report.' :
        'The measured checks found no issues to send to Gemini. Open Pages to see which content was checked.'}</p>
    </div>
  </>

  return <div className="fix-list">
    {ai.items.map((item, index) => {
      const finding = report.issues.find(issue => issue.id === item.issueId)
      if (!finding) return null
      const affected = report.issues.filter(issue => issue.title === finding.title)
      return (
        <details className="fix" key={item.issueId} open={index === 0}>
          <summary>
            <span className="fix-rank">{String(index + 1).padStart(2, '0')}</span>
            <strong>{item.headline}</strong>
            <span className="fix-category">{finding.category}</span>
            <Icon name="chevron" />
          </summary>
          <div className="fix-body">
            <div>
              <span className={'severity ' + finding.severity}>{finding.severity} priority</span>
              <p>{item.action}</p>
              <div className="fix-verify"><Icon name="check" size={16} /><span><strong>Verify</strong> {item.verify}</span></div>
              <button className="text-button" onClick={async () => {
                try {
                  await navigator.clipboard.writeText([item.headline, item.action, item.verify].join('\n'))
                  setCopy(item.issueId)
                  toast.success('Copied fix to clipboard.')
                } catch {
                  setCopy('failed-' + item.issueId)
                  toast.error('Select the text to copy.')
                }
              }}>{copy === item.issueId ? 'Copied' : copy === 'failed-' + item.issueId ? 'Select the text to copy' : 'Copy fix'}</button>
            </div>
            <div className="fix-source">
              <strong>{finding.title}</strong>
              {affected.map(issue => (
                <div key={issue.id}>
                  <a href={issue.url} target="_blank" rel="noreferrer" title={issue.url}>
                    {new URL(issue.url).pathname}<Icon name="external" size={14} />
                  </a>
                  <p>{issue.evidence}</p>
                </div>
              ))}
            </div>
          </div>
        </details>
      )
    })}
    <p className="fix-credit"><Icon name="feather" size={14} /> Suggested by Gemini · Ranked by impact</p>
  </div>
}
