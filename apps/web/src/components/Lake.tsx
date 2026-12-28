// The scenery stays still. Only the small foreground layers animate.
export function Lake() {
  return (
    <div className="lake" aria-hidden="true">
      <div className="hills day" />
      <div className="hills night" />
      <svg className="flock" viewBox="0 0 120 44" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.65">
        <path d="M2 23q6 0 10 5 4-6 10-7M29 11q6 0 9 4 2-4 8-5M67 29q4 0 7 3 2-3 6-3M102 5q4 0 7 3 3-4 6-4" />
      </svg>
      <svg className="boat" viewBox="0 0 42 56">
        <path fill="var(--mast)" d="M21 4h1v32h-1z" />
        <path fill="var(--sail)" d="M20 5 7 32h13z" />
        <path fill="#fffbe5" d="M23 12v19h10z" />
        <path fill="var(--hull)" d="m5 35 32-1-6 5H10Z" />
        <path opacity=".6" stroke="var(--hull)" d="M10 41h22m-27 3h13" />
        <path className="reflection" stroke="var(--sail)" strokeWidth="1.5" d="M14 46h10m-6 3h9m-12 3h6" />
      </svg>
    </div>
  )
}
