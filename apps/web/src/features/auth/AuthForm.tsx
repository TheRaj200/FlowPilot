import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import { account, email } from '@flowpilot/shared/accounts'
import { matchPlan, useCatalog } from '../plans/catalog.ts'
import { price } from '../billing/price.ts'
import { Header } from '../../components/Header.tsx'
import { Icon } from '../../components/Icon.tsx'
import { Lake } from '../../components/Lake.tsx'
import { api, replaceSession, useSession } from './api.ts'

const modes = {
  login: { title: 'Welcome back', action: 'Sign in' },
  signup: { title: 'Create account', action: 'Create free account' },
  forgot: { title: 'Forgot password?', action: 'Send reset link' },
  reset: { title: 'New password', action: 'Update password' },
}

export function AuthLayout() {
  return (
    <div className="auth-layout">
      <Header />
      <div className="panorama"><Lake /></div>
      <main className="auth-main"><Outlet /></main>
    </div>
  )
}

function PasswordField({ mode }: { mode: 'login' | 'signup' | 'reset' }) {
  const [visible, setVisible] = useState(false)
  const login = mode === 'login'
  return (
    <div>
      <div className="auth-label">
        <label htmlFor="password">{mode === 'reset' ? 'New password' : 'Password'}</label>
        {login && <Link to="/forgot-password">Forgot password?</Link>}
      </div>
      <div className="password-box">
        <input type={visible ? 'text' : 'password'} id="password" name="password" required
          autoComplete={login ? 'current-password' : 'new-password'} minLength={login ? undefined : 10} aria-describedby={login ? undefined : 'password-note'} maxLength={128}
          placeholder={login ? 'Enter your password' : 'At least 10 characters'} />
        <button type="button" aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible(!visible)}><Icon name={visible ? 'hidden' : 'eye'} size={20} /></button>
      </div>
      {!login && <p id="password-note" className="password-note">Use 10 to 128 characters.</p>}
    </div>
  )
}

export function AuthForm({ mode }: { mode: keyof typeof modes }) {
  const navigate = useNavigate()
  const location = useLocation()
  const client = useQueryClient()
  const session = useSession()
  const catalog = useCatalog()
  const plan = matchPlan(catalog.data, new URLSearchParams(location.search).get('plan'))
  const choice = plan ? '?plan=' + plan.id : location.search
  const destination = (current: string) => plan?.amount && plan.name !== current ? '/billing?select=' + plan.id : '/dashboard'
  const { title, action } = modes[mode]
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const token = location.hash.slice(1)
  const invalidLink = mode === 'reset' && !/^[\w-]{43}$/.test(token)

  if (session.data && (mode === 'login' || mode === 'signup')) return <Navigate to={destination(session.data.plan)} replace />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const address = email.safeParse(data.get('email'))
    const password = data.get('password')
    if (mode !== 'reset' && !address.success) return setMessage('Enter a valid email address.')
    if (mode !== 'forgot' && (typeof password !== 'string' || password.length < 10)) {
      return setMessage(mode === 'login' ? 'The email or password is incorrect.' : 'Use at least 10 characters for your password.')
    }
    setMessage('')
    setBusy(true)
    try {
      if (mode === 'forgot') {
        await api('auth/forgot', { email: address.data })
        setSent(true)
      } else if (mode === 'reset') {
        await api('auth/reset', { token, password })
        await replaceSession(client, null)
        navigate('/login', { replace: true, state: { updated: true } })
      } else {
        const result = await api('auth/' + mode, { email: address.data, password })
        const user = account.parse(result.data)
        await replaceSession(client, user)
        navigate(destination(user.plan), { replace: true })
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="auth-content" aria-labelledby="auth-title">
      <title>{title + ' · FlowPilot'}</title>
      {sent ? <>
        <div className="sent-icon"><Icon name="mail" size={26} /></div>
        <h1 id="auth-title">Check your inbox</h1>
        <p role="status">If the email belongs to an account, a reset link will arrive shortly. It expires in 15 minutes.</p>
        {['localhost', '127.0.0.1'].includes(window.location.hostname) &&
          <p className="password-note">For local testing, open the link in <code>.local/last-reset.txt</code>.</p>}
        <button className="text-button" onClick={() => setSent(false)}>Try another email</button>
      </> : invalidLink ? <>
        <h1 id="auth-title">Invalid link</h1>
        <p>Open the full link in your email or request a new one.</p>
        <Link className="primary" to="/forgot-password">Request a new link <Icon name="arrow" /></Link>
      </> : <>
        <h1 id="auth-title">{title}</h1>
        {mode === 'forgot' && <p>Enter your account email to get a password reset link.</p>}
        {mode === 'reset' && <p>Changing your password signs you out on all devices.</p>}
        {mode === 'login' && location.state?.updated && <p role="status">Password updated. Sign in with your new password.</p>}
        {!!plan?.amount && (mode === 'signup' || mode === 'login') && <p className="selected-plan">
          <strong>{plan.name} · {price(plan.amount)} for one month</strong><br />
          Review your plan before paying. No auto-debit.
        </p>}
        <form noValidate onSubmit={submit} aria-busy={busy}>
          {mode !== 'reset' && <div>
            <label className="auth-label" htmlFor="email">Email address</label>
            <input type="email" id="email" name="email" defaultValue={mode === 'forgot' ? session.data?.email : undefined} required maxLength={254}
              autoCapitalize="none" autoComplete="username" placeholder="you@example.com" />
          </div>}
          {mode !== 'forgot' && <PasswordField mode={mode} />}
          {message && <div role="alert" className="form-error">
            {message} {mode === 'reset' && <Link to="/forgot-password">Get a new link</Link>}
          </div>}
          <button type="submit" className="primary" disabled={busy || (Boolean(location.search) && catalog.isPending)}>
            {busy ? 'Please wait…' : mode === 'signup' && plan?.amount ? 'Create account & review plan' : action} <Icon name="arrow" size={20} />
          </button>
        </form>
      </>}
      <div className="auth-switch">
        {mode === 'login' ? <>New to FlowPilot? <Link to={'/signup' + choice}>Create an account</Link></> :
          mode === 'signup' ? <>Already have an account? <Link to={'/login' + choice}>Sign in</Link></> :
            session.data ? <Link to="/dashboard">Back to dashboard</Link> :
            <Link className="inline-flex items-center gap-2" to="/login"><Icon name="back" /> Back to sign in</Link>}
      </div>
    </section>
  )
}
