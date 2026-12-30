import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'react-hot-toast'
import { AuditPage } from '../audits/AuditPage.tsx'
import { account, email as emailSchema, type Account } from '@flowpilot/shared/accounts'
import { Header, ThemeButton } from '../../components/Header.tsx'
import { Woodcut } from '../../components/Woodcut.tsx'
import { Icon } from '../../components/Icon.tsx'
import { Pagination, useDebounce } from '../../components/Pagination.tsx'
import { Skeleton } from '../../components/Skeleton.tsx'
import { Websites } from '../websites/Websites.tsx'
import { Billing } from '../billing/Billing.tsx'
import { PlanManager } from '../billing/PlanManager.tsx'
import { price } from '../billing/price.ts'
import { api, replaceSession, sessionKey, useSession, ApiError } from './api.ts'

type Member = Account & { disabled: boolean }
type UsersPage = {
  data: Member[]
  meta: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
}
type OverviewData = {
  earnings: { totalRevenue: number; monthRevenue: number; mrr: number; paidOrders: number; refundedOrders: number }
  daily: Array<{ date: string; label: string; revenue: number; orders: number; audits: number }>
  plans: Array<{ id: string; name: string; amount: number; visible: boolean; users: number; revenue: number }>
  accounts: {
    totalUsers: number; activeUsers: number; disabledUsers: number
    recent: Array<{ id: string; email: string; name: string | null; plan: string; disabled: boolean }>
  }
  platform: { totalWebsites: number; activeWebsites: number; totalAudits: number; completedAudits: number; failedAudits: number; avgScore: number | null }
  recentOrders: Array<{ id: string; email: string; plan: string; amount: number; status: string; paidAt: string }>
}

const compactRupee = (paise: number) => paise >= 100_000
  ? '₹' + (paise / 100_000).toFixed(1).replace(/\.0$/, '') + 'k'
  : price(paise)

type AdminTab = 'overview' | 'plans' | 'accounts' | 'settings'

function AdminSettings({ user }: { user: Account }) {
  const client = useQueryClient()
  const [name, setName] = useState(user.name ?? '')
  const [address, setAddress] = useState(user.email)
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileErr, setProfileErr] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [pwdBusy, setPwdBusy] = useState(false)
  const [pwdErr, setPwdErr] = useState('')

  async function saveProfile(event: FormEvent) {
    event.preventDefault()
    if (profileBusy) return
    const parsed = emailSchema.safeParse(address)
    if (!parsed.success) return setProfileErr('Enter a valid email address.')
    setProfileBusy(true)
    setProfileErr('')
    try {
      const result = await api('auth/profile', { name: name.trim(), email: parsed.data }, 'PATCH')
      const updated = account.parse(result.data)
      client.setQueryData(sessionKey, updated)
      void client.invalidateQueries({ queryKey: ['admin', user.id] })
      toast.success('Profile updated.')
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not update profile.'
      setProfileErr(msg)
      toast.error(msg)
    } finally {
      setProfileBusy(false)
    }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault()
    if (pwdBusy) return
    if (!currentPassword) return setPwdErr('Enter your current password.')
    if (newPassword.length < 10 || newPassword.length > 128) return setPwdErr('New password must be 10 to 128 characters.')
    if (newPassword !== confirmPassword) return setPwdErr('New passwords do not match.')
    setPwdBusy(true)
    setPwdErr('')
    try {
      const result = await api('auth/password', { currentPassword, newPassword })
      client.setQueryData(sessionKey, account.parse(result.data))
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      toast.success('Password updated. Other sessions signed out.')
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not update password.'
      setPwdErr(msg)
      toast.error(msg)
    } finally {
      setPwdBusy(false)
    }
  }

  return (
    <div className="admin-panels">
      <section className="admin-card">
        <div className="admin-card-head">
          <h2>Account details</h2>
          <span className="admin-pill is-warm">Administrator</span>
        </div>
        <form noValidate className="admin-form" onSubmit={saveProfile} aria-busy={profileBusy}>
          <label>Display name
            <input type="text" maxLength={60} autoComplete="name" placeholder="Your name"
              value={name} onChange={e => { setName(e.target.value); setProfileErr('') }} disabled={profileBusy} />
          </label>
          <label>Email address
            <input type="email" required maxLength={254} autoComplete="email"
              value={address} onChange={e => { setAddress(e.target.value); setProfileErr('') }} disabled={profileBusy} />
          </label>
          {profileErr && <p role="alert" className="form-error">{profileErr}</p>}
          <div className="admin-form-foot">
            <button type="submit" className="primary" disabled={profileBusy}>
              {profileBusy ? 'Saving…' : 'Save details'}
            </button>
          </div>
        </form>
      </section>
      <section className="admin-card">
        <div className="admin-card-head">
          <h2>Change password</h2>
          <button type="button" className="text-button" onClick={() => setShowPwd(!showPwd)}>
            <Icon name={showPwd ? 'hidden' : 'eye'} size={16} /> {showPwd ? 'Hide' : 'Show'}
          </button>
        </div>
        <form noValidate className="admin-form" onSubmit={savePassword} aria-busy={pwdBusy}>
          <label>Current password
            <input type={showPwd ? 'text' : 'password'} required autoComplete="current-password"
              value={currentPassword} onChange={e => { setCurrentPassword(e.target.value); setPwdErr('') }} disabled={pwdBusy} />
          </label>
          <label>New password
            <input type={showPwd ? 'text' : 'password'} required minLength={10} maxLength={128} autoComplete="new-password"
              placeholder="At least 10 characters" value={newPassword} onChange={e => { setNewPassword(e.target.value); setPwdErr('') }} disabled={pwdBusy} />
          </label>
          <label>Confirm new password
            <input type={showPwd ? 'text' : 'password'} required minLength={10} maxLength={128} autoComplete="new-password"
              value={confirmPassword} onChange={e => { setConfirmPassword(e.target.value); setPwdErr('') }} disabled={pwdBusy} />
          </label>
          {pwdErr && <p role="alert" className="form-error">{pwdErr}</p>}
          <div className="admin-form-foot">
            <button type="submit" className="primary" disabled={pwdBusy}>
              {pwdBusy ? 'Updating…' : 'Update password'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

function AccountStatusDialog({ member, busy, close, confirm }: {
  member: Member; busy: boolean; close: () => void; confirm: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const enabling = member.disabled
  return (
    <dialog ref={ref} className="bill-dialog confirm-dialog" aria-labelledby="status-dialog-title"
      onCancel={event => busy ? event.preventDefault() : close()}>
      <h2 id="status-dialog-title">{enabling ? 'Enable account?' : 'Disable account?'}</h2>
      <p><strong>{member.email}</strong> {enabling
        ? 'will be allowed to sign in again with their existing password and plan.'
        : 'will be signed out of all active sessions and will no longer be able to sign in.'}</p>
      <div className="dialog-actions">
        <button type="button" className="text-button" disabled={busy} onClick={close}>Cancel</button>
        <button type="button" className={'primary' + (enabling ? '' : ' danger-btn')} disabled={busy} onClick={confirm}>
          {busy ? (enabling ? 'Enabling…' : 'Disabling…') : (enabling ? 'Enable account' : 'Disable account')}
        </button>
      </div>
    </dialog>
  )
}

function AdminConsole({ user }: { user: Account }) {
  const [params, setParams] = useSearchParams()
  const raw = params.get('tab')
  const tab: AdminTab = raw === 'plans' || raw === 'accounts' || raw === 'settings' ? raw : 'overview'
  const setTab = (next: AdminTab) => setParams(next === 'overview' ? {} : { tab: next }, { replace: true })
  const client = useQueryClient()
  const navigate = useNavigate()
  const session = useSession()
  const [confirm, setConfirm] = useState<Member | null>(null)
  const [pending, setPending] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('All')
  const [search, setSearch] = useState('')
  const [chartMetric, setChartMetric] = useState<'revenue' | 'audits'>('revenue')
  const debouncedSearch = useDebounce(search, 300)
  const filterKey = debouncedSearch + '|' + filter
  const [paging, setPaging] = useState({ key: '|All', page: 1 })
  const page = paging.key === filterKey ? paging.page : 1
  const setPage = (next: number) => setPaging({ key: filterKey, page: next })

  const overview = useQuery<OverviewData>({
    queryKey: ['admin', user.id, 'overview'],
    queryFn: async () => (await api('admin/overview')).data,
    enabled: tab === 'overview',
    retry: false,
  })
  const members = useQuery<UsersPage>({
    queryKey: ['admin', user.id, 'accounts', page, debouncedSearch, filter],
    queryFn: async () => api('admin/users?' + new URLSearchParams({
      page: String(page), limit: '10', q: debouncedSearch, status: filter,
    })),
    enabled: tab === 'accounts',
    retry: false,
  })
  const shown = members.data?.data
  const ov = overview.data
  const maxDaily = Math.max(1, ...(ov?.daily.map(d => (chartMetric === 'revenue' ? d.revenue : d.audits)) ?? [0]))
  const totalPlanUsers = Math.max(1, ov?.accounts.totalUsers ?? 0)

  async function toggleStatus() {
    if (!confirm || pending) return
    const action = confirm.disabled ? 'enable' : 'disable'
    setPending(true)
    setError('')
    try {
      await api('admin/users/' + confirm.id + '/' + action, {})
      await client.invalidateQueries({ queryKey: ['admin', user.id] })
      toast.success(confirm.disabled ? 'Account enabled.' : 'Account disabled.')
      setConfirm(null)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'SESSION_EXPIRED') await session.refetch()
      const msg = e instanceof Error ? e.message : 'Please try again.'
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  async function signOut() {
    setSigningOut(true)
    try {
      await api('auth/logout', {})
      await replaceSession(client, null)
      toast.success('Signed out.')
      navigate('/login', { replace: true })
    } catch {
      setSigningOut(false)
      toast.error('Could not sign out. Try again.')
    }
  }

  const headings: Record<AdminTab, string> = { overview: 'Overview', plans: 'Monthly plans', accounts: 'Accounts', settings: 'Account settings' }

  return (
    <div className="admin-shell">
      <title>{headings[tab] + ' · Admin · FlowPilot'}</title>
      <aside className="admin-sidebar" aria-label="Admin navigation">
        <div className="admin-brand">
          <Woodcut scene={tab === 'plans' ? 'bridge' : tab === 'overview' ? 'sail' : 'cranes'} />
          <Link to="/admin" className="brand flex items-center gap-2">
            <img width="30" height="26" alt="" src="/flowpilot.svg" />FlowPilot
          </Link>
        </div>
        <nav className="admin-menu">
          <button type="button" aria-current={tab === 'overview' ? 'page' : undefined} onClick={() => setTab('overview')}>
            <Icon name="dashboard" size={17} /> Overview
          </button>
          <button type="button" aria-label="Monthly plans" aria-current={tab === 'plans' ? 'page' : undefined} onClick={() => setTab('plans')}>
            <Icon name="card" size={17} /><span><span className="desktop-label">Monthly </span>Plans</span>
          </button>
          <button type="button" aria-current={tab === 'accounts' ? 'page' : undefined} onClick={() => setTab('accounts')}>
            <Icon name="users" size={17} /> Accounts
          </button>
          <button type="button" aria-current={tab === 'settings' ? 'page' : undefined} onClick={() => setTab('settings')}>
            <Icon name="settings" size={17} /> Settings
          </button>
          <Link to="/plans" aria-label="Public catalog">
            <Icon name="globe" size={17} /><span><span className="desktop-label">Public </span>Catalog</span>
          </Link>
        </nav>
        <div className="admin-foot">
          <div className="admin-user">
            <strong title={user.email}>{user.name || user.email}</strong>
            {user.name && <span>{user.email}</span>}
          </div>
          <button type="button" className="admin-signout" onClick={signOut} disabled={signingOut}>
            <Icon name="exit" size={15} /> {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </aside>
      <div className="admin-main">
        <header className="admin-topbar">
          <h1>{headings[tab]}</h1>
          <div className="admin-topbar-actions">
            <button type="button" className="admin-chip" onClick={() => setTab('settings')} title="Account settings">
              <span className="admin-chip-dot" aria-hidden="true">{(user.name || user.email)[0].toUpperCase()}</span>
              <span>{user.name || user.email}</span>
            </button>
            <ThemeButton />
            <button type="button" className="text-button admin-mobile-exit" onClick={signOut} disabled={signingOut} aria-label="Sign out">
              <Icon name="exit" size={18} />
            </button>
          </div>
        </header>
        <main className="admin-body">
          {tab === 'overview' && overview.isError && (
            <div className="admin-card admin-empty" role="alert">
              <p>{overview.error instanceof Error ? overview.error.message : 'Could not load overview metrics.'}</p>
              <button type="button" className="retry" onClick={() => overview.refetch()}>Try again</button>
            </div>
          )}
          {tab === 'overview' && !overview.isError && <>
            <section className="admin-stats" aria-label="Platform summary">
              <div className="stat-pine">
                <div className="stat-top"><span>Total earnings</span><i className="stat-icon"><Icon name="card" size={16} /></i></div>
                <strong>{ov ? price(ov.earnings.totalRevenue) : '—'}</strong>
                <small className="stat-sub">{ov ? `${ov.earnings.paidOrders} paid · MRR ${price(ov.earnings.mrr)}` : 'Loading…'}</small>
              </div>
              <div>
                <div className="stat-top"><span>This month</span><i className="stat-icon"><Icon name="chart" size={16} /></i></div>
                <strong>{ov ? price(ov.earnings.monthRevenue) : '—'}</strong>
                <small className="stat-sub">{ov ? `${ov.earnings.refundedOrders} refunded · ${ov.plans.filter(p => p.visible).length} live plans` : 'Loading…'}</small>
              </div>
              <div>
                <div className="stat-top"><span>User accounts</span><i className="stat-icon"><Icon name="users" size={16} /></i></div>
                <strong>{ov ? ov.accounts.totalUsers : '—'}</strong>
                <small className="stat-sub">{ov ? `${ov.accounts.activeUsers} active · ${ov.accounts.disabledUsers} disabled` : 'Loading…'}</small>
              </div>
              <div>
                <div className="stat-top"><span>Sites & audits</span><i className="stat-icon"><Icon name="globe" size={16} /></i></div>
                <strong>{ov ? ov.platform.totalWebsites : '—'}</strong>
                <small className="stat-sub">{ov ? `${ov.platform.completedAudits} ${ov.platform.completedAudits === 1 ? 'audit' : 'audits'} · avg ${ov.platform.avgScore ?? '—'}` : 'Loading…'}</small>
              </div>
            </section>
            <div className="admin-panels">
              <section className="admin-card">
                <div className="admin-card-head">
                  <h2>{chartMetric === 'revenue' ? 'Earnings (7 days)' : 'Audits (7 days)'}</h2>
                  <div className="admin-seg" role="group" aria-label="Chart metric">
                    <button type="button" className={chartMetric === 'revenue' ? 'is-active' : ''} onClick={() => setChartMetric('revenue')}>Earnings</button>
                    <button type="button" className={chartMetric === 'audits' ? 'is-active' : ''} onClick={() => setChartMetric('audits')}>Audits</button>
                  </div>
                </div>
                {overview.isLoading ? <Skeleton variant="list" /> : (
                  <div className="admin-bars" role="img" aria-label="Last 7 days bar chart">
                    {ov?.daily.map(day => {
                      const val = chartMetric === 'revenue' ? day.revenue : day.audits
                      const pct = val > 0 ? Math.max(8, Math.round((val / maxDaily) * 100)) : 0
                      return (
                        <div key={day.date} className="admin-bar-col" title={`${day.date}: ${chartMetric === 'revenue' ? price(day.revenue) : `${day.audits} audits`}`}>
                          <span className="admin-bar-val">{val > 0 ? (chartMetric === 'revenue' ? compactRupee(val) : val) : ''}</span>
                          <div className="admin-bar-track">
                            <div className={'admin-bar-fill' + (val === 0 ? ' is-zero' : '') + (chartMetric === 'audits' ? ' is-teal' : '')}
                              style={{ height: val > 0 ? `${pct}%` : '4px' }} />
                          </div>
                          <span className="admin-bar-lbl">{day.label}</span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
              <section className="admin-card">
                <div className="admin-card-head">
                  <h2>Plan breakdown</h2>
                  <button type="button" className="text-button" onClick={() => setTab('plans')}>Manage plans <Icon name="arrow" size={15} /></button>
                </div>
                {overview.isLoading ? <Skeleton variant="list" /> : (
                  <div className="admin-hbar-list">
                    {ov?.plans.map(item => {
                      const share = Math.round((item.users / totalPlanUsers) * 100)
                      return (
                        <div key={item.id} className="admin-hbar-row">
                          <div className="admin-hbar-meta">
                            <span><strong>{item.name}</strong> {!item.visible && <small>(Hidden)</small>}</span>
                            <small>{item.users} {item.users === 1 ? 'user' : 'users'} · {price(item.revenue)}</small>
                          </div>
                          <div className="admin-hbar-track">
                            <div className={'admin-hbar-fill' + (item.name === 'Business' ? ' is-warm' : item.amount === 0 ? ' is-muted' : '')}
                              style={{ width: item.users > 0 ? `${Math.max(4, share)}%` : '0%' }} />
                          </div>
                        </div>
                      )
                    })}
                    {ov && <p className="admin-hbar-foot">
                      {ov.platform.activeWebsites} active of {ov.platform.totalWebsites} sites · {ov.platform.failedAudits} failed runs
                    </p>}
                  </div>
                )}
              </section>
            </div>
            <div className="admin-panels">
              <section className="admin-card">
                <div className="admin-card-head">
                  <h2>Recent payments</h2>
                  <button type="button" className="text-button" onClick={() => setTab('plans')}>View plans <Icon name="arrow" size={15} /></button>
                </div>
                {overview.isLoading ? <Skeleton variant="list" /> :
                  !ov?.recentOrders.length ? <p className="admin-empty-inline">No paid orders yet.</p> :
                  <ul className="admin-mini-list">{ov.recentOrders.map(order => (
                    <li key={order.id}>
                      <span>{order.email} <small>· {order.plan}</small></span>
                      <span className="admin-order-meta">
                        <strong className="admin-price">{price(order.amount)}</strong>
                        {order.status === 'refunded' && <span className="admin-pill is-danger">Refunded</span>}
                      </span>
                    </li>
                  ))}</ul>}
              </section>
              <section className="admin-card">
                <div className="admin-card-head">
                  <h2>Recent accounts</h2>
                  <button type="button" className="text-button" onClick={() => setTab('accounts')}>Manage accounts <Icon name="arrow" size={15} /></button>
                </div>
                {overview.isLoading ? <Skeleton variant="list" /> :
                  !ov?.accounts.recent.length ? <p className="admin-empty-inline">No user accounts yet.</p> :
                  <ul className="admin-mini-list">{ov.accounts.recent.map(member => (
                    <li key={member.id}>
                      <span>{member.email}</span>
                      <span className={'admin-pill' + (member.disabled ? ' is-danger' : member.plan === 'Business' ? ' is-warm' : member.plan === 'Free' ? ' is-muted' : '')}>
                        {member.disabled ? 'Disabled' : member.plan}
                      </span>
                    </li>
                  ))}</ul>}
              </section>
            </div>
          </>}
          {tab === 'plans' && <PlanManager user={user} />}
          {tab === 'settings' && <AdminSettings key={user.id + user.email + (user.name ?? '')} user={user} />}
          {tab === 'accounts' && <section className="admin-accounts">
            <div className="member-toolbar">
              <input id="member-search" name="memberSearch" type="search" autoComplete="off" placeholder="Search by email" aria-label="Search by email" value={search}
                onChange={e => { setSearch(e.target.value); setConfirm(null) }} />
              <div className="options" aria-label="Account status" role="group">
                {['All', 'Active', 'Disabled'].map(option => <label key={option}>
                  <input type="radio" name="status" checked={filter === option} onChange={() => { setFilter(option); setConfirm(null) }} />{option}
                </label>)}
              </div>
            </div>
            <div className="admin-card admin-table-card">
              {members.isLoading && <Skeleton variant="list" />}
              {members.isError && <p role="alert" className="admin-empty">{members.error.message} <button className="text-button"
                onClick={async () => { await session.refetch(); await members.refetch() }}>Try again</button></p>}
              {error && <p className="form-error admin-table-err" role="alert">{error}</p>}
              {shown?.length === 0 && <p className="admin-empty">No accounts match those filters.</p>}
              {!!shown?.length && <>
                <div className="admin-table-head" aria-hidden="true">
                  <span>User</span><span>Plan</span><span>Status</span><span>Action</span>
                </div>
                <ul className="admin-user-list">
                  {shown.map(member => {
                    const label = member.name || member.email
                    return <li key={member.id}>
                      <div className="admin-user-cell">
                        <span className={'admin-avatar' + (member.role === 'admin' ? ' is-warm' : '')} aria-hidden="true">
                          {label[0].toUpperCase()}
                        </span>
                        <div className="admin-member-info">
                          <strong>{member.name || member.email}</strong>
                          {member.name && <small>{member.email}</small>}
                        </div>
                      </div>
                      <div className="admin-plan-cell">
                        <span className={'admin-pill' + (member.role === 'admin' || member.plan === 'Business' ? ' is-warm' : member.plan === 'Free' ? ' is-muted' : '')}>
                          {member.role === 'admin' ? 'Admin' : member.plan}
                        </span>
                        <small>{member.role === 'admin' ? 'Platform access' :
                          member.planEndsAt ? 'Until ' + new Date(member.planEndsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No expiry'}</small>
                      </div>
                      <div className="admin-status-cell">
                        <span className={'admin-status' + (member.disabled ? ' is-disabled' : '')}>
                          {member.disabled ? 'Disabled' : 'Active'}
                        </span>
                      </div>
                      <div className="admin-action-cell">
                        {member.id === user.id ? <span className="admin-pill is-muted">You</span> :
                          <button className={'admin-btn ' + (member.disabled ? 'is-pine' : 'is-danger')}
                            onClick={() => { setError(''); setConfirm(member) }} disabled={pending}>
                            {member.disabled ? 'Enable' : 'Disable'}
                          </button>}
                      </div>
                    </li>
                  })}
                </ul>
              </>}
              {members.data && <Pagination page={page} totalPages={members.data.meta.totalPages}
                total={members.data.meta.total} pageSize={10} onChange={setPage} />}
            </div>
            {confirm && <AccountStatusDialog member={confirm} busy={pending} close={() => setConfirm(null)} confirm={toggleStatus} />}
          </section>}
        </main>
      </div>
    </div>
  )
}

export function ProtectedArea({ admin = false, billing = false }: { admin?: boolean; billing?: boolean }) {
  const { websiteId } = useParams()
  const session = useSession()
  const location = useLocation()
  if (session.isPending) return <Skeleton variant="page" />
  if (session.isError) return (
    <div className="window">
      <Header />
      <main className="not-found-wrap">
        <section className="not-found-card" role="alert">
          <p className="not-found-code">Connection error</p>
          <h1>Could not verify your session</h1>
          <p>{session.error.message}</p>
          <div className="not-found-actions">
            <button type="button" className="not-found-primary" onClick={() => session.refetch()}>
              Try again <Icon name="arrow" size={16} />
            </button>
            <Link className="not-found-secondary" to="/">Go home</Link>
          </div>
        </section>
      </main>
    </div>
  )
  const user = session.data
  if (!user) return <Navigate to={'/login' + (billing ? location.search.replace('select=', 'plan=') : '')} replace />
  if (admin && user.role !== 'admin') return <Navigate to="/dashboard" replace />
  if (!admin && user.role === 'admin') return <Navigate to="/admin" replace />
  if (admin) return <AdminConsole user={user} />

  const title = billing ? 'Billing' : websiteId ? 'Audit report' : 'Dashboard'
  return (
    <div className="window">
      <title>{title + ' · FlowPilot'}</title>
      <Header title={title} />
      <main className="workspace" key={location.pathname}>
        {websiteId ? <AuditPage key={user.id + websiteId} userId={user.id} plan={user.plan} siteId={websiteId} />
          : billing ? <Billing key={user.id} user={user} />
            : <Websites key={user.id} user={user} />}
      </main>
    </div>
  )
}
