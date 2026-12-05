"use client";
// One Bookings area, two views of the same bookings: Calendar (the default, first in nav.ts) and List. Both routes stay; this
// switch is the shared control on top of each. Links, not tabs, so back/forward and a shared URL land on the same view.
import Link from "next/link";
import { Calendar, List } from "@/lib/icons";
import { cn } from "@/lib/utils";

export type BookingsView = "calendar" | "list";

const VIEWS: { value: BookingsView; label: string; href: string; Icon: typeof Calendar }[] = [
  { value: "calendar", label: "Calendar", href: "/dashboard/portfolio/calendar", Icon: Calendar },
  { value: "list", label: "List", href: "/dashboard/bookings", Icon: List },
];

export function BookingsViewSwitch({ current, className }: { current: BookingsView; className?: string }) {
  return (
    <nav aria-label="Bookings view" className={cn("flex w-fit gap-1 rounded-full bg-[var(--haip-tabs-track)] p-1", className)}>
      {VIEWS.map(({ value, label, href, Icon }) => {
        const on = value === current;
        return (
          <Link key={value} href={href} aria-current={on ? "page" : undefined}
            className={cn(
              "flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-semibold transition-colors max-md:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
              on ? "bg-[var(--haip-tab-active-bg)] text-[var(--haip-tab-active-fg)] shadow-[var(--haip-shadow-sm)]" : "text-[var(--haip-tab-fg)] hover:bg-[var(--hover-bg)]",
            )}>
            <Icon size={15} aria-hidden /> {label}
          </Link>
        );
      })}
    </nav>
  );
}
