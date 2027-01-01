import { Suspense } from "react";
import { StaffQuotationDesk } from "@/components/itinerary/StaffQuotationDesk";

export default function ItinerariesPage() {
  return (
    <div className="p-4 sm:p-6 print:p-0">
      <Suspense fallback={<div className="text-sm text-[var(--haip-fg-muted)]">Loading Quotation Desk…</div>}>
        <StaffQuotationDesk />
      </Suspense>
    </div>
  );
}
