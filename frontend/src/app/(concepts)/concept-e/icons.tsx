// Plain stroke icons of real things (message, phone, calendar, receipt, rupee, clipboard...). Always decorative.
type P = { className?: string };
const base = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  focusable: false,
};

export const IconMessage = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M4 5h16v11H9l-5 4z" />
  </svg>
);
export const IconPhone = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M6 3h3l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z" />
  </svg>
);
export const IconCalendar = ({ className }: P) => (
  <svg {...base} className={className}>
    <rect x="3.5" y="5" width="17" height="15" rx="2" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </svg>
);
export const IconClipboard = ({ className }: P) => (
  <svg {...base} className={className}>
    <rect x="5" y="4.5" width="14" height="16" rx="2" />
    <path d="M9 4.5V3h6v1.5M8.5 11l2 2 4-4M8.5 17h7" />
  </svg>
);
export const IconReceipt = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
    <path d="M9 8h6M9 12h6M9 16h3" />
  </svg>
);
export const IconRupee = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M7 4h11M7 9h11M7 4c6 0 7 2 7 5s-3 5-7 5l7 7" />
  </svg>
);
export const IconBuilding = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M4 20V8l8-4 8 4v12M4 20h16M9 20v-5h6v5M9 10h.01M15 10h.01" />
  </svg>
);
export const IconKey = ({ className }: P) => (
  <svg {...base} className={className}>
    <circle cx="8" cy="15" r="4" />
    <path d="M11 12l8-8M16 7l2 2M14 9l2 2" />
  </svg>
);
export const IconShield = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z" />
  </svg>
);
export const IconCheck = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);
export const IconDot = ({ className }: P) => (
  <svg {...base} className={className}>
    <circle cx="12" cy="12" r="4" />
  </svg>
);
export const IconArrow = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

// Brand mark: three ascending bars in a square, read as "numbers", nothing more.
export const Mark = ({ className }: P) => (
  <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden focusable={false} className={className}>
    <rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="#0E1A2B" />
    <rect x="7" y="15" width="3.2" height="6" rx="1" fill="#7FD1C4" />
    <rect x="12.4" y="11" width="3.2" height="10" rx="1" fill="#FFFFFF" />
    <rect x="17.8" y="7" width="3.2" height="14" rx="1" fill="#FFFFFF" />
  </svg>
);
