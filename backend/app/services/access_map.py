"""Access map (spec section 5.2): module -> levels -> capability keys. The ONE place both sides read: the backend
serves it at GET /capabilities/access-map and the Roles editor, the menu and later Today blocks / Reports tabs gate by
these keys through `can()`. Change a module here, not in the frontend.

Levels are cumulative: Work includes View, Manage includes Work. Setting a level grants every key up to it and
revokes the keys above it. A key belongs to exactly one place (a level, a switch or a scope) so a level change never
touches a key the owner set elsewhere. Keys not listed here (none today) are left alone by the editor.

Scope: a role WITHOUT the module's scope key sees only its own records (leads assigned to them, their chats, their
calls). The scope keys are defined now and granted to everyone who sees the module today; the list endpoints start
honouring them in the Leads / Inbox phases.
"""

LEVELS = ("none", "view", "work", "manage")

# key, label, description
SYSTEM_ROLES: list[tuple[str, str, str]] = [
    ("owner", "Owner", "Everything, including team, roles and billing. At least one person always has this role."),
    ("manager", "Manager", "Runs the business day to day: leads, inbox, bookings, team results."),
    ("reservations", "Sales and reservations", "Works leads, replies to guests, makes bookings and collects payments."),
    ("concierge", "Concierge", "Replies to guests and looks after their stay."),
    ("foh", "Front desk", "Check-ins, check-outs and guest chats on site."),
    ("marketing", "Marketing", "Campaigns, content, the website and marketing numbers."),
    ("compliance", "Privacy and compliance", "Privacy requests, call quality and audit."),
    ("read_only", "View only", "Sees the main screens, changes nothing."),
]

# Ready-made templates (custom keys, deletable). Their grants live in authz_service._DEFAULT_GRANTS.
TEMPLATE_ROLES: list[tuple[str, str, str]] = [
    ("social_media", "Social media", "Instagram chats and automations, content, and their own results."),
    ("wa_campaigns", "WhatsApp campaigns", "WhatsApp broadcasts, templates and audiences, and their results."),
    ("operations", "Operations", "Check-ins, check-outs, service requests and the bookings behind them."),
    ("accounts", "Accounts", "Payments, dues, revenue and exports."),
]

# New catalogue keys added by migration 224: key, label, category, is_write, risk.
NEW_CAPABILITIES: list[tuple[str, str, str, bool, str]] = [
    ("leads.manage", "Set up leads: stages, assignment rules, segments", "leads", True, "medium"),
    ("leads.scope.all", "See everyone's leads, not only their own", "leads", False, "medium"),
    ("conversations.scope.all", "See everyone's chats, not only their own", "conversations", False, "medium"),
    ("conversations.whatsapp", "Inbox: WhatsApp Business chats", "conversations", False, "low"),
    ("conversations.instagram", "Inbox: Instagram chats", "conversations", False, "low"),
    ("conversations.email_web", "Inbox: email and website chats", "conversations", False, "low"),
    ("conversations.personal", "Inbox: personal WhatsApp chats", "conversations", False, "medium"),
    ("calls.write", "Place calls and save call wrap-ups", "calls", True, "low"),
    ("calls.scope.all", "See everyone's calls, not only their own", "calls", False, "medium"),
    ("bookings.write", "Make and change bookings", "bookings", True, "medium"),
    ("money.read", "See amounts, payments and dues", "money", False, "medium"),
    ("money.collect", "Record payments and send payment links", "money", True, "high"),
    ("ig_automations.read", "View Instagram automations and their results", "ig_automations", False, "low"),
    ("ig_automations.manage", "Create and change Instagram automations", "ig_automations", True, "medium"),
    ("wa_campaigns.read", "View WhatsApp campaigns, templates and audiences", "wa_campaigns", False, "low"),
    ("wa_campaigns.send", "Make WhatsApp campaigns, templates, audiences and entry links", "wa_campaigns", True, "high"),
    ("wa_campaigns.manage", "Launch campaigns, submit templates, publish the booking form, pick the account",
     "wa_campaigns", True, "medium"),
    ("automations.manage", "Set up automations: hours, rules and workflows", "automations", True, "medium"),
    ("ads.read", "View ads and marketing numbers", "ads", False, "low"),
    ("reports.read", "Open Reports for the modules they can see", "reports", False, "low"),
    ("reports.export", "Export data from reports and lists", "reports", True, "high"),
    ("targets.manage", "Set targets", "reports", True, "medium"),
]

# Phase 0b catalogue keys (migration 228): what require_roles() guarded with no matching key. Same tuple shape.
PHASE_0B_CAPABILITIES: list[tuple[str, str, str, bool, str]] = [
    ("settings.workspace", "Change workspace settings: properties, channels, integrations, phone line", "settings",
     True, "medium"),
    ("users.invite", "Invite people, change their details and reset passwords", "users", True, "high"),
    ("money.manage", "Delete payments and deposits, set up Razorpay and invoices", "money", True, "high"),
    ("ai.read", "See the AI assistant's settings, findings, lessons and the analyst", "ai", False, "low"),
    ("ai.manage", "Change AI settings, run the analyst, approve AI experiments", "ai", True, "medium"),
    ("reports.business", "Owner dashboards: daily summary, lost reasons, impact, payments", "reports", False, "medium"),
    ("reports.scope.all", "Reports on everyone's data, not only their own", "reports", False, "medium"),
]

# Access cleanup catalogue keys (migration 229): the inline role checks left after phase 0b. Same tuple shape.
CLEANUP_CAPABILITIES: list[tuple[str, str, str, bool, str]] = [
    ("leads.reopen", "Move a lead back a stage or reopen a lost lead", "leads", True, "medium"),
    ("quotes.approve", "Approve a lowered price on a quote or booking", "quotes", True, "high"),
    ("guests.identity", "Add a phone number or email to a person", "guests", True, "medium"),
    ("mcp.use", "Use HAIP from connected assistant apps (MCP)", "settings", False, "high"),
]

# Module rows of the Roles editor. levels: level -> keys added at that level. switches: independent keys shown under
# the module. scope: the "everyone, not only their own" key. sensitive: shown with a warning mark.
ACCESS_MODULES: list[dict] = [
    {
        "key": "leads",
        "label": "Leads",
        "levels": {
            "view": ["leads.read", "guests.read"],
            "work": ["leads.write", "quotes.write"],
            "manage": ["leads.merge", "leads.manage"],
        },
        "scope": "leads.scope.all",
        "switches": [
            {"key": "leads.reopen", "label": "Move leads back or reopen lost ones"},
            {"key": "quotes.approve", "label": "Approve lowered prices"},
            {"key": "guests.identity", "label": "Add a phone or email to a person"},
        ],
    },
    {
        "key": "inbox",
        "label": "Inbox",
        "levels": {"view": ["conversations.read"], "work": ["conversations.send"]},
        "scope": "conversations.scope.all",
        "channels": [
            "conversations.whatsapp",
            "conversations.instagram",
            "conversations.email_web",
            "conversations.personal",
        ],
        "switches": [],
    },
    {
        "key": "calls",
        "label": "Calls",
        "levels": {"view": ["calls.read"], "work": ["calls.write"]},
        "scope": "calls.scope.all",
        "switches": [
            {"key": "calls.transcript.read", "label": "Read transcripts"},
            {"key": "qa.read", "label": "See call quality scores"},
            {"key": "qa.override", "label": "Change call quality scores"},
        ],
    },
    {
        "key": "bookings",
        "label": "Bookings and calendar",
        "levels": {"view": ["bookings.read"], "work": ["bookings.write"]},
        "switches": [],
    },
    {
        "key": "operations",
        "label": "Operations",
        "levels": {"view": ["ops.read"], "work": ["ops.write"], "manage": ["ops.manage"]},
        "switches": [],
    },
    {
        "key": "money",
        "label": "Money",
        "sensitive": True,
        "levels": {"view": ["money.read"], "work": ["money.collect"], "manage": ["money.manage"]},
        "switches": [{"key": "revenue.read", "label": "Revenue, rates and targets"}],
    },
    {
        "key": "packages",
        "label": "Packages and prices",
        "levels": {"work": ["business_data.draft"], "manage": ["business_data.publish"]},
        "switches": [],
    },
    {
        "key": "ig_automations",
        "label": "Instagram automations",
        "levels": {"view": ["ig_automations.read"], "manage": ["ig_automations.manage"]},
        "switches": [],
    },
    {
        "key": "wa_campaigns",
        "label": "WhatsApp campaigns and templates",
        "levels": {"view": ["wa_campaigns.read"], "work": ["wa_campaigns.send"], "manage": ["wa_campaigns.manage"]},
        "switches": [],
    },
    {
        "key": "content",
        "label": "Content studio and website",
        "levels": {"view": ["marketing.read", "website.read"], "work": ["marketing.edit", "website.edit"]},
        "switches": [
            {"key": "marketing.approve", "label": "Approve posts"},
            {"key": "website.approve", "label": "Publish the website"},
        ],
    },
    {
        "key": "sops",
        "label": "Get found (checklists)",
        "levels": {"view": ["sops.read"], "work": ["sops.work"], "manage": ["sops.manage"]},
        "switches": [],
    },
    {"key": "ads", "label": "Ads and marketing numbers", "levels": {"view": ["ads.read"]}, "switches": []},
    {"key": "automations", "label": "Automations", "levels": {"manage": ["automations.manage"]}, "switches": []},
    {
        "key": "reports",
        "label": "Reports",
        "levels": {"view": ["reports.read", "analytics.read"], "manage": ["targets.manage"]},
        "scope": "reports.scope.all",
        "switches": [{"key": "reports.business", "label": "Owner dashboards"}],
    },
    {"key": "ai", "label": "AI assistant", "levels": {"view": ["ai.read"], "manage": ["ai.manage"]}, "switches": []},
    {
        "key": "team",
        "label": "Team",
        "levels": {"view": ["users.read"], "work": ["users.invite"], "manage": ["users.manage"]},
        "switches": [],
    },
    {
        "key": "settings",
        "label": "Settings",
        "levels": {"work": ["settings.workspace"], "manage": ["settings.manage"]},
        "switches": [{"key": "mcp.use", "label": "Use HAIP from connected assistant apps"}],
    },
    {"key": "privacy", "label": "Privacy", "levels": {"manage": ["compliance.export"]}, "switches": []},
]

# Cross-module switches the owner should see together (spec: see money, reveal phone numbers, play recordings, export).
SENSITIVE_SWITCHES: list[dict] = [
    {"key": "guests.pii.reveal", "label": "Reveal phone numbers and emails"},
    {"key": "calls.recording.read", "label": "Play call recordings"},
    {"key": "reports.export", "label": "Export data"},
]


def all_mapped_keys() -> list[str]:
    """Every key the editor can set, in display order (no duplicates; tests assert each key appears once)."""
    keys: list[str] = []
    for m in ACCESS_MODULES:
        for level in LEVELS[1:]:
            keys += m["levels"].get(level, [])
        keys += [s["key"] for s in m.get("switches", [])] + m.get("channels", [])
        if m.get("scope"):
            keys.append(m["scope"])
    return keys + [s["key"] for s in SENSITIVE_SWITCHES]


def as_payload() -> dict:
    return {"levels": list(LEVELS), "modules": ACCESS_MODULES, "sensitive": SENSITIVE_SWITCHES}
