"use client";
// Saving a HAIP draft a person changed: it is sent as approved with the new words (the same approve endpoint as
// "Send this reply"). The editing itself happens inside the draft card (MessageBubble), not in a box under the chat.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { useToast } from "@/components/ui/toast";

export function useSaveEditedDraft(conversationId: string | null | undefined, onDone: () => void) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const save = (messageId: string, text: string) => {
    if (!conversationId || !text.trim()) return;
    setSaving(true);
    api.post(`/conversations/${conversationId}/messages/${messageId}/approve`, { text })
      .then(() => {
        onDone();
        queryClient.invalidateQueries({ queryKey: ["conversation", conversationId] });
        toast({ variant: "success", title: "Edited draft sent" });
      })
      .catch(() => toast({ variant: "error", title: "Couldn’t send the draft", description: "Nothing was sent. Try again." }))
      .finally(() => setSaving(false));
  };
  return { save, saving };
}
