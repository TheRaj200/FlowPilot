import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'react-hot-toast'
import { api, replaceSession, useSession } from '../features/auth/api.ts'
import { Icon } from './Icon.tsx'

export function initialTheme() {
  let saved: string | null = null
  try {
    saved = localStorage.getItem('flowpilot-theme')
  } catch {
    // Browsing with storage blocked should still respect the system theme.
  }
  if (saved === 'dark' || saved === 'light') return saved
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function ThemeButton() {
  const [theme, setTheme] = useState(initialTheme)
  const other = theme === 'light' ? 'dark' : 'light'

  function toggleTheme() {
    document.documentElement.dataset.theme = other
    setTheme(other)
    try {
      localStorage.setItem('flowpilot-theme', other)
    } catch {
      // Keep the current page usable without persistent storage.
    }
  }

  return (
    <button className="theme" aria-label={`Switch to ${other} mode`} onClick={toggleTheme}>
      <Icon key={theme} name={theme === 'light' ? 'moon' : 'sun'} size={21} />
    </button>
  )
}

export function Header({ title }: { title?: string }) {
  const { data: user } = useSession()
  const account = useRef<HTMLDetailsElement>(null)
  const client = useQueryClient()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const authPage = ['/login', '/signup', '/forgot-password', '/reset-password'].includes(pathname)
  const intent = ['/signup', '/login'].includes(pathname) ? search : ''
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => {
    const element = account.current
    if (!element) return
    element.open = false
    function outside(event: Event) {
      if (element && !element.contains(event.target as Node)) element.open = false
    }
    function escape(event: KeyboardEvent) {
      if (element?.open && event.key === 'Escape') {
        element.open = false
        element.querySelector('summary')?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [user?.id, pathname])
  async function signOut() {
    setBusy(true)
    setError(false)
    try {
      await api('auth/logout', {})
      await replaceSession(client, null)
      toast.success('Signed out.')
      navigate('/login', { replace: true })
    } catch {
      setBusy(false)
      setError(true)
      toast.error('Could not sign out. Try again.')
    }
  }

  return (
    <header className={`bar flex items-center ${user ? "workspace-bar" : "guest-bar"}`}>
      <Link aria-label="FlowPilot" className="brand flex items-center gap-2" to={user ? (user.role === 'admin' ? '/admin' : '/dashboard') : '/'}>
        <img width="34" height="30" alt="" src="/flowpilot.svg" />FlowPilot
      </Link>
      {title && <h1 className="sr-only">{title}</h1>}
      <nav className="bar-actions ml-auto" aria-label="Main">
        {user?.role === 'admin' ? <>
          <NavLink to="/admin">Go to dashboard</NavLink>
          <NavLink to="/plans">Catalog</NavLink>
        </> : user ? <>
          <NavLink to="/dashboard" className={({ isActive }) => isActive || pathname.startsWith('/websites/') ? 'active' : ''}>Dashboard</NavLink>
          <NavLink to="/billing">Billing</NavLink>
          <NavLink to="/plans">Plans</NavLink>
        </> : !authPage && <>
          <NavLink to="/plans">Plans</NavLink>
          <Link to={'/login' + intent}>Sign in</Link>
          <Link className="join" to={'/signup' + intent}><span>{intent ? 'Create account' : 'Create free account'}</span><span>Sign up</span></Link>
        </>}
      </nav>
      {user && user.role !== 'admin' && <details ref={account} className="account-menu">
        <summary aria-label={`Account, ${user.plan} plan`}>
          <span className="initial">{user.email[0].toUpperCase()}</span>
          <span className="plan-label">{user.plan}</span><Icon name="chevron" size={15} />
        </summary>
        <div className="profile-popover">
          <strong>{user.email}</strong>
          <p>{user.plan} plan · Member
            {user.planEndsAt && <time dateTime={user.planEndsAt}>
              Access until {new Date(user.planEndsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
            </time>}
          </p>
          <Link to="/billing" onClick={() => account.current?.removeAttribute('open')}>
            Manage plan <Icon name="arrow" size={16}/>
          </Link>
          <Link to="/forgot-password">Reset password <Icon name="lock" size={16}/></Link>
          <button onClick={signOut} disabled={busy}>{busy ? 'Signing out…' : 'Sign out'} <Icon name="exit" size={18}/></button>
          {error && <p role="alert">Could not sign out. Try again.</p>}
        </div>
      </details>}
      <ThemeButton />
    </header>
  )
}
