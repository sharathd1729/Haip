// Plain stroke icons of real things (message, phone, calendar, receipt...). Decorative: always aria-hidden.
const PATHS = {
  message: "M4 5.5h16v10.5H9l-5 4z",
  phone: "M6.5 3.5h3l1.5 4-2 1.3a10 10 0 0 0 6.2 6.2l1.3-2 4 1.5v3c0 1-.8 1.8-1.8 1.8A16 16 0 0 1 4.7 5.3c0-1 .8-1.8 1.8-1.8z",
  calendar: "M4.5 6h15v14h-15zM4.5 10h15M8.5 3.5v4M15.5 3.5v4",
  receipt: "M6 3.5h12v17l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  rupee: "M7 5h10M7 9h10M8 5c4.5 0 6.5 1.6 6.5 4S12.5 13 8 13l7 6.5",
  check: "M5 12.5l4.2 4.2L19 7",
  clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.5l3 2",
  key: "M14.5 4.5a5 5 0 1 1-4.4 7.4L4 18v2.5h3V18h2.5v-2.5H12l.1-.1A5 5 0 0 1 14.5 4.5zM16.5 8.5h.01",
  waves: "M3 9c2 0 2-1.5 4.5-1.5S10 9 12 9s2-1.5 4.5-1.5S19 9 21 9M3 15c2 0 2-1.5 4.5-1.5S10 15 12 15s2-1.5 4.5-1.5S19 15 21 15",
  bed: "M3.5 18.5v-11M3.5 14h17v4.5M20.5 14v-2.5a3 3 0 0 0-3-3h-6V14M7.5 11.5h.01",
  clipboard: "M8.5 4.5h-3v16h13v-16h-3M8.5 3.5h7v3h-7zM8.5 11.5l2 2 4-4M8.5 17h7",
  mail: "M4 6h16v12H4zM4.5 6.5l7.5 6 7.5-6",
  arrow: "M5 12h14M13 6l6 6-6 6",
  chart: "M4.5 20h15M7 16.5v-5M12 16.5V7M17 16.5v-8",
  user: "M12 4.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5",
  door: "M6 20.5v-17h12v17M3.5 20.5h17M14.5 12.5h.01",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6L6 18",
} as const;

export type IconName = keyof typeof PATHS;

export default function Icon({ name, className, size = 18 }: { name: IconName; className?: string; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
