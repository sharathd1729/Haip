import type { Metadata, Viewport } from "next";
import { Fraunces, Inter, Onest } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";
import { PWARegister } from "@/components/PWARegister";
import { UpdateBanner } from "@/components/UpdateBanner";
import { ConnectionBanner } from "@/components/ConnectionBanner";
import { ResumeRevalidator } from "@/components/ResumeRevalidator";

// Resort evergreen type system (owner, 13 Dec 2026): Inter for everything people read and type, Fraunces (a soft serif)
// for page titles, section headings and headline figures through --font-display. Self-hosted by next/font; --font-sans
// and --font-display in globals.css point at these variables, with a system fallback if either fails to load. Onest stays
// loaded only for the marketing site, which reads --font-onest.
const uiFont = Inter({
  subsets: ["latin"],
  variable: "--font-ui",
  display: "swap",
});

const displayFont = Fraunces({
  subsets: ["latin"],
  variable: "--font-display",
  axes: ["opsz"],
  display: "swap",
});

const siteFont = Onest({
  subsets: ["latin"],
  variable: "--font-onest",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFEFB" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1F1B" },
  ],
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "HAIP — Hospitality AI Intelligence Platform",
  description: "Unified inbox + AI call intelligence for luxury hospitality",
  manifest: "/manifest.json",
  openGraph: {
    title: "HAIP — Hospitality AI Intelligence Platform",
    description: "Unified inbox + AI call intelligence for luxury hospitality",
    url: "https://www.genhaip.com",
    siteName: "HAIP",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "HAIP — Hospitality AI Intelligence Platform",
    description: "Unified inbox + AI call intelligence for luxury hospitality",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "HAIP",
  },
  formatDetection: {
    telephone: false,
  },
  // Tabs, bookmarks and home screens use the "A" (teal triangle) from the
  // HAIP wordmark on a white tile -- the full wordmark is unreadable at 16px.
  // src/app/favicon.ico is the same mark.
  icons: {
    icon: [
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    apple: { url: "/apple-touch-icon.png", sizes: "180x180" },
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${uiFont.variable} ${displayFont.variable} ${siteFont.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `
          try {
            var p = window.location.pathname;
            var isApp = p.startsWith('/dashboard') || p.startsWith('/w/') || p.startsWith('/onboarding') || p.startsWith('/login') || p.startsWith('/register');
            if (isApp) {
              var s = localStorage.getItem('haip_color_scheme');
              var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
              if (s === 'dark' || (s === null && prefersDark)) {
                document.documentElement.classList.add('dark');
              }
            }
          } catch(e) {}
        `}} />
      </head>
      <body className="min-h-full bg-background font-sans">
        <Providers>{children}</Providers>
        <PWARegister />
        <UpdateBanner />
        <ConnectionBanner />
        <ResumeRevalidator />
      </body>
    </html>
  );
}
