import { useEffect, useState } from 'react'

export function useDebounce<T>(value: T, delay = 300) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function Pagination({ page, totalPages, total, pageSize, onChange }: {
  page: number
  totalPages: number
  total: number
  pageSize: number
  onChange: (next: number) => void
}) {
  if (totalPages <= 1) return null
  const start = (page - 1) * pageSize + 1
  const end = Math.min(total, page * pageSize)
  return (
    <nav className="pager" aria-label="Pagination">
      <span>Showing {start}–{end} of {total}</span>
      <div className="pager-controls">
        <button type="button" className="pager-btn" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
        <span className="pager-page">Page {page} of {totalPages}</span>
        <button type="button" className="pager-btn" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>Next</button>
      </div>
    </nav>
  )
}
