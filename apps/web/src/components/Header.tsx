import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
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

export function Header({ title, children }: { title?: string; children?: ReactNode }) {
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
    <header className="bar flex items-center">
      <Link className="brand flex items-center gap-2" to="/plans">
        <img width="34" height="30" alt="" src="/flowpilot.svg" />FlowPilot
      </Link>
      {title && <h1>{title}</h1>}
      <nav className="bar-actions ml-auto" aria-label="Main">{children}</nav>
      <button className="theme" aria-label={`Switch to ${other} mode`} onClick={toggleTheme}>
        <Icon key={theme} name={theme === 'light' ? 'moon' : 'sun'} size={21} />
      </button>
    </header>
  )
}
