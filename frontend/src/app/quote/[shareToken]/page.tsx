"use client";
// Public shareable 2-page A4 Quotation PDF page (/quote/[shareToken]).
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Check, Copy, Loader2, Printer } from "lucide-react";
import { publicItineraryApi, type ItineraryDraft } from "@/lib/itinerary";
import { QuotationPdfDocument } from "@/components/itinerary/QuotationPdfDocument";

export default function SharedQuotePage() {
  const params = useParams<{ shareToken: string }>();
  const token = params?.shareToken || "";
  const [draft, setDraft] = useState<ItineraryDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!token) return;
    publicItineraryApi
      .getShared(token)
      .then(setDraft)
      .catch((e) => setError(e instanceof Error ? e.message : "Quotation not found."));
  }, [token]);

  function copyLink() {
    if (typeof window === "undefined") return;
    void navigator.clipboard.writeText(window.location.href).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F6] p-6 text-sm text-red-700">
        {error}
      </div>
    );
  }
  if (!draft) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F6] text-sm text-[#645E52]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading quotation…
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#ECE9E2] px-4 py-6 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-[794px] flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-4 py-3 shadow-sm print:hidden">
        <div className="text-xs text-[#645E52]">
          <strong className="text-[#111111]">{draft.quote_ref}</strong> · {draft.guest_name || "Personalized Quotation"}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={copyLink}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#E6DFD1] px-3 text-xs font-medium text-[#111111] hover:bg-[#FAF9F6]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy Link"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-semibold text-white hover:opacity-90"
          >
            <Printer className="h-3.5 w-3.5" />
            Download / Print 2-Page PDF
          </button>
        </div>
      </div>

      <QuotationPdfDocument draft={draft} />
    </div>
  );
}
