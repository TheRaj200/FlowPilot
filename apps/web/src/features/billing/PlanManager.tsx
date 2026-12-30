import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-hot-toast'
import { offer, offerInput, type Offer, type OfferInput } from '@flowpilot/shared/billing'
import type { Account } from '@flowpilot/shared/accounts'
import { schedules } from '@flowpilot/shared/plans'
import { Icon } from '../../components/Icon.tsx'
import { Pagination, useDebounce } from '../../components/Pagination.tsx'
import { Skeleton } from '../../components/Skeleton.tsx'
import { api, ApiError, getSession, sessionKey } from '../auth/api.ts'
import { price } from './price.ts'
import './manager.css'

const path = 'admin/plans'
const interval = (row: Offer) => schedules.find(s => s.minutes === row.minInterval)?.label

function Editor({ row, close, submit }: {
  row?: Offer; close: () => void; submit: (values: OfferInput) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [unlimited, setUnlimited] = useState(row?.siteLimit === null)
  const builtin = row && !row.id.startsWith('plan_')
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('name') ?? '').trim()
    if (name.length < 2 || name.length > 30) return setError('Enter a plan name between 2 and 30 characters.')
    const rupees = String(fields.get('rupees'))
    if (!/^\d+(\.\d{1,2})?$/.test(rupees) || Number(rupees) < 1 || Number(rupees) > 100000) {
      return setError('Enter ₹1 to ₹1,00,000 with up to two decimal places.')
    }
    const amount = Math.round(Number(rupees) * 100)
    const parsed = offerInput.safeParse({
      name, amount, minInterval: Number(fields.get('interval')),
      siteLimit: unlimited ? null : Number(fields.get('limit')), ai: fields.has('ai'),
      priority: fields.has('priority'), visible: fields.has('visible'),
    })
    if (!parsed.success) return setError('Use a 2–30 character name, a valid monthly price and a whole website limit.')
    setBusy(true)
    setError('')
    try { await submit(parsed.data) }
    catch (e) {
      setBusy(false)
      setError(e instanceof Error ? e.message : 'Could not save the plan.')
    }
  }

  return (
    <dialog ref={dialog} className="bill-dialog plan-editor" aria-labelledby="editor-title"
      onCancel={event => busy ? event.preventDefault() : close()}>
      <h2 id="editor-title">{row ? 'Edit ' + row.name : 'Create plan'}</h2>
      {builtin && <p className="replacement">Only the monthly price is editable. Create a new plan to change limits or features.</p>}
      <form noValidate onSubmit={save}>
        <div className="plan-fields">
          <label>Plan name<input name="name" required minLength={2} maxLength={30} readOnly={builtin} tabIndex={builtin ? -1 : undefined}
            autoComplete="off" placeholder="Studio" defaultValue={row?.name} /></label>
          <label>Monthly price (₹)<input name="rupees" type="number" min="1" max="100000" step="0.01"
            autoFocus={Boolean(builtin)} autoComplete="off" inputMode="decimal" placeholder="349" required defaultValue={row ? row.amount / 100 : ''} /></label>
        </div>
        <fieldset disabled={builtin} className={builtin ? 'preset' : ''}>
          <div className="limit-row">
            <label>Websites<input type="number" name="limit" inputMode="numeric" min={1} max={100000}
              disabled={unlimited} defaultValue={row?.siteLimit ?? 1} required={!unlimited} /></label>
            <label className="plan-switch"><input type="checkbox" checked={unlimited}
              onChange={e => setUnlimited(e.target.checked)} />Unlimited</label>
          </div>
          <fieldset><legend>Fastest audit</legend>
            <div className="options">{schedules.map(s =>
              <label key={s.minutes}><input className="sr-only" type="radio" name="interval" value={s.minutes}
                defaultChecked={(row?.minInterval ?? 60) === s.minutes} />{s.label}</label>)}</div>
          </fieldset>
          <div className="plan-options">
            <label className="plan-switch"><input type="checkbox" name="ai" defaultChecked={row?.ai ?? true} />AI fixes</label>
            <label className="plan-switch"><input type="checkbox" name="priority" defaultChecked={row?.priority} />Priority queue</label>
          </div>
          <label className="plan-switch"><input type="checkbox" name="visible" defaultChecked={row?.visible ?? true} />
            Show in plan finder and billing</label>
        </fieldset>
        {builtin && row && <>
          <input type="hidden" name="interval" value={row.minInterval} />
          <input type="hidden" name="limit" value={row.siteLimit ?? ''} />
          {row.ai && <input type="hidden" name="ai" />}
          {row.priority && <input type="hidden" name="priority" />}
          <input type="hidden" name="visible" />
          <p>{row.siteLimit ?? 'Unlimited'} websites · {interval(row)} · AI fixes{row.priority && ' · Priority queue'}</p>
        </>}
        {row && <p className="plan-hint">Changes apply to new checkouts and renewals.</p>}
        {error && <div role="alert" className="form-error">{error}</div>}
        <div className="editor-actions">
          <button type="button" className="text-button" disabled={busy} onClick={close}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? 'Saving…' : row ? 'Save changes' : 'Save plan'}<Icon name="check" /></button>
        </div>
      </form>
    </dialog>
  )
}

export function PlanManager({ user }: { user: Account }) {
  const client = useQueryClient()
  const key = ['admin', user.id, 'plans']
  const [editing, setEditing] = useState<Offer | 'new' | null>(null)
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search, 300)
  const [paging, setPaging] = useState({ key: '', page: 1 })
  const page = paging.key === debouncedSearch ? paging.page : 1
  const setPage = (next: number) => setPaging({ key: debouncedSearch, page: next })
  const list = useQuery({ queryKey: key, retry: false,
    queryFn: async () => offer.array().parse((await api(path)).data) })
  const filteredPlans = list.data?.filter(item =>
    item.name.toLowerCase().includes(debouncedSearch.trim().toLowerCase())) ?? []
  const pageSize = 8
  const totalPages = Math.max(1, Math.ceil(filteredPlans.length / pageSize))
  const visiblePlans = filteredPlans.slice((page - 1) * pageSize, page * pageSize)
  const row = editing && editing !== 'new' ? editing : undefined
  async function save(input: OfferInput) {
    const write = () => row ? api(path + '/' + row.id, { ...input, version: row.version }, 'PATCH') : api(path, input)
    let result
    try { result = await write() }
    catch (error) {
      if (error instanceof ApiError && error.code === 'PLAN_CONFLICT') await list.refetch()
      if (!(error instanceof ApiError) || error.code !== 'SESSION_EXPIRED') throw error
      const session = await getSession()
      client.setQueryData(sessionKey, session)
      if (session?.id !== user.id || session.role !== 'admin') throw error
      result = await write()
    }
    client.setQueryData(key, offer.array().parse(result.data))
    client.removeQueries({ queryKey: ['plans'] })
    client.removeQueries({ queryKey: ['billing'] })
    setNotice(input.name + (input.visible ? ' saved.' : ' hidden from new checkouts.'))
    toast.success(input.name + (input.visible ? ' saved.' : ' hidden from new checkouts.'))
    setEditing(null)
  }
  return (
    <section className="manager" aria-label="Plan management">
      <div className="manager-head">
        <p className="admin-sub">Configure monthly prices in INR, site limits, and feature availability.</p>
        <div className="member-toolbar">
          {(list.data?.length ?? 0) > 4 && <input id="plan-search" name="planSearch" type="search" autoComplete="off"
            placeholder="Search plans" aria-label="Search plans" value={search} onChange={e => setSearch(e.target.value)} />}
          <button className="primary" onClick={() => setEditing('new')}><Icon name="plus" />New plan</button>
        </div>
      </div>
      {notice && <p className="sr-only" role="status">{notice}</p>}
      <div className="admin-card admin-list-card">
        {list.isPending && <Skeleton variant="list" />}
        {list.isError && <p role="alert">Plans unavailable. <button className="text-button" onClick={() => list.refetch()}>Try again</button></p>}
        {!list.isPending && !visiblePlans.length && <p className="admin-empty">No plans match your search.</p>}
        <ul>{visiblePlans.map(item => <li key={item.id}>
          <div className="plan-summary">
            <div className="plan-title-row">
              <strong>{item.name}</strong>
              <span className={'admin-pill' + (item.visible ? '' : ' is-muted')}>{item.visible ? 'Published' : 'Hidden'}</span>
            </div>
            <p>{item.siteLimit ?? 'Unlimited'} {item.siteLimit === 1 ? 'website' : 'websites'} · {interval(item)}
              {item.ai && ' · AI fixes'}{item.priority && ' · Priority queue'}</p>
          </div>
          <strong className="admin-price">{price(item.amount)}</strong>
          {item.id === 'Free' ? <span className="admin-pill is-muted">Default</span> :
            <button className="admin-btn is-pine" aria-label={'Edit ' + item.name} onClick={() => setEditing(item)}><Icon name="edit" size={15} />Edit</button>}
        </li>)}</ul>
        <Pagination page={page} totalPages={totalPages} total={filteredPlans.length} pageSize={pageSize} onChange={setPage} />
      </div>
      {editing && <Editor row={row} submit={save} close={() => setEditing(null)} />}
    </section>
  )
}
