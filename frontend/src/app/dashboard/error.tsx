"use client";
import { useEffect } from "react";
import Link from "next/link";
import { ErrorState } from "@/components/ui/kit";

// Catches a render error in any dashboard page; the shell (rail, command bar) stays usable around it.
export default function DashboardError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  useEffect(() => {
    console.error("dashboard_render_error", error.digest ?? "", error.message);
  }, [error]);

  return (
    <div className="mx-auto max-w-xl p-4 pt-10 md:p-6 md:pt-16">
      <ErrorState
        title="This page hit a problem"
        detail="Try again, or go back to Today."
        onRetry={unstable_retry}
        action={
          <Link href="/dashboard" className="inline-flex min-h-11 items-center rounded-xl bg-[var(--haip-action)] px-4 text-[13.5px] font-semibold text-[var(--haip-on-action)] active:scale-[0.98]">
            Go to Today
          </Link>
        }
      />
      {error.digest && <p className="mt-3 text-center text-[12px] tabular-nums text-[var(--haip-fg-subtle)]">Reference {error.digest}</p>}
    </div>
  );
}
