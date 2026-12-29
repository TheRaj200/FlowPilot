import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { RunSummary } from '@flowpilot/shared/audits'
import { Icon } from '../../components/Icon.tsx'

const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
export const when = (iso: string) => date.format(new Date(iso))

type Props = {
  rows: RunSummary[]
  run: RunSummary
  select: (id: string) => void
  more: boolean
  loading: boolean
  load: () => void
}

export function RunPicker({ rows, run, select, more, loading, load }: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const offset = useRef(0)
  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    const options = root.current?.querySelectorAll<HTMLButtonElement>('.run-option')
    if (offset.current) {
      options?.[offset.current]?.focus()
      offset.current = 0
    } else root.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus()
  }, [open, rows.length])
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  function move(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      close()
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    if (!open) return setOpen(true)
    const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.run-options button:enabled'))
    const index = choices.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : index + (event.key === 'ArrowUp' ? -1 : 1)
    choices[(next + choices.length) % choices.length]?.focus()
  }

  return <div className="run-picker" ref={root} onKeyDown={move}>
    <button ref={trigger} className="run-trigger" aria-expanded={open} aria-controls={open ? 'run-options' : undefined}
      onClick={() => setOpen(!open)}>
      <Icon name="clock" size={17} /> Run history <time dateTime={run.createdAt}>{when(run.createdAt)}</time>
      <Icon name="chevron" size={16} />
    </button>
    {open && <div className="run-options" id="run-options" role="group" aria-label="Choose an audit">
      {rows.map((row, i) => <button key={row.id} className="run-option" aria-current={row.id === run.id}
        onClick={() => { select(i === 0 ? '' : row.id); close() }}>
        <span><time dateTime={row.createdAt}>{when(row.createdAt)}</time>
          <small>{i === 0 ? 'Latest · ' : ''}{row.retryAt ? 'Retry pending' : row.status}</small>
        </span>
        {row.score !== null && <strong>{row.score}<small>/100</small></strong>}
        {row.id === run.id && <Icon name="check" size={16} />}
      </button>)}
      {more && <button className="text-button" disabled={loading} onClick={() => { offset.current = rows.length; load() }}>
        {loading ? 'Loading…' : 'Load older runs'}
      </button>}
    </div>}
  </div>
}
