import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/newsreader/standard.css'
import { PlanFinder } from './features/plans/PlanFinder.tsx'
import { initialTheme } from './components/Header.tsx'
import './styles.css'

const client = new QueryClient()
document.documentElement.dataset.theme = initialTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate replace to="/plans" />} />
          <Route path="/plans" element={<PlanFinder />} />
          <Route path="*" element={<main className="message">Page not found. <a href="/plans">See plans</a></main>} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
