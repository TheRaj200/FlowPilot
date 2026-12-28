import { useState } from 'react'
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

export function Header() {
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
      <div className="brand flex items-center gap-2">
        <img width="34" height="30" alt="" src="/flowpilot.svg" />FlowPilot
      </div>
      <h1>Plan finder</h1>
      <button className="theme ml-auto" aria-label={`Switch to ${other} mode`} onClick={toggleTheme}>
        <Icon key={theme} name={theme === 'light' ? 'moon' : 'sun'} size={21} />
      </button>
    </header>
  )
}
