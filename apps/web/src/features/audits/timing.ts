const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
export const dueLabel = (iso: string) => shortDate.format(new Date(iso))
export const timeLabel = (iso: string) => clock.format(new Date(iso))

// Poll while processing, otherwise wake up near the next run. The worker owns the schedule.
export function refreshAfter(next: string, active: boolean, retryAt?: string | null) {
  if (active && !retryAt) return 2_000
  const delay = Date.parse(retryAt ?? next) - Date.now()
  if (delay < 0) return Math.min(2_000 + Math.floor(-delay / 4), 30_000)
  return Math.max(2_000, Math.min(delay + 500, 60_000))
}
