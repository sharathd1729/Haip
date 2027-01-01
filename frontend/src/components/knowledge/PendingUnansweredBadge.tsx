"use client";
// Compact Owner Home badge surfacing pending unanswered KB questions.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { MessageSquare } from "@/lib/icons";
import api from "@/lib/api";

export function PendingUnansweredBadge() {
  const { data } = useQuery<{ pending_count: number }>({
    queryKey: ["kb-unanswered-count"],
    queryFn: () => api.get("/kb/unanswered/count").then((r) => r.data),
    staleTime: 60_000,
    retry: 1,
  });

  const count = data?.pending_count ?? 0;
  if (count <= 0) return null;

  return (
    <Link
      href="/dashboard/settings/knowledge?tab=unanswered"
      className="inline-flex items-center gap-1.5 rounded-full border border-[#E8876B]/50 bg-[#E8876B]/10 px-3 py-1 text-xs font-semibold text-[#B4523A] transition hover:bg-[#E8876B]/20"
    >
      <MessageSquare className="h-3.5 w-3.5" />
      <span>{count} unanswered {count === 1 ? "question" : "questions"}</span>
    </Link>
  );
}
