// Where a call came from, in the words staff use: the office line (IVR), someone's own phone (the HAIP Calls app records
// personal-number calls), a call logged by hand, or an uploaded recording. Backend: Call.ivr_provider.
export type CallSourceKind = "office" | "personal" | "manual" | "upload";

export function callSource(provider?: string | null, agentName?: string | null): { kind: CallSourceKind; label: string } {
  const p = (provider ?? "").toLowerCase();
  const first = agentName?.trim().split(/\s+/)[0];
  if (p === "mobile_app") return { kind: "personal", label: first ? `${first}'s phone` : "Personal phone" };
  if (p === "manual") return { kind: "manual", label: first ? `Logged by ${first}` : "Logged by hand" };
  if (p === "upload") return { kind: "upload", label: "Uploaded recording" };
  return { kind: "office", label: "Office line" };
}
