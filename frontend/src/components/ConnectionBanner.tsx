"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { WifiOff } from "@/lib/icons";
import { useConnectionStatusStore } from "@/store/connectionStatus";
import { queryClient } from "@/lib/queryClient";
import api from "@/lib/api";

// Pairs with api.ts's response interceptor, which flips `offline` to true
// the moment a request times out / fails with no response (e.g. the API
// container mid-restart during a VPS redeploy) and back to false the moment
// any request succeeds again. That alone only recovers when *something*
// happens to fire a new request -- a user idle on a page with
// refetchOnWindowFocus/refetchOnReconnect both off (see queryClient.ts)
// would otherwise sit on a dead page indefinitely. This polls the API every
// few seconds while offline so recovery doesn't depend on user action.
// It asks /api/v1/auth/me, not /health: in production the API is served under
// /api/v1 on the site's own host, where /health is a Next.js 404 page, so the
// old probe could never clear the banner. Any answer below 500 (a 401 here)
// comes from the API itself; 502/503/504 mean the proxy could not reach it.
export function ConnectionBanner() {
  const pathname = usePathname();
  const isDesignLab = Boolean(pathname?.startsWith("/design-lab"));
  const offline = useConnectionStatusStore((s) => s.offline);
  const setOffline = useConnectionStatusStore((s) => s.setOffline);

  useEffect(() => {
    if (!offline || isDesignLab) return;
    const id = setInterval(async () => {
      try {
        const res = await fetch(`${api.defaults.baseURL}/auth/me`, { cache: "no-store" });
        if (res.status < 500) {
          setOffline(false);
          queryClient.invalidateQueries();
        }
      } catch {
        // still down — keep polling
      }
    }, 4_000);
    return () => clearInterval(id);
  }, [offline, setOffline, isDesignLab]);

  if (!offline || isDesignLab) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-0 inset-x-0 z-50 flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium bg-[var(--haip-banner-warn-bg)] text-[var(--haip-banner-warn-fg)]"
    >
      <WifiOff size={14} className="flex-shrink-0 animate-pulse" />
      Trouble reaching HAIP — retrying automatically…
    </div>
  );
}
