import { lazy, StrictMode, Suspense, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'react-hot-toast'
import '@fontsource/bebas-neue/latin-400.css'
import { Home } from './features/home/Home.tsx'
const PlanFinder = lazy(() => import('./features/plans/PlanFinder.tsx').then(m => ({ default: m.PlanFinder })))
const AuthLayout = lazy(() => import('./features/auth/AuthForm.tsx').then(m => ({ default: m.AuthLayout })))
const AuthForm = lazy(() => import('./features/auth/AuthForm.tsx').then(m => ({ default: m.AuthForm })))
const NotFound = lazy(() => import('./components/NotFound.tsx').then(m => ({ default: m.NotFound })))
import { Skeleton } from './components/Skeleton.tsx'
import { initialTheme } from './components/Header.tsx'
// Keep shared overrides after the workspace styles when the member screens load on demand.
import './features/audits/fixes.css'
import './features/audits/audits.css'
import './features/websites/websites.css'
import './features/billing/billing.css'
import './features/billing/manager.css'
import './styles.css'
import './features/auth/accounts.css'
import './journey.css'
import './summary.css'
import './prints.css'

const ProtectedArea = lazy(() => import('./features/auth/ProtectedArea.tsx')
  .then(module => ({ default: module.ProtectedArea })))

function RoutePosition() {
  const { pathname, hash } = useLocation()
  useLayoutEffect(() => {
    if (pathname === '/' && hash) document.getElementById(hash.slice(1))?.scrollIntoView()
    else window.scrollTo({ top: 0, behavior: 'instant' })
  }, [pathname, hash])
  return null
}

const client = new QueryClient()
document.documentElement.dataset.theme = initialTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <RoutePosition />
        <Suspense fallback={<Skeleton variant="page" />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/plans" element={<PlanFinder />} />
            <Route element={<AuthLayout lake />}>
              <Route path="/login" element={<AuthForm mode="login" key="login" />} />
              <Route path="/signup" element={<AuthForm mode="signup" key="signup" />} />
            </Route>
            <Route element={<AuthLayout />}>
              <Route path="/forgot-password" element={<AuthForm mode="forgot" key="forgot" />} />
              <Route path="/reset-password" element={<AuthForm mode="reset" key="reset" />} />
            </Route>
            <Route path="/dashboard" element={<ProtectedArea />} />
            <Route path="/websites/:websiteId" element={<ProtectedArea />} />
            <Route path="/billing" element={<ProtectedArea billing />} />
            <Route path="/admin" element={<ProtectedArea admin />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
        <Toaster position="bottom-right" toastOptions={{
          duration: 3500,
          style: {
            background: 'var(--sheet)', color: 'var(--ink)', border: '1px solid var(--line)',
            borderRadius: '12px', fontSize: '14px', fontWeight: 550, boxShadow: '0 12px 32px #071d1824',
          },
          success: { iconTheme: { primary: 'var(--pine)', secondary: 'var(--sheet)' } },
          error: { iconTheme: { primary: 'var(--rust)', secondary: 'var(--sheet)' } },
        }} />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
