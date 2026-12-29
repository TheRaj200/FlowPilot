import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, useNavigate } from 'react-router'
import { plans, schedules } from '@flowpilot/shared/plans'
import type { Account } from '@flowpilot/shared/accounts'
import { Header } from '../../components/Header.tsx'
import { Icon } from '../../components/Icon.tsx'
import { Lake } from '../../components/Lake.tsx'
import { api, replaceSession, useSession, ApiError } from './api.ts'

function Overview({ user }: { user: Account }) {
  const plan = plans.find(item => item.name === user.plan)!
  const frequency = schedules.find(schedule => schedule.minutes === plan.minInterval)?.label
  return (
    <>
      <section className="hero">
        <Lake />
        <div className="verdict">
          <h2>Current plan</h2>
          <div className="name">{plan.name}</div>
          <p>{plan.siteLimit ?? 'Unlimited'} {plan.siteLimit === 1 ? 'site' : 'sites'} · {frequency}</p>
        </div>
      </section>
      <section className="profile">
        <h2>Account</h2>
        <dl>
          <div><dt>Email address</dt><dd>{user.email}</dd></div>
          <div><dt>Role</dt><dd>{user.role === 'admin' ? 'Administrator' : 'User'}</dd></div>
          <div><dt>Password</dt><dd><Link to="/forgot-password">Reset password <Icon name="arrow" /></Link></dd></div>
        </dl>
        <Link className="compare-link" to="/plans">Compare plans <Icon name="arrow" /></Link>
      </section>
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

export function ProtectedArea({ admin = false }: { admin?: boolean }) {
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

  const title = admin ? 'Admin' : 'Dashboard'
  return (
    <div className="window">
      <title>{title + ' · FlowPilot'}</title>
      <Header title={title}>
        {admin ? <Link to="/dashboard">Dashboard</Link> :
          user.role === 'admin' && <Link to="/admin">Admin</Link>}
        <button aria-label="Sign out" onClick={signOut} disabled={busy}>
          <Icon name="exit" /><span>{busy ? 'Signing out…' : 'Sign out'}</span>
        </button>
      </Header>
      {error && <p className="form-error message" role="alert">{error}</p>}
      <main>{admin ? <Members user={user} /> : <Overview user={user} />}</main>
    </div>
  )
}
