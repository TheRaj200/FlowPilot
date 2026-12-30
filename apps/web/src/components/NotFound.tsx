import { Link, useNavigate } from 'react-router'
import { useSession } from '../features/auth/api.ts'
import { Header } from './Header.tsx'
import { Icon } from './Icon.tsx'

export function NotFound() {
  const { data: user } = useSession()
  const navigate = useNavigate()
  const primaryTo = user?.role === 'admin' ? '/admin' : user ? '/dashboard' : '/'
  const primaryLabel = user?.role === 'admin' ? 'Go to admin console' : user ? 'Go to dashboard' : 'Go home'

  return (
    <div className="window">
      <title>Page not found · FlowPilot</title>
      <Header title="Page not found" />
      <main className="not-found-wrap">
        <section className="not-found-card" aria-labelledby="not-found-heading">
          <p className="not-found-code">404 · Page not found</p>
          <h1 id="not-found-heading">We could not find that page</h1>
          <p>This link may be broken, outdated, or moved. Choose where you want to go next.</p>
          <div className="not-found-actions">
            <Link className="not-found-primary" to={primaryTo}>
              {primaryLabel} <Icon name="arrow" size={16} />
            </Link>
            <Link className="not-found-secondary" to="/plans">Browse plans</Link>
            <button type="button" className="not-found-link" onClick={() => navigate(-1)}>
              Go back
            </button>
          </div>
        </section>
      </main>
    </div>
  )
}
