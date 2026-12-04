"use client";

/**
 * Client-side shell that mounts all global overlay components for the
 * dashboard. Imported once in dashboard/layout.tsx (server component).
 *
 * Components mounted here:
 *   - CommandPalette   (X6) — Cmd+K global shortcut, rendered outside flow

 */

import { CommandPalette } from "@/components/ui/CommandPalette";

export function DashboardClientShell() {
  return (
    <>
      {/* Global Cmd+K command palette — renders as a portal overlay */}
      <CommandPalette />
    </>
  );
}
