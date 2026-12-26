// Simple stroke icons of real things (no AI symbols). Decorative: always aria-hidden.
const PATHS = {
  message: <path d="M4 5h16v11H10l-6 4V5z" />,
  pin: (
    <>
      <path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z" />
      <circle cx="12" cy="10.5" r="2.3" />
    </>
  ),
  rupee: <path d="M7 4.5h10M7 9h10M8.5 4.5c4.6 0 6.5 1.6 6.5 4.5s-2.4 4.5-7 4.5L16 20" />,
  clipboard: (
    <>
      <rect x="5.5" y="4.5" width="13" height="16.5" rx="2" />
      <path d="M9 3h6v3.2H9zM8.8 11h6.4M8.8 14.5h6.4M8.8 18h3.6" />
    </>
  ),
  camera: (
    <>
      <path d="M3.5 8h3.2l1.8-2.5h7l1.8 2.5h3.2V19h-17z" />
      <circle cx="12" cy="13" r="3.4" />
    </>
  ),
  key: (
    <>
      <circle cx="7.5" cy="12" r="3.6" />
      <path d="M11.1 12H20.5v3.2M17.2 12v2.4" />
    </>
  ),
  door: (
    <>
      <path d="M6.5 21V3.5h11V21M3.5 21h17" />
      <circle cx="14.5" cy="12.5" r="0.9" fill="currentColor" />
    </>
  ),
  reply: (
    <>
      <path d="M4 5h16v11H10l-6 4V5z" />
      <path d="M8 9.5h8M8 12.5h5" />
    </>
  ),
  ledger: (
    <>
      <path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5z" />
      <path d="M5 20.5A2.5 2.5 0 0 1 7.5 18H19v3H7.5M9 7.5h6M9 10.5h4" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2" />
      <path d="M10.5 18.5h3" />
    </>
  ),
  bed: <path d="M3 19V7.5M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7.5v6M6.5 12.2a1.8 1.8 0 1 0 0-.1" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  arrowDown: <path d="M12 5v14M6 13l6 6 6-6" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  pool: (
    <>
      <path d="M3 15c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0 3-1.2 4.5 0M3 19c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0 3-1.2 4.5 0" />
      <path d="M8 13V5.5a2 2 0 0 1 4 0M14 13V5.5a2 2 0 0 1 4 0M8 8.5h6" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
    </>
  ),
  receipt: (
    <>
      <path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" />
      <path d="M9 8h6M9 11.5h6M9 15h3.5" />
    </>
  ),
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
