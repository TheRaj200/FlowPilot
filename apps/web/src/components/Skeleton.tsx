export function Skeleton({ variant = 'list' }: { variant?: 'page' | 'list' | 'report' | 'billing' | 'plans' }) {
  if (variant === 'page') {
    return (
      <div className="skel-page" role="status" aria-label="Loading">
        <div className="skel skel-hero" />
        <div className="skel-wrap">
          <div className="skel skel-title" />
          <div className="skel skel-row" />
          <div className="skel skel-row" />
        </div>
      </div>
    )
  }
  if (variant === 'report') {
    return (
      <div className="skel-wrap" role="status" aria-label="Loading report">
        <div className="skel-grid">
          <div className="skel skel-card" />
          <div className="skel skel-card" />
          <div className="skel skel-card" />
          <div className="skel skel-card" />
        </div>
        <div className="skel skel-block" />
      </div>
    )
  }
  if (variant === 'billing') {
    return (
      <div className="skel-wrap" role="status" aria-label="Loading billing">
        <div className="skel skel-block" />
        <div className="skel-grid skel-grid-3">
          <div className="skel skel-tall" />
          <div className="skel skel-tall" />
          <div className="skel skel-tall" />
        </div>
      </div>
    )
  }
  if (variant === 'plans') {
    return (
      <div className="skel-wrap" role="status" aria-label="Loading plans">
        <div className="skel skel-hero" />
        <div className="skel skel-row" />
        <div className="skel skel-row" />
        <div className="skel skel-row" />
      </div>
    )
  }
  return (
    <div className="skel-list" role="status" aria-label="Loading">
      <div className="skel skel-row" />
      <div className="skel skel-row" />
      <div className="skel skel-row" />
    </div>
  )
}
