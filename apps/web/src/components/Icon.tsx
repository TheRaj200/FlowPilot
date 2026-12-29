const paths = {
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4v16l13-8Z',
  edit: 'm15 5 4 4M4 16l-1 5 5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0Z',
  lock: 'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1Zm2 0V7a4 4 0 1 1 8 0v3',
  chevron: 'm6 9 6 6 6-6',
  external: 'M6 18 18 6M7 6h11v11',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  hidden: 'm3 3 18 18M9 5.5A10 10 0 0 1 12 5c6.5 0 10 7 10 7a18 18 0 0 1-3 4M6 7a19 19 0 0 0-4 5s3.5 7 10 7q2.6 0 4.6-1M9 10a3.5 3.5 0 0 0 5 5',
  arrow: 'M3 12h17M14 6l6 6-6 6',
  back: 'M21 12H4m6-6-6 6 6 6',
  mail: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM4 7l8 6 8-6',
  exit: 'M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5m-1-9h12m-5-5 5 5-5 5',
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
