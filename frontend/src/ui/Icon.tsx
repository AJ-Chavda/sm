const P: Record<string, string> = {
  play: 'M8 5v14l11-7z',
  stop: 'M6 6h12v12H6z',
  camera: 'M12 8.8a3.7 3.7 0 100 7.4 3.7 3.7 0 000-7.4zM9 3L7.2 5H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V7a2 2 0 00-2-2h-3.2L15 3zm3 15a5.5 5.5 0 110-11 5.5 5.5 0 010 11z',
  pin: 'M12 2a7 7 0 00-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 00-7-7zm0 9.5A2.5 2.5 0 1112 6.5a2.5 2.5 0 010 5z',
  nav: 'M12 2L4.5 20.3l.7.7L12 18l6.8 3 .7-.7z',
  check: 'M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  close: 'M19 6.4L17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z',
  warn: 'M1 21h22L12 2zm12-3h-2v-2h2zm0-4h-2v-4h2z',
  plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z',
  history: 'M13 3a9 9 0 00-9 9H1l3.9 3.9.1.1L9 12H6a7 7 0 112.1 5l-1.4 1.4A9 9 0 1013 3zm-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8z',
  download: 'M5 20h14v-2H5zM19 9h-4V3H9v6H5l7 7z',
  left: 'M15.4 7.4L14 6l-6 6 6 6 1.4-1.4L10.8 12z',
  right: 'M8.6 16.6L10 18l6-6-6-6-1.4 1.4 4.6 4.6z',
  search: 'M10 4a6 6 0 104.47 10l4.77 4.77 1.41-1.41L15.9 12.6A6 6 0 0010 4zm0 2a4 4 0 110 8 4 4 0 010-8z',
  cloud: 'M19.4 10A7.5 7.5 0 005.3 8 6 6 0 006 20h13a5 5 0 00.4-10z',
  cloudoff: 'M19.4 10A7.5 7.5 0 008 5.4l1.5 1.5A5.5 5.5 0 0117.5 11v.5H19a3 3 0 011.2 5.8l1.4 1.4A5 5 0 0019.4 10zM3 5.3L5.8 8A6 6 0 006 20h11.7l2 2 1.3-1.3L4.3 4zM7.7 10l8 8H6a4 4 0 01-.3-8z',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z',
  logout: 'M17 7l-1.4 1.4 2.6 2.6H8v2h10.2l-2.6 2.6L17 17l5-5zM4 5h8V3H4a2 2 0 00-2 2v14a2 2 0 002 2h8v-2H4z',
  route: 'M19 15.2V5a3 3 0 00-6 0v14a1 1 0 01-2 0V8.8a3 3 0 10-2 0V19a3 3 0 006 0V5a1 1 0 012 0v10.2a3 3 0 102 0z',
  expand: 'M5 5h5V3H3v7h2zm9-2v2h5v5h2V3zm5 16h-5v2h7v-7h-2zM5 14H3v7h7v-2H5z',
  receipt: 'M18 17H6v-2h12zm0-4H6v-2h12zm0-4H6V7h12zM3 22l1.5-1.5L6 22l1.5-1.5L9 22l1.5-1.5L12 22l1.5-1.5L15 22l1.5-1.5L18 22l1.5-1.5L21 22V2l-1.5 1.5L18 2l-1.5 1.5L15 2l-1.5 1.5L12 2l-1.5 1.5L9 2 7.5 3.5 6 2 4.5 3.5 3 2z',
  shield: 'M12 1L3 5v6c0 5.6 3.8 10.7 9 12 5.2-1.3 9-6.4 9-12V5zm-2 16l-4-4 1.4-1.4 2.6 2.6 6.6-6.6L18 9z',
  flag: 'M14.4 6L14 4H5v17h2v-7h5.6l.4 2h7V6z',
  edit: 'M3 17.2V21h3.8l11-11-3.8-3.8zM20.7 7a1 1 0 000-1.4l-2.3-2.3a1 1 0 00-1.4 0l-1.8 1.8 3.8 3.8z',
  clip: 'M19 3h-4.2A3 3 0 0012 1a3 3 0 00-2.8 2H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V5a2 2 0 00-2-2zm-7 0a1 1 0 110 2 1 1 0 010-2zm2 14H7v-2h7zm3-4H7v-2h10zm0-4H7V7h10z',
}
export function Icon({ n, size = 20 }: { n: string; size?: number }) {
  if (n === 'spinner') return <svg className="spin" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray="42 100" strokeLinecap="round" /></svg>
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path d={P[n] || ''} fill="currentColor" /></svg>
}
