"use client";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";

/** One Reports tab for one period preset (GET /reports/area/{tab}). A 403 is final, so it is not retried. */
export function useArea<T>(tab: string, preset: string) {
  return useQuery<T>({
    queryKey: ["reports-area", tab, preset],
    queryFn: () => api.get(`/reports/area/${tab}`, { params: { date_preset: preset } }).then(r => r.data),
    staleTime: 60_000,
    retry: (n, e) => (e as { response?: { status?: number } })?.response?.status !== 403 && n < 1,
  });
}
