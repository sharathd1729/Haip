"use client";
// Leads 360 remembers what you were looking at (owner, 14 Dec 2026: "filtered Yesterday, opened a lead, came back and the
// filter was gone"): the stage or list picked, the filters, Mine / Whole team and whether the filter bar was open. Kept for
// this browser tab only (sessionStorage, like the dashboard period), under the workspace + person, so another account on the
// same device never gets it. Read after mount, never during render (the first client render must equal the server's). A link
// that opens the list already narrowed (?tag=, ?from= ...) wins over what was remembered.
import { useEffect, useState } from "react";

const PREFIX = "haip.leads.view";

export function leadsViewKey(tenantId?: string | null, userId?: string | null): string | null {
  return tenantId && userId ? `${PREFIX}:${tenantId}:${userId}` : null;
}

export function readLeadsView<T>(key: string | null): T | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeLeadsView(key: string | null, value: unknown) {
  if (!key) return;
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: nothing to remember */ }
}

/** Restore the saved view once the session is known (unless `linked()` says the page was opened already narrowed), then
 *  save every change. Returns false until that first restore has run, so nothing is saved over the remembered view. */
export function useRememberedLeadsView<T>(key: string | null, current: T, restore: (saved: T) => void, linked?: () => boolean) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready || !key) return;
    if (!linked?.()) {
      const saved = readLeadsView<T>(key);
      if (saved) restore(saved);
    }
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per account
  }, [key]);
  const snapshot = JSON.stringify(current);
  useEffect(() => {
    if (ready) writeLeadsView(key, JSON.parse(snapshot));
  }, [ready, key, snapshot]);
  return ready;
}
