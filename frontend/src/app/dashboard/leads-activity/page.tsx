"use client";
// Lead activity now lives in Reports > Calls & team; this route stays for old links and the panel's own date/agent links.
import { LeadsActivityPanel } from "@/components/reports/LeadsActivityPanel";

export default function LeadsActivityPage() {
  return <LeadsActivityPanel />;
}
