"use client";
// Where a phone alert lands: it cannot carry the private link, so this opens the page this phone used last.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loading, Problem } from "@/components/guest/kit";
import c from "@/components/guest/guest.module.css";

export default function TeamHome() {
  const router = useRouter();
  const [none, setNone] = useState(false);
  useEffect(() => {
    let last: string | null = null;
    try { last = localStorage.getItem("haip.team.last"); } catch { /* private mode */ }
    if (last) router.replace(`/r/team/${last}`); else setNone(true);
  }, [router]);
  return <div className={c.app} data-kind="team"><div className={c.shell}>{none ? <Problem title="Open your own link" hint="Send “My jobs” on WhatsApp to the business. The answer has your private link." /> : <Loading />}</div></div>;
}
