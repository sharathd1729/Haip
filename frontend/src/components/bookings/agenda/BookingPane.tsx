"use client";
// Where an opened booking shows: a side pane next to the agenda from 1100px (the list stays usable), a full-screen sheet on
// anything narrower (focus held inside, Escape or the back arrow closes it).
import { useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { BookingDetailView } from "@/components/bookings/BookingDetailView";
import { cn } from "@/lib/utils";

export const PANE_QUERY = "(min-width: 1100px)";
const DRAWER_BACKDROP = "fixed inset-0 z-[80] bg-black/50 max-md:hidden";   // same scrim as the kit Drawer
const DRAWER_POPUP = "z-[80] md:left-auto md:w-[min(560px,100vw)] md:border-l md:border-[var(--haip-border)] md:shadow-[var(--haip-shadow-lg)]";

/** true from 1100px, false below, null until the first check in the browser (so a ?b= link never flashes the wrong one). */
export function useIsPaneWide(): boolean | null {
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia(PANE_QUERY);
    const apply = () => setWide(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  return wide;
}

export function BookingSidePane({ id, onClose }: { id: string; onClose: () => void }) {
  return (
    <aside aria-label="Booking details" className="w-[520px] shrink-0 overflow-y-auto border-l border-[var(--haip-border)] bg-[var(--haip-bg,var(--background))]">
      <BookingDetailView key={id} id={id} variant="pane" onClose={onClose} />
    </aside>
  );
}

/** `drawer`: from 768px the booking slides in as a right-hand drawer over the page (the calendar stays visible behind a dim
 *  backdrop); below 768px it is still full screen. z-[80] clears the calendar's own full-screen mode (z-70). */
export function BookingFullSheet({ id, onClose, drawer = false }: { id: string | null; onClose: () => void; drawer?: boolean }) {
  return (
    <Dialog.Root open={!!id} onOpenChange={o => { if (!o) onClose(); }}>
      <Dialog.Portal>
        {drawer && <Dialog.Backdrop className={DRAWER_BACKDROP} />}
        <Dialog.Popup aria-label="Booking details"
          className={cn("fixed inset-0 overflow-y-auto bg-[var(--haip-bg,var(--background))] pb-[max(1.5rem,env(safe-area-inset-bottom))] outline-none",
            drawer ? DRAWER_POPUP : "z-50")}>
          <Dialog.Title className="sr-only">Booking details</Dialog.Title>
          {id && <BookingDetailView key={id} id={id} variant="pane" onClose={onClose} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
