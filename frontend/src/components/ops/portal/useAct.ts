"use client";
// One way to press a button on an Operations screen: send, refresh what changed, and say so when it failed.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { useToast } from "@/components/ui/toast";
import { errorText } from "@/components/marketing/ads";

export interface Act { path: string; method?: "post" | "put" | "patch" | "delete"; body?: unknown; done?: string | ((data: unknown) => string) }
export function useAct<T = unknown>(onDone?: (data: T) => void) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ path, method = "post", body }: Act) => api.request<T>({ url: path, method, data: body }).then(r => r.data),
    onSuccess: (data, a) => { const done = typeof a.done === "function" ? a.done(data) : a.done; if (done) toast({ title: done, variant: "success" }); onDone?.(data); },
    onError: e => toast({ title: "Not saved", description: errorText(e, "Please try again."), variant: "error" }),
    onSettled: () => qc.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith("ops") }),
  });
}
