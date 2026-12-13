"use client";
// The Leads list. Phones get their own compact list (components/leads/phone/PhoneLeads.tsx); tablets and desktops get the
// list approved on the design canvas (components/leads/list/LeadsQueue.tsx, Dec 2026).
import { useIsPhone } from "@/lib/useIsPhone";
import { PhoneLeads } from "@/components/leads/phone/PhoneLeads";
import { LeadsQueue } from "@/components/leads/list/LeadsQueue";

export default function Leads360Page() {
  return useIsPhone() ? <PhoneLeads /> : <LeadsQueue />;
}
