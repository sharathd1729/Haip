"use client";
// Send the published packages (a WhatsApp list) or HAIP's booking form (a WhatsApp Flow) in the open chat.
// Backend: POST /conversations/{id}/send-packages | send-booking-form (endpoints/wa_growth.py). The composer shows these as
// two tools ("Packages", "Booking form"); a refusal shows in words beside them.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";

export type SellWhat = "send-packages" | "send-booking-form";

export function useChatSell(conversationId: string | null | undefined) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const send = useMutation({
    mutationFn: (what: SellWhat) => api.post(`/conversations/${conversationId}/${what}`),
    onSuccess: () => { setError(""); qc.invalidateQueries({ queryKey: ["conversation", conversationId] }); },
    onError: (e) => setError((e as { response?: { data?: { detail?: string } } })?.response?.data?.detail || "Couldn't send. Try again."),
  });
  return {
    send: (what: SellWhat) => { if (conversationId) send.mutate(what); },
    busy: (what: SellWhat) => send.isPending && send.variables === what,
    pending: send.isPending,
    error,
    clearError: () => setError(""),
  };
}
