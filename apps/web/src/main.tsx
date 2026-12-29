import { StrictMode, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/newsreader/standard.css'
import { PlanFinder } from './features/plans/PlanFinder.tsx'
import { AuthForm, AuthLayout } from './features/auth/AuthForm.tsx'
import { ProtectedArea } from './features/auth/ProtectedArea.tsx'
import { initialTheme } from './components/Header.tsx'
import './styles.css'
import './features/auth/accounts.css'
import './journey.css'

function RoutePosition() {
  const { pathname } = useLocation()
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [pathname])
  return null
}

const client = new QueryClient()
document.documentElement.dataset.theme = initialTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <RoutePosition />
        <Routes>
          <Route path="/" element={<PlanFinder home />} />
          <Route path="/plans" element={<PlanFinder />} />
          <Route element={<AuthLayout />}>
            <Route path="/login" element={<AuthForm mode="login" key="login" />} />
            <Route path="/signup" element={<AuthForm mode="signup" key="signup" />} />
            <Route path="/forgot-password" element={<AuthForm mode="forgot" key="forgot" />} />
            <Route path="/reset-password" element={<AuthForm mode="reset" key="reset" />} />
          </Route>
          <Route path="/dashboard" element={<ProtectedArea />} />
          <Route path="/websites/:websiteId" element={<ProtectedArea />} />
          <Route path="/billing" element={<ProtectedArea billing />} />
          <Route path="/admin" element={<ProtectedArea admin />} />
          <Route path="*" element={<main className="message">Page not found. <a href="/plans">See plans</a></main>} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
