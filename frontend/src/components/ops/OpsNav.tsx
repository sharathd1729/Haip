"use client";
// The pages behind "Files" in the Operations menu (OpsRail): Files (every booking's file), Money (what stays owe) and Fleet (each
// vehicle's papers, defects, services, stock). Pills, 44px tall, scrolls sideways never.
import Link from "next/link";
import { useAppPathname } from "@/lib/useAppPathname";
import { cn } from "@/lib/utils";
import { useSegment } from "@/lib/segments";

const LINKS = [
  { href: "/dashboard/ops", label: "Files" },
  { href: "/dashboard/ops/money", label: "Money" },
  { href: "/dashboard/ops/fleet", label: "Fleet" },
];
const VEHICLE_ONLY = ["/dashboard/ops/fleet"];

export function OpsNav() {
  const path = useAppPathname();
  const fleet = useSegment().ops.fleet;  // Fleet + Map = vehicles: trip segments only
  return (
    <nav aria-label="Ops" className="flex gap-2">
      {LINKS.filter(l => fleet || !VEHICLE_ONLY.includes(l.href)).map(l => {
        const on = path === l.href;
        return (
          <Link key={l.href} href={l.href} aria-current={on ? "page" : undefined}
            className={cn("inline-flex min-h-11 flex-1 items-center justify-center rounded-full border px-4 text-[15px] font-semibold sm:flex-none",
              on ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-border)] bg-[var(--haip-card)] text-[var(--haip-fg)]")}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
