import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { AuditPage } from '../audits/AuditPage.tsx'
import type { Account } from '@flowpilot/shared/accounts'
import { Header } from '../../components/Header.tsx'
import { Icon } from '../../components/Icon.tsx'
import { Websites } from '../websites/Websites.tsx'
import { Billing } from '../billing/Billing.tsx'
import { PlanManager } from '../billing/PlanManager.tsx'
import { api, useSession, ApiError } from './api.ts'

function Welcome({ user }: { user: Account }) {
  const location = useLocation()
  const navigate = useNavigate()
  const state = location.state
  if (!state?.planUpdate || state.owner !== user.id || state.planUpdate !== user.plan) return null
  return <div className="success-strip" role="status">
    <Icon name="check" size={20} />
    <span><strong>{user.plan} plan active.</strong> {state.end ? 'Access until ' + state.end + '. No auto-debit.' : 'Your audit history is saved.'}</span>
    <button onClick={() => navigate(location.pathname + location.search, { replace: true, state: null })}>Dismiss</button>
  </div>
}

type Member = Account & { disabled: boolean }

function Members({ user }: { user: Account }) {
  const [confirm, setConfirm] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const session = useSession()
  const [filter, setFilter] = useState('All')
  const [search, setSearch] = useState('')
  const members = useQuery<Member[]>({
    queryKey: ['admin', user.id],
    queryFn: async () => (await api('admin/users')).data,
    retry: false,
  })
  const shown = members.data?.filter(row => row.email.toLowerCase().includes(search.trim().toLowerCase()) &&
    (filter === 'All' || row.disabled === (filter === 'Disabled')))
  async function disable() {
    setPending(true)
    setError('')
    try {
      await api('admin/users/' + confirm + '/disable', {})
      await members.refetch()
      setConfirm('')
    } catch (e) {
      if (e instanceof ApiError && e.code === 'SESSION_EXPIRED') await session.refetch()
      setError(e instanceof Error ? e.message : 'Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="profile members">
      <div className="member-toolbar">
        <h2>Accounts</h2>
        <input type="search" placeholder="Search by email" aria-label="Search by email" value={search}
          onChange={e => { setSearch(e.target.value); setConfirm('') }} />
        <div className="options" aria-label="Account status" role="group">
          {['All', 'Active', 'Disabled'].map(option => <label key={option}>
            <input type="radio" name="status" checked={filter === option} onChange={() => { setFilter(option); setConfirm('') }} />{option}
          </label>)}
        </div>
      </div>
      {members.isLoading && <p role="status">Loading accounts…</p>}
      {members.isError && <p role="alert">{members.error.message} <button className="text-button"
        onClick={async () => { await session.refetch(); await members.refetch() }}>Try again</button></p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {shown?.length === 0 && <p>No accounts match those filters.</p>}
      <ul>
        {shown?.map(member => <li key={member.id}>
          <div><strong>{member.email}</strong>
            <p>{member.plan} · {member.role === 'admin' ? 'Administrator' : 'User'}</p>
          </div>
          {member.id === user.id ? <span>You</span> : member.disabled ? <span className="disabled-note" role="status">Disabled · Sessions revoked. Re-enabling is unavailable.</span> :
            confirm === member.id ? <div className="confirmation">
              <span>Disable this account and end all its sessions?</span>
              <button className="text-button" disabled={pending} onClick={() => setConfirm('')}>Cancel</button>
              <button className="danger" disabled={pending} onClick={disable}>{pending ? 'Disabling…' : 'Confirm'}</button>
            </div> : <button className="danger" onClick={() => { setError(''); setConfirm(member.id) }}
              disabled={pending}>Disable</button>}
        </li>)}
      </ul>
    </section>
  )
}

export function ProtectedArea({ admin = false, billing = false }: { admin?: boolean; billing?: boolean }) {
  const { websiteId } = useParams()
  const session = useSession()
  const location = useLocation()
  if (session.isPending) return <p className="message" role="status">Loading account…</p>
  if (session.isError) return <p className="message" role="alert">{session.error.message}{' '}
    <button className="text-button" onClick={() => session.refetch()}>Try again</button></p>
  const user = session.data
  if (!user) return <Navigate to={'/login' + (billing ? location.search.replace('select=', 'plan=') : '')} replace />
  if (admin && user.role !== 'admin') return <Navigate to="/dashboard" replace />

  const title = admin ? 'Admin' : billing ? 'Billing' : websiteId ? 'Audit report' : 'Dashboard'
  return (
    <div className="window">
      <title>{title + ' · FlowPilot'}</title>
      <Header title={title} />
      <main className="workspace" key={location.pathname}>
        <Welcome user={user} />
        {websiteId ? <AuditPage key={user.id + websiteId} userId={user.id} plan={user.plan} siteId={websiteId} />
          : admin ? <><PlanManager user={user} /><Members user={user} /></>
          : billing ? <Billing key={user.id} user={user} />
          : <Websites key={user.id} user={user} />}
      </main>
    </div>
  )
}
