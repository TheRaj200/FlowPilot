import { useState } from 'react'
import type { Report, Suggestions } from '@flowpilot/shared/audits'
import { Icon } from '../../components/Icon.tsx'
import { timeLabel } from './timing.ts'
import './fixes.css'

export function Fixes({ report, ai, request }: {
  report: Report
  ai: Suggestions
  request: () => Promise<void>
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function generate() {
    setPending(true)
    setError('')
    try {
      await request()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request AI fixes.')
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
  if (!ai.items.length) return <p className="audit-note">No issues to address in this sample.</p>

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
              <p>{item.action}</p>
              <div className="fix-verify"><Icon name="check" size={16} /><span><strong>Verify</strong> {item.verify}</span></div>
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
