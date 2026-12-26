"use client";
import { useEffect } from "react";
import "./globals.css";

// Last resort: the root layout itself failed, so there is no shell, provider or kit here. Plain markup on the same tokens.
export default function GlobalError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  useEffect(() => {
    console.error("global_render_error", error.digest ?? "", error.message);
  }, [error]);

  const btn = "inline-flex min-h-11 items-center rounded-xl px-4 text-[13.5px] font-semibold";
  return (
    <html lang="en">
      <body className="min-h-screen bg-[var(--haip-app-bg)] font-sans">
        <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-2 px-6 text-center">
          <h1 className="text-[22px] font-semibold text-[var(--haip-fg)]">HAIP hit a problem</h1>
          <p className="text-[14px] leading-relaxed text-[var(--haip-fg-subtle)]">
            Something went wrong while loading the app. Try again, or go back to Today.
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={unstable_retry} className={`${btn} border border-[var(--haip-border-strong)] bg-[var(--haip-card)] text-[var(--haip-fg)]`}>
              Try again
            </button>
            <a href="/dashboard" className={`${btn} bg-[var(--haip-action)] text-[var(--haip-on-action)]`}>Go to Today</a>
          </div>
          {error.digest && <p className="mt-3 text-[12px] tabular-nums text-[var(--haip-fg-subtle)]">Reference {error.digest}</p>}
        </main>
      </body>
    </html>
  );
}
