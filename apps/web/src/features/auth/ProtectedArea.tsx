import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { AuditPage } from '../audits/AuditPage.tsx'
import type { Account } from '@flowpilot/shared/accounts'
import { Header } from '../../components/Header.tsx'
import { Icon } from '../../components/Icon.tsx'
import { Websites } from '../websites/Websites.tsx'
import { Billing } from '../billing/Billing.tsx'
import { PlanManager } from '../billing/PlanManager.tsx'
import { api, replaceSession, useSession, ApiError } from './api.ts'

function Overview({ user }: { user: Account }) {
  return (
    <>
      <Websites key={user.id} user={user} />
      <details className="profile account-panel">
        <summary>Account <span>{user.email}</span><Icon name="chevron" /></summary>
        <dl>
          <div><dt>Current plan</dt><dd>{user.plan}</dd></div>
          <div><dt>Role</dt><dd>{user.role === 'admin' ? 'Administrator' : 'User'}</dd></div>
          <div><dt>Password</dt><dd><Link to="/forgot-password">Reset password <Icon name="arrow" /></Link></dd></div>
        </dl>
      </details>
    </>
  )
}

type Member = Account & { disabled: boolean }

function Members({ user }: { user: Account }) {
  const [confirm, setConfirm] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const session = useSession()
  const members = useQuery<Member[]>({
    queryKey: ['admin', user.id],
    queryFn: async () => (await api('admin/users')).data,
    retry: false,
  })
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
      <h2>Accounts</h2>
      {members.isLoading && <p role="status">Loading accounts…</p>}
      {members.isError && <p role="alert">{members.error.message} <button className="text-button"
        onClick={async () => { await session.refetch(); await members.refetch() }}>Try again</button></p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {members.data?.length === 0 && <p>No registered accounts yet.</p>}
      <ul>
        {members.data?.map(member => <li key={member.id}>
          <div><strong>{member.email}</strong>
            <p>{member.plan} · {member.role === 'admin' ? 'Administrator' : 'User'}</p>
          </div>
          {member.id === user.id ? <span>You</span> : member.disabled ? <span role="status">Disabled</span> :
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
  const client = useQueryClient()
  const navigate = useNavigate()
  const session = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (session.isPending) return <p className="message" role="status">Loading account…</p>
  if (session.isError) return <p className="message" role="alert">{session.error.message}{' '}
    <button className="text-button" onClick={() => session.refetch()}>Try again</button></p>
  const user = session.data
  if (!user) return <Navigate to="/login" replace />
  if (admin && user.role !== 'admin') return <Navigate to="/dashboard" replace />

  async function signOut() {
    setBusy(true)
    try {
      await api('auth/logout', {})
      await replaceSession(client, null)
      navigate('/login', { replace: true })
    } catch {
      setError('Could not sign out. Check your connection and try again.')
      setBusy(false)
    }
  }

  const title = admin ? 'Admin' : billing ? 'Billing' : websiteId ? 'Audit report' : 'Dashboard'
  return (
    <div className="window">
      <title>{title + ' · FlowPilot'}</title>
      <Header title={title}>
        {admin || billing || websiteId ? <Link to="/dashboard">Dashboard</Link> : <>
          <Link to="/billing">Billing</Link>
          {user.role === 'admin' && <Link to="/admin">Admin</Link>}
        </>}
        <button aria-label="Sign out" onClick={signOut} disabled={busy}>
          <Icon name="exit" /><span>{busy ? 'Signing out…' : 'Sign out'}</span>
        </button>
      </Header>
      {error && <p className="form-error message" role="alert">{error}</p>}
      <main>
        {websiteId ? <AuditPage key={user.id + websiteId} userId={user.id} plan={user.plan} siteId={websiteId} />
          : admin ? <><PlanManager user={user} /><Members user={user} /></>
          : billing ? <Billing key={user.id} user={user} />
          : <Overview user={user} />}
      </main>
    </div>
  )
}
