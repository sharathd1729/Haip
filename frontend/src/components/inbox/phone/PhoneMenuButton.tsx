"use client";
// Phone list pages own their header (owner, 28 Nov 2026): the search row is the header and the menu sits inside it. While this
// button is on screen the app's own top bar steps aside (data-phone-own-header, globals.css), so there is one row, not two.
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { Menu } from "@/lib/icons";
import { MobileMenuSheet } from "@/components/layout/MobileNav";

export const OWN_HEADER_ATTR = "data-phone-own-header";

export function PhoneMenuButton() {
  const [open, setOpen] = useState(false);
  const { data } = useSession();
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute(OWN_HEADER_ATTR, "");
    return () => root.removeAttribute(OWN_HEADER_ATTR);
  }, []);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open}
        className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-[var(--haip-fg-2)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
        <Menu size={21} aria-hidden />
      </button>
      <MobileMenuSheet open={open} onClose={() => setOpen(false)} user={data?.user as { name?: string; email?: string; role?: string } | undefined} />
    </>
  );
}
