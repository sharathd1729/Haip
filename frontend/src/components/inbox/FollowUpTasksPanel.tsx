"use client";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Plus } from "@/lib/icons";
import api from "@/lib/api";
import { cn } from "@/lib/utils";

/** HAIP Inbox prototype-wiring plan, ticket 5. Backed by the real Task
 * model (ticket 1) -- POST/GET/PATCH /tasks scoped to this conversation. */

interface TaskItem {
  id: string;
  title: string;
  due_date?: string | null;
  priority: string;
  is_done: boolean;
}

export function FollowUpTasksPanel({ conversationId }: { conversationId: string }) {
  const qc = useQueryClient();
  const [newTitle, setNewTitle] = useState("");

  const { data: tasks = [], isLoading, isError } = useQuery<TaskItem[]>({
    queryKey: ["tasks", conversationId],
    queryFn: () => api.get(`/tasks?conversation_id=${conversationId}`).then(r => r.data),
    staleTime: 15_000,
  });

  const addTask = useMutation({
    mutationFn: (title: string) =>
      api.post("/tasks", { title, conversation_id: conversationId, priority: "medium" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks", conversationId] });
      setNewTitle("");
    },
  });

  const toggleTask = useMutation({
    mutationFn: (taskId: string) => api.patch(`/tasks/${taskId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks", conversationId] }),
  });

  // Guest panel › To do (mockup): one row per task with a square tick, its due day under it; "Add a follow-up task" below.
  return (
    <div className="flex flex-col gap-1">
      {isError && <p role="alert" className="text-[13px] text-[var(--haip-accent-ink)]">Couldn’t load the tasks.</p>}
      {!isError && !isLoading && tasks.length === 0 && <p className="mb-1 text-[13px] text-[var(--haip-fg-subtle)]">Nothing to do yet.</p>}
      {tasks.map(t => (
        <button key={t.id} type="button" role="checkbox" aria-checked={t.is_done} onClick={() => toggleTask.mutate(t.id)}
          className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
          <span aria-hidden className={cn("flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px]",
            t.is_done ? "border-primary bg-primary text-primary-foreground" : "border-[var(--haip-border-strong)]")}>
            {t.is_done && <Check size={12} />}
          </span>
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-[13.5px]", t.is_done ? "text-[var(--haip-fg-subtle)] line-through" : "text-[var(--haip-fg)]")}>{t.title}</span>
            {t.due_date && <span className="block text-[12px] text-[var(--haip-fg-subtle)]">Due {new Date(t.due_date).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}{t.priority === "high" ? " · urgent" : ""}</span>}
          </span>
        </button>
      ))}
      <form onSubmit={e => { e.preventDefault(); if (newTitle.trim()) addTask.mutate(newTitle.trim()); }}
        className="mt-1 flex h-[42px] items-center gap-2 rounded-[10px] border border-[var(--haip-border)] px-2.5 text-[var(--haip-fg-subtle)] focus-within:outline-2 focus-within:outline-primary">
        <Plus size={15} aria-hidden />
        <input type="text" value={newTitle} onChange={e => setNewTitle(e.target.value)} aria-label="Add a follow-up task" placeholder="Add a follow-up task"
          disabled={addTask.isPending}
          className="min-w-0 flex-1 border-0 bg-transparent text-[16px] text-[var(--haip-fg)] outline-none placeholder:text-[var(--haip-fg-subtle)] md:text-[13.5px]" />
      </form>
    </div>
  );
}
