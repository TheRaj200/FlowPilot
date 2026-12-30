import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import { toast } from 'react-hot-toast'
import { account, email } from '@flowpilot/shared/accounts'
import { matchPlan, useCatalog } from '../plans/catalog.ts'
import { price } from '../billing/price.ts'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/newsreader/standard.css'
import { Lake } from '../../components/Lake.tsx'
import { Header } from '../../components/Header.tsx'
import { Icon } from '../../components/Icon.tsx'
import { api, replaceSession, useSession } from './api.ts'
import './lake.css'

const modes = {
  login: { title: 'Welcome back', action: 'Sign in' },
  signup: { title: 'Create account', action: 'Create free account' },
  forgot: { title: 'Forgot password?', action: 'Send reset link' },
  reset: { title: 'New password', action: 'Update password' },
}

const oauthMessages: Record<string, string> = {
  unavailable: 'Google or GitHub sign-in is not configured yet.',
  disabled: 'This account has been disabled.',
  unverified_email: 'Verify your email with that provider before signing in.',
  invalid_state: 'Sign-in request expired. Please try again.',
  failed: 'Could not sign in with that provider. Please try again.',
}

function OAuthLinks({ planId }: { planId?: string }) {
  const query = planId ? '?plan=' + encodeURIComponent(planId) : ''
  return (
    <>
      <div className="oauth-divider" role="separator"><span>or continue with</span></div>
      <div className="oauth-row">
        <a className="oauth-btn" href={'/api/v1/auth/google' + query}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
            <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.27-.97 2.34-2.06 3.06l3.33 2.58c1.94-1.79 3.06-4.42 3.06-7.54 0-.72-.06-1.41-.19-2.08H12Z" />
            <path fill="#34A853" d="M12 22c2.77 0 5.1-.91 6.8-2.48l-3.33-2.58c-.92.62-2.1.99-3.47.99-2.67 0-4.93-1.8-5.74-4.22H2.82v2.66A10.25 10.25 0 0 0 12 22Z" />
            <path fill="#4A90E2" d="M6.26 13.71a6.17 6.17 0 0 1 0-3.42V7.63H2.82a10.25 10.25 0 0 0 0 8.74l3.44-2.66Z" />
            <path fill="#FBBC05" d="M12 6.07c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.09 3.03 14.77 2 12 2A10.25 10.25 0 0 0 2.82 7.63l3.44 2.66C7.07 7.87 9.33 6.07 12 6.07Z" />
          </svg>
          Google
        </a>
        <a className="oauth-btn" href={'/api/v1/auth/github' + query}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2C6.48 2 2 6.59 2 12.25c0 4.53 2.87 8.37 6.84 9.73.5.1.68-.22.68-.49 0-.24-.01-1.04-.01-1.89-2.78.62-3.37-1.21-3.37-1.21-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.62.07-.62 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.36-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.31.1-2.73 0 0 .84-.28 2.75 1.05A9.3 9.3 0 0 1 12 6.95c.85 0 1.71.12 2.51.35 1.91-1.33 2.75-1.05 2.75-1.05.55 1.42.2 2.47.1 2.73.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.27 10.27 0 0 0 22 12.25C22 6.59 17.52 2 12 2Z" />
          </svg>
          GitHub
        </a>
      </div>
    </>
  )
}

export function AuthLayout({ lake = false }: { lake?: boolean }) {
  return (
    <div className={lake ? 'auth-layout lake-layout' : 'auth-layout wave-layout'}>
      <Header />
      <div className="panorama" aria-hidden="true">{lake && <Lake />}</div>
      <main className="auth-main"><Outlet /></main>
    </div>
  )
}

function PasswordField({ mode, invalid, onEdit }: { mode: 'login' | 'signup' | 'reset'; invalid: boolean; onEdit: () => void }) {
  const [visible, setVisible] = useState(false)
  const login = mode === 'login'
  return (
    <div>
      <div className="auth-label">
        <label htmlFor="password">{mode === 'reset' ? 'New password' : 'Password'}</label>
        {login && <Link to="/forgot-password">Forgot password?</Link>}
      </div>
      <div className="password-box">
        <input type={visible ? 'text' : 'password'} id="password" name="password" required aria-invalid={invalid}
          autoComplete={login ? 'current-password' : 'new-password'} minLength={login ? undefined : 10} aria-describedby={login ? undefined : 'password-note'} maxLength={128}
          placeholder={login ? 'Enter your password' : mode === 'signup' ? 'At least 10 characters' : 'Create a password'} onChange={onEdit} />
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
  const destination = (user: { plan: string; role: string }) =>
    user.role === 'admin' ? '/admin' : plan?.amount && plan.name !== user.plan ? '/billing?select=' + plan.id : '/dashboard'
  const { title, action } = modes[mode]
  const [message, setMessage] = useState('')
  const [badField, setBadField] = useState<'' | 'email' | 'password'>('')
  const [busy, setBusy] = useState(false)
  const [delivery, setDelivery] = useState<'email' | 'file' | null>(null)
  const oauthError = oauthMessages[new URLSearchParams(location.search).get('oauthError') ?? ''] ?? ''
  const shownError = message || (mode === 'login' ? oauthError : '')
  const token = location.hash.slice(1)
  const invalidLink = mode === 'reset' && !/^[\w-]{43}$/.test(token)

  if (session.data && (mode === 'login' || mode === 'signup')) return <Navigate to={destination(session.data)} replace />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const address = email.safeParse(data.get('email'))
    const password = data.get('password')
    if (mode !== 'reset' && !address.success) {
      setBadField('email')
      return setMessage('Enter a valid email address.')
    }
    if (mode !== 'forgot' && (typeof password !== 'string' || password.length < 10)) {
      setBadField('password')
      return setMessage(mode === 'login' ? 'The email or password is incorrect.' : 'Use at least 10 characters for your password.')
    }
    setBadField('')
    setMessage('')
    setBusy(true)
    try {
      if (mode === 'forgot') {
        const result = await api('auth/forgot', { email: address.data })
        setDelivery(result?.data?.delivery === 'file' ? 'file' : 'email')
      } else if (mode === 'reset') {
        await api('auth/reset', { token, password })
        await replaceSession(client, null)
        toast.success('Password updated.')
        navigate('/login', { replace: true })
      } else {
        const result = await api('auth/' + mode, { email: address.data, password })
        const user = account.parse(result.data)
        await replaceSession(client, user)
        toast.success(mode === 'signup' ? 'Account created!' : 'Welcome back!')
        navigate(destination(user), { replace: true })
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
      {(mode === 'login' || mode === 'signup') && (
        <Link className="auth-back" to="/" aria-label="Back to home">
          <Icon name="back" size={15} /> Home
        </Link>
      )}
      {mode === 'forgot' && delivery ? <>
        <div className="sent-icon"><Icon name="mail" size={26} /></div>
        <h1 id="auth-title">{delivery === 'file' ? 'Local reset link' : 'Check your inbox'}</h1>
        {delivery === 'file'
          ? <p role="status">For a registered account, open the link in <code>.local/last-reset.txt</code> within 15 minutes. Local testing does not send email.</p>
          : <p role="status">If this address belongs to an account, look for a FlowPilot email in your inbox or spam folder. The link expires in 15 minutes.</p>}
        <button className="text-button" onClick={() => setDelivery(null)}>Try another email</button>
      </> : invalidLink ? <>
        <h1 id="auth-title">Invalid link</h1>
        <p>Open the full link in your email or request a new one.</p>
        <Link className="primary" to="/forgot-password">Request a new link <Icon name="arrow" /></Link>
      </> : <>
        <h1 id="auth-title">{title}</h1>
        {mode === 'forgot' && <p>Enter your account email to get a password reset link.</p>}
        {mode === 'reset' && <p>Changing your password signs you out on all devices.</p>}
        {!!plan?.amount && (mode === 'signup' || mode === 'login') && <p className="selected-plan">
          <strong>{plan.name} · {price(plan.amount)} for one month</strong><br />
          Review your plan before paying. No auto-debit.
        </p>}
        <form noValidate onSubmit={submit} aria-busy={busy}>
          {mode !== 'reset' && <div>
            <label className="auth-label" htmlFor="email">Email address</label>
            <input type="email" id="email" name="email" defaultValue={mode === 'forgot' ? session.data?.email : undefined} required maxLength={254}
              aria-invalid={badField === 'email'} onChange={() => { if (badField === 'email') setBadField('') }}
              autoCapitalize="none" autoComplete={mode === 'signup' ? 'email' : 'username'} placeholder="you@example.com" />
          </div>}
          {mode !== 'forgot' && <PasswordField mode={mode} invalid={badField === 'password'} onEdit={() => { if (badField === 'password') setBadField('') }} />}
          {shownError && <div role="alert" className="form-error">
            {shownError} {mode === 'reset' && <Link to="/forgot-password">Get a new link</Link>}
          </div>}
          <button type="submit" className="primary" disabled={busy || (Boolean(location.search) && catalog.isPending)}>
            {busy ? 'Please wait…' : mode === 'signup' && plan?.amount ? 'Create account & review plan' : action} <Icon name="arrow" size={20} />
          </button>
        </form>
        {(mode === 'login' || mode === 'signup') && <OAuthLinks planId={plan?.id} />}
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
