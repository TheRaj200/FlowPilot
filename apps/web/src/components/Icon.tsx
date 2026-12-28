const paths = {
  moon: 'M19.8 14.8a8.7 8.7 0 0 1-10.6-11 8.4 8.4 0 1 0 10.6 11Z',
  sun: 'M16.1 12a4.1 4.1 0 1 1-8.2 0 4.1 4.1 0 1 1 8.2 0M12 1.6v2.2m0 16.4v2.2M1.6 12h2.2m16.4 0h2.2M4.55 4.55l1.6 1.6m11.7 11.7 1.6 1.6m0-14.9-1.6 1.6M6.15 17.85l-1.6 1.6',
  feather: 'M3 21 16.3 7.7M6 18C4.7 8.6 12 3.1 21 3c-.3 4-1.3 7-3.2 9.1l-4 .9 1.6 1.5C13 17 9.6 18 6 18Z',
  clock: 'M5.4 5.7A9 9 0 1 1 3.1 13M2.8 4v4.1H7M12 7v5.2l3.6 1.9',
  globe: 'M21.2 12a9.2 9.2 0 1 1-18.4 0 9.2 9.2 0 1 1 18.4 0M2.8 12h18.4M12 2.8C6.5 7.3 6.5 16.7 12 21.2c5.5-4.5 5.5-13.9 0-18.4Z',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  check: 'M4 12.5 9.3 18 20 6.5',
  reset: 'M3 12A9 9 0 1 0 6 5.3L3 8M3 3v5h5',
}

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}
