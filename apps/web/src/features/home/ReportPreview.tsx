import type { RefObject } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon.tsx'

// An anonymized snapshot. The public page never requests a member's saved audit.
const scores = [
  { name: 'SEO', value: 58 },
  { name: 'Performance', value: 74 },
  { name: 'Accessibility', value: 45 },
  { name: 'Crawlability', value: 79 },
]

const findings = [
  {
    title: 'Give buttons accessible names', pages: 6, priority: 'High',
    evidence: 'Five of the eight homepage buttons had no detected text label.',
    fix: 'Give each button a visible label that describes its action. For an icon-only button, add an accessible name such as “Open menu”.',
    verify: 'Inspect each button in the browser’s accessibility tree and confirm its name describes the action.',
  },
  {
    title: 'Add page descriptions', pages: 6, priority: 'Medium',
    evidence: 'All six pages were missing a meta description.',
    fix: 'Write a unique summary of each page and add it to the head as a meta description.',
    verify: 'Run the next audit and open Pages to check the description for each URL.',
  },
  {
    title: 'Label form fields', pages: 2, priority: 'High',
    evidence: 'The contact and products pages each had two fields without a detected label.',
    fix: 'Connect each visible label to its field by matching the label’s for attribute to the field’s id.',
    verify: 'Select each label and check that it focuses the correct field.',
  },
]

function Scores() {
  return <>
    <div className="home-health">
      <div className="home-ring">
        <svg viewBox="0 0 108 108" aria-hidden="true">
          <circle cx="54" cy="54" r="50" />
          <circle cx="54" cy="54" r="50" pathLength="100" strokeDasharray="64 100" />
        </svg>
        64<span className="sr-only"> out of 100</span>
      </div>
      <div><h3>Website health</h3><p>6 pages checked <b>·</b> 30 findings</p></div>
    </div>
    <dl className="home-scores">
      {scores.map(({ name, value }) => <div key={name}>
        <dt>{name}</dt>
        <dd>{value}</dd>
        <dd aria-hidden="true"><span style={{ width: value + '%' }} /></dd>
      </div>)}
    </dl>
  </>
}

type Props = { dialog: RefObject<HTMLDialogElement | null>; openReport: () => void }

export function ReportPreview({ dialog, openReport }: Props) {
  return <section className="home-example" id="sample-report" aria-label="Sample report" tabIndex={-1}>
    <div className="home-proof">
      <div className="home-kicker">Sample report</div>
      <h2>Know what to<br />fix <em>first<span>.</span></em></h2>
      <p>An unlabeled button can leave screen reader users guessing. This audit flagged the issue on all six pages.</p>
      <button type="button" className="home-open" onClick={openReport} aria-haspopup="dialog">
        Open sample report <Icon name="arrow" size={17} />
      </button>
    </div>
    <div className="home-paper">
      <Scores />
      {findings.slice(0, 2).map(item => (
        <button key={item.title} type="button" className="home-fix" onClick={openReport} aria-haspopup="dialog">
          <span className={item.priority === 'Medium' ? 'is-med' : ''}>{item.priority} priority</span>
          <strong>{item.title}</strong>
          <small>{item.pages} pages</small><Icon name="arrow" size={17} />
        </button>
      ))}
    </div>
    <dialog className="home-dialog" aria-labelledby="example-title" ref={dialog}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}>
      <div>
        <header>
          <h2 id="example-title">Sample report</h2>
          <button onClick={() => dialog.current?.close()} aria-label="Close sample report"><Icon name="close" /></button>
        </header>
        <Scores />
        <h3>What to fix first</h3>
        {findings.map(({ title, pages, priority, evidence, fix, verify }, index) => (
          <details name="example-finding" key={title} open={index === 0}>
            <summary>
              <span>{title}<small>{priority} priority · {pages} pages</small></span>
              <Icon name="chevron" />
            </summary>
            <p>{evidence}</p><p>{fix}</p><p><strong>How to verify</strong> {verify}</p>
          </details>
        ))}
        <footer>
          <Link to="/plans">Compare plans</Link>
          <Link className="home-start" to="/signup">Start free <Icon name="arrow" /></Link>
        </footer>
      </div>
    </dialog>
  </section>
}
