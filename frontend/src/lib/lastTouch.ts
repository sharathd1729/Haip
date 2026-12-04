// My day's "who already reached this person" line, from work_queue_service.last_touch (the one contact rule).
export interface LastTouch { at: string | null; kind: "contact" | "attempt"; channel: string }

// newLead: the queue only lists a new lead when nobody has contacted them since the number arrived.
export function lastTouchText(t: LastTouch | null | undefined, ago: (iso: string) => string, newLead = false): string {
  if (!t) return newLead ? "Not contacted yet" : "Not contacted in 30 days";
  const when = t.at ? ago(t.at) : "";
  if (t.kind === "attempt") return `Tried ${when}, no answer`;
  return t.channel === "quote" ? `Quote sent ${when}` : `Last contact ${when}`;
}
