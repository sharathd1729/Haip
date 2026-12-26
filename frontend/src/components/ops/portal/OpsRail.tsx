"use client";
// The Operations area's own menu (approved drawings): a dark rail on a computer, a scrolling strip under the header on a phone.
// It takes the place of HAIP's menu on /dashboard/ops/*; "HAIP" at the bottom goes back.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BellRing, CalendarDays, ChartColumn, ClipboardCheck, FolderOpen, MapPin, ShoppingBag, Smartphone, Star, Users, Wrench } from "lucide-react";
import api from "@/lib/api";
import { useAppPathname } from "@/lib/useAppPathname";
import { useSegment } from "@/lib/segments";
import { useBrandTheme } from "@/components/providers/BrandThemeProvider";
import type { Board } from "@/lib/opsPortal";
import { c } from "./kit";

const LINKS = [
  { href: "/dashboard/ops/live", label: "Live", icon: BellRing },
  { href: "/dashboard/ops/arrivals", label: "Today", icon: CalendarDays },
  { href: "/dashboard/ops/jobs", label: "Jobs", icon: Wrench },
  { href: "/dashboard/ops/checklists", label: "Checklists", icon: ClipboardCheck },
  { href: "/dashboard/ops/extras", label: "Extras", icon: ShoppingBag },
  { href: "/dashboard/ops/map", label: "Map", icon: MapPin, fleet: true },
  { href: "/dashboard/ops/staff", label: "Team", icon: Users, also: ["/dashboard/ops/alerts"] },
  { href: "/dashboard/ops/reviews", label: "Reviews", icon: Star },
  { href: "/dashboard/ops/results", label: "Results", icon: ChartColumn },
  { href: "/dashboard/ops/guest-app", label: "Guest app", icon: Smartphone },
  { href: "/dashboard/ops", label: "Files", icon: FolderOpen, also: ["/dashboard/ops/files", "/dashboard/ops/money", "/dashboard/ops/fleet"] },
];
export const inOps = (path: string) => path === "/dashboard/ops" || path.startsWith("/dashboard/ops/");
export const useBoard = () => useQuery<Board>({ queryKey: ["ops-board"], queryFn: () => api.get("/ops/board").then(r => r.data), staleTime: 5_000, refetchInterval: 10_000, refetchOnWindowFocus: true });

/** HAIP's own rail steps aside on the Operations screens (computer only; the phone keeps its header and tabs). The command bar stays: search, alerts and the account menu are global. */
export function OutsideOps({ children }: { children: React.ReactNode }) {
  return inOps(useAppPathname()) ? null : <>{children}</>;
}

export function OpsRail({ phone }: { phone?: boolean }) {
  const path = useAppPathname();
  return inOps(path) ? <Rail path={path} phone={phone} /> : null;
}

function Rail({ path, phone }: { path: string; phone?: boolean }) {
  const fleet = useSegment().ops.fleet;
  const { theme } = useBrandTheme();
  const waiting = (useBoard().data?.requests ?? []).filter(r => r.stage === "received").length;
  const links = LINKS.filter(l => fleet || !l.fleet).map(l => ({
    ...l, on: l.href === "/dashboard/ops" ? path === l.href || !!l.also?.some(a => path.startsWith(a)) : path === l.href || path.startsWith(`${l.href}/`) || !!l.also?.some(a => path.startsWith(a)),
  }));
  if (phone) return (
    <nav aria-label="Operations" className={c.chips} style={{ padding: "10px 16px 0" }}>
      {links.map(l => <Link key={l.href} href={l.href} className={c.chip} style={{ minHeight: 44 }} aria-current={l.on ? "page" : undefined}>{l.label}{l.label === "Live" && waiting > 0 ? ` ${waiting}` : ""}</Link>)}
    </nav>
  );
  return (
    <nav aria-label="Operations" className={c.rail}>
      <Link href="/dashboard/ops/live" className={c.railLogo} aria-label={`${theme.companyName ?? "HAIP"} operations`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {theme.logoUrl ? <img src={theme.logoUrl} alt="" /> : (theme.companyName ?? "H").slice(0, 1)}
      </Link>
      {links.map(l => (
        <Link key={l.href} href={l.href} className={c.railItem} aria-current={l.on ? "page" : undefined}>
          <l.icon size={21} strokeWidth={1.7} aria-hidden />{l.label}
          {l.label === "Live" && waiting > 0 && <span className={c.railCount} aria-label={`${waiting} new`}>{waiting}</span>}
        </Link>
      ))}
      <span style={{ flex: 1 }} />
      <Link href="/dashboard" className={c.railItem}><ArrowLeft size={21} strokeWidth={1.7} aria-hidden />HAIP</Link>
    </nav>
  );
}
