// Default capabilities of each built-in role (backend authz_service._DEFAULT_GRANTS), for component tests that mock a role.
// Regenerate from the backend if a default changes.
export const DEFAULT_CAPS: Record<string, string[]> = {
  owner: [
    "ads.read", "ai.manage", "ai.read", "analytics.read", "automations.manage", "bookings.read", "bookings.write",
    "business_data.draft", "business_data.publish", "calls.read", "calls.recording.read", "calls.scope.all",
    "calls.transcript.read", "calls.write", "compliance.export", "conversations.email_web", "conversations.instagram",
    "conversations.personal", "conversations.read", "conversations.scope.all", "conversations.send",
    "conversations.whatsapp", "guests.identity", "guests.pii.reveal", "guests.read", "ig_automations.manage",
    "ig_automations.read", "leads.manage", "leads.merge", "leads.read", "leads.reopen", "leads.scope.all",
    "leads.write", "marketing.approve", "marketing.edit", "marketing.read", "mcp.use", "money.collect",
    "money.manage", "money.read", "ops.manage", "ops.read", "ops.write", "qa.override", "qa.read", "quotes.approve",
    "quotes.write", "reports.business", "reports.export", "reports.read", "reports.scope.all", "revenue.read",
    "settings.manage", "settings.workspace", "sops.manage", "sops.read", "sops.work", "targets.manage",
    "users.invite", "users.manage", "users.read", "wa_campaigns.manage", "wa_campaigns.read", "wa_campaigns.send",
    "website.approve", "website.edit", "website.read"
  ],
  manager: [
    "ads.read", "ai.manage", "ai.read", "analytics.read", "automations.manage", "bookings.read", "bookings.write",
    "business_data.draft", "business_data.publish", "calls.read", "calls.recording.read", "calls.scope.all",
    "calls.transcript.read", "calls.write", "conversations.email_web", "conversations.instagram",
    "conversations.personal", "conversations.read", "conversations.scope.all", "conversations.send",
    "conversations.whatsapp", "guests.identity", "guests.pii.reveal", "guests.read", "ig_automations.manage",
    "ig_automations.read", "leads.manage", "leads.merge", "leads.read", "leads.reopen", "leads.scope.all",
    "leads.write", "marketing.approve", "marketing.edit", "marketing.read", "mcp.use", "money.collect",
    "money.manage", "money.read", "ops.manage", "ops.read", "ops.write", "qa.override", "qa.read", "quotes.approve",
    "quotes.write", "reports.business", "reports.export", "reports.read", "reports.scope.all", "revenue.read",
    "settings.workspace", "sops.manage", "sops.read", "sops.work", "targets.manage", "users.invite", "users.read",
    "wa_campaigns.manage", "wa_campaigns.read", "wa_campaigns.send", "website.approve", "website.edit",
    "website.read"
  ],
  reservations: [
    "analytics.read", "bookings.read", "bookings.write", "business_data.draft", "calls.read", "calls.scope.all",
    "calls.transcript.read", "calls.write", "conversations.email_web", "conversations.instagram",
    "conversations.personal", "conversations.read", "conversations.scope.all", "conversations.send",
    "conversations.whatsapp", "guests.identity", "guests.pii.reveal", "guests.read", "leads.read", "leads.write",
    "money.collect", "money.read", "ops.read", "quotes.write", "reports.read", "sops.read"
  ],
  concierge: [
    "analytics.read", "bookings.read", "calls.read", "calls.scope.all", "calls.transcript.read", "calls.write",
    "conversations.email_web", "conversations.instagram", "conversations.personal", "conversations.read",
    "conversations.scope.all", "conversations.send", "conversations.whatsapp", "guests.pii.reveal", "guests.read",
    "leads.read", "leads.write", "money.read", "ops.read", "ops.write", "qa.read", "quotes.write", "reports.read",
    "sops.read"
  ],
  foh: [
    "analytics.read", "bookings.read", "calls.scope.all", "conversations.email_web", "conversations.instagram",
    "conversations.personal", "conversations.read", "conversations.scope.all", "conversations.send",
    "conversations.whatsapp", "guests.read", "leads.read", "money.read", "ops.read", "ops.write", "sops.read"
  ],
  marketing: [
    "ads.read", "analytics.read", "calls.read", "calls.scope.all", "guests.read", "leads.read", "marketing.edit",
    "marketing.read", "revenue.read", "sops.read", "sops.work", "wa_campaigns.read", "wa_campaigns.send",
    "website.edit", "website.read"
  ],
  compliance: [
    "calls.recording.read", "calls.scope.all", "calls.transcript.read", "compliance.export", "guests.pii.reveal",
    "guests.read", "qa.override", "qa.read", "reports.read", "reports.scope.all", "users.read"
  ],
  read_only: [
    "analytics.read", "bookings.read", "calls.read", "calls.scope.all", "conversations.email_web",
    "conversations.instagram", "conversations.personal", "conversations.read", "conversations.scope.all",
    "conversations.whatsapp", "guests.read", "leads.read", "money.read", "qa.read"
  ],
};

export const capsFor = (role?: string | null) => new Set(DEFAULT_CAPS[role ?? ""] ?? []);

/** Stand-ins for the lib/access hooks: vi.mock("@/lib/access", async o => ({ ...(await o<object>()), ...accessMock(() => role) })). */
export const accessMock = (role: () => string | null | undefined) => ({
  useCapabilities: () => capsFor(role()),
  useCan: () => (cap: string | string[]) => (Array.isArray(cap) ? cap : [cap]).some(k => capsFor(role()).has(k)),
});
