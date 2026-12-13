"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { AlertTriangle } from "@/lib/icons";
import { useToast } from "@/components/ui/toast";
import api from "@/lib/api";
import { pbtn, sbtn } from "./inboxUi";

/** Phone-decline alert plan: inline callout above the AI draft/composer
 * when the guest explicitly declined to share a phone number (see backend
 * concierge_draft.py's _maybe_alert_phone_decline). Renders whenever
 * ConversationDetail carries an open phone_decline_task -- both actions
 * clear it: "I'll handle this" marks the Task done (same PATCH
 * FollowUpTasksPanel already uses), "Assign to me" sets
 * Conversation.assigned_to via the conversations PATCH route. */

interface PhoneDeclineTask {
  id: string;
  title: string;
}

export function PhoneDeclineCallout({
  conversationId,
  task,
}: {
  conversationId: string;
  task: PhoneDeclineTask;
}) {
  const { data: session } = useSession();
  const qc = useQueryClient();
  const { toast } = useToast();
  const currentUserId = session?.user?.id;

  const handleTask = useMutation({
    mutationFn: () => api.patch(`/tasks/${task.id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["conversation", conversationId] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["tasks", conversationId] });
    },
    onError: () => toast({ variant: "error", title: "Could not update task", description: "Please try again." }),
  });

  const assignToMe = useMutation({
    mutationFn: () => api.patch(`/conversations/${conversationId}`, { assigned_to: currentUserId }),
    onSuccess: () => {
      toast({ title: "Assigned to you" });
      qc.invalidateQueries({ queryKey: ["conversation", conversationId] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
    },
    onError: () => toast({ variant: "error", title: "Could not assign", description: "Please try again." }),
  });

  // Mockup: a soft accent card under the trip bar, its icon in a solid accent circle, both buttons beneath.
  return (
    <div className="shrink-0 border-b border-[var(--haip-border)] bg-[var(--haip-app-bg)] px-4 pb-2.5 pt-3.5">
      <div role="alert" className="flex items-start gap-3 rounded-xl bg-[var(--haip-accent-light)] px-3.5 py-3">
        <span aria-hidden className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-[var(--haip-accent-ink)] text-primary-foreground">
          <AlertTriangle size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold text-[var(--haip-fg)]">The guest doesn’t want to share a phone number</p>
          <p className="mt-[3px] text-[13px] leading-[1.45] text-[var(--haip-fg-2)]">Reply here on Instagram. Don’t wait for a number that isn’t coming.</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" onClick={() => handleTask.mutate()} disabled={handleTask.isPending} className={pbtn}>I’ll handle this</button>
            {currentUserId && (
              <button type="button" onClick={() => assignToMe.mutate()} disabled={assignToMe.isPending} className={sbtn}>Assign to me</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
