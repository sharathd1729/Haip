// Shared, honest content for the five homepage concepts. Every capability here is built (project CLAUDE.md, 16 Dec 2026);
// what is partial or not built says so. Guests, properties and figures are made up ("Sample data"); real clients are never named.
// Concepts may reword, reorder or drop items, but never add a capability, integration, customer, metric or price.

export const NAV = [
  { label: "Product", href: "#capabilities" },
  { label: "Solutions", href: "#use-cases" },
  { label: "Integrations", href: "#integrations" },
  { label: "Pricing", href: "#" },
] as const;

export const CTA = {
  primary: { label: "Book a demo", href: "#demo" },
  secondary: { label: "See how it works", href: "#product" },
  signIn: { label: "Sign in", href: "/login" },
} as const;

export const POSITIONING = {
  category: "Hospitality software",
  buyer: "villas, resorts, boutique hotels, homestays and trip operators in India",
  oneLine:
    "HAIP is one system for a hospitality business: it wins the guest, runs the stay and keeps the books. AI reads, writes and checks; a person decides what matters.",
};

export type Pillar = { key: "growth" | "operations" | "finance"; name: string; line: string; points: string[] };

export const PILLARS: Pillar[] = [
  {
    key: "growth",
    name: "Growth",
    line: "Every enquiry answered, followed up and turned into a quote.",
    points: [
      "WhatsApp, Instagram, Facebook lead forms, email and calls on one guest record",
      "AI replies from your knowledge base: off, drafts you approve, or sends on its own",
      "Leads with your own stages, owners and follow-ups; a My day list of who is waiting",
      "Quotes from your published rates, sent with a Razorpay payment link",
    ],
  },
  {
    key: "operations",
    name: "Operations",
    line: "Every stay prepared, staffed and checked, with alerts to whoever is on duty.",
    points: [
      "Bookings, add-ons, payment schedules and deposits, with a date-clash guard",
      "Ops today: who arrives, what is not ready, what needs a person now",
      "Caretakers send WhatsApp photos; HAIP checks the pool, rooms and bills from them",
      "Guest problems on WhatsApp become tickets for the right person, escalated if nobody answers",
    ],
  },
  {
    key: "finance",
    name: "Finance",
    line: "Every rupee invoiced, matched and shown per booking and per month.",
    points: [
      "GST invoices and receipts, numbered per financial year, sent on WhatsApp after payment",
      "Profit and loss per booking and per month, on the basis you choose",
      "Bills, vendors, petty cash and OTA payouts; TDS suggestions your CA confirms",
      "Bank statement upload matched to payments and bills; double-entry books",
    ],
  },
];

export type Capability = { name: string; line: string; pillar: Pillar["key"] | "all" };

export const CAPABILITIES: Capability[] = [
  { pillar: "growth", name: "Unified inbox", line: "WhatsApp, Instagram DMs and comments, Facebook lead forms and your own mailbox in one place." },
  { pillar: "growth", name: "AI replies", line: "Answers from your knowledge base and packages; hands over when the guest asks for a person or a discount." },
  { pillar: "growth", name: "Hospitality CRM", line: "One card per enquiry, stages you define, valid-lead rules you set, why leads were won or lost." },
  { pillar: "growth", name: "Call intelligence", line: "Calls on Vobiz or Mcube, or the HAIP Calls app on staff Android phones: recorded, transcribed, summarised, scored." },
  { pillar: "growth", name: "WhatsApp and Instagram automation", line: "Keyword replies, comment-to-DM, forms inside the chat, follow-ups and template campaigns." },
  { pillar: "growth", name: "Quotes and payment links", line: "Rate calculator with GST slabs and discount approval; Razorpay link sent on WhatsApp." },
  { pillar: "growth", name: "Website builder", line: "A site built from your HAIP data, with live prices, Razorpay booking and promo codes." },
  { pillar: "growth", name: "Marketing Studio", line: "Weekly content plan, captions and reels drafted, every post approved by a person before it goes out." },
  { pillar: "growth", name: "Ads results", line: "Meta ad spend joined to leads, bookings and revenue; Google Ads bookings sent back as conversions." },
  { pillar: "operations", name: "Bookings and calendar", line: "Every stay with add-ons, payment schedule and deposit; month and timeline views per unit." },
  { pillar: "operations", name: "Calendar links", line: "iCal import and export with Airbnb, Booking.com, MakeMyTrip, Agoda and others." },
  { pillar: "operations", name: "Ops today", line: "One screen for the day: arrivals, checks still open, tickets waiting for a person." },
  { pillar: "operations", name: "Staff roster and alerts", line: "Duties, shifts and WhatsApp alerts that escalate to the manager, then the owner." },
  { pillar: "operations", name: "Photo checklists", line: "Readiness and check-out checks from caretakers' WhatsApp photos, arrival and departure compared." },
  { pillar: "operations", name: "Guest details form", line: "Names and IDs collected before arrival on a private link; Form C reminders for foreign guests." },
  { pillar: "operations", name: "In-stay care", line: "Mid-stay check-in message, meal plans to the cook, extras paid by link, review request after check-out." },
  { pillar: "finance", name: "GST invoices", line: "Tax invoices and receipts per financial year, PDF on WhatsApp." },
  { pillar: "finance", name: "Profit and loss", line: "Per booking and per month: revenue by stream, channel fees, bills and overheads." },
  { pillar: "finance", name: "Bills and petty cash", line: "Vendors, approvals, TDS suggestions, petty cash floats with receipts." },
  { pillar: "finance", name: "Bank reconciliation", line: "Statement upload (CSV, Excel, OFX) matched to guest payments, bills and payouts." },
  { pillar: "all", name: "Owner dashboard and reports", line: "Leads, bookings, money, calls and team on one screen; lead source by day; why you win and lose." },
  { pillar: "all", name: "Ask HAIP", line: "Ask a question about your business in plain words and get the answer with its source." },
  { pillar: "all", name: "AI Executive", line: "Watches the business each day, raises what is slipping and proposes a fix that waits for your OK." },
  { pillar: "all", name: "Privacy and audit", line: "DPDP consent records, masked numbers, erasure on request and an audit trail of who did what." },
];

export type UseCase = { segment: string; unit: string; story: string; uses: string[]; notYet?: string };

// Per segment only what HAIP does for that business type (ops packs by business type; caravan-only parts stay on caravans).
export const USE_CASES: UseCase[] = [
  {
    segment: "Villas and pool villas",
    unit: "villa",
    story: "A family asks about Casa Kokum for a long weekend at 11:40 PM. The reply goes out, the quote follows, the caretaker gets the pool checklist.",
    uses: ["AI replies at night", "Caretaker photo checks: pool, gas, bedrooms", "Self check-in steps", "Deposit decided at check-out"],
  },
  {
    segment: "Boutique hotels and resorts",
    unit: "room",
    story: "The Banyan Rooms answers wedding-party enquiries on WhatsApp and calls, then sends one quote and one payment link.",
    uses: ["Calls recorded and summarised", "Quotes with GST and approvals", "Guest problems become tickets", "Invoices per financial year"],
    notYet: "A daily room board for hotels is not built yet.",
  },
  {
    segment: "Homestays and farmhouses",
    unit: "stay",
    story: "Neelgiri Farmhouse collects every guest's ID before arrival and gets a reminder for foreign guests' Form C.",
    uses: ["Guest details form before arrival", "Form C reminders", "Meal plans sent to the cook", "Review request after the stay"],
  },
  {
    segment: "Vacation rentals and serviced apartments",
    unit: "apartment",
    story: "Tamarind Cove lists on several sites; calendar links keep dates closed everywhere a booking lands.",
    uses: ["iCal links with OTAs, both ways", "Self check-in steps", "OTA payout statements", "Profit and loss per booking"],
  },
  {
    segment: "Caravan and trip operators",
    unit: "trip",
    story: "A five-day route goes out with a crew brief, a GPS track and extra kilometres billed from the odometer photo.",
    uses: ["Packages and routes priced from published rates", "GPS map and off-route alerts", "Odometer photos bill extra distance", "Trip account report"],
  },
  {
    segment: "Multi-property businesses",
    unit: "property",
    story: "One workspace runs four properties; the owner sees leads, bookings and money for each on one dashboard.",
    uses: ["Owner dashboard across properties", "Staff duties per property", "Profit and loss per property", "AI Executive daily watch"],
  },
];

export type Integration = { name: string; does: string; group: string; status: "live" | "partial" };

export const INTEGRATIONS: Integration[] = [
  { name: "WhatsApp Business Platform", does: "Your own official number: chats, templates, campaigns", group: "Messaging", status: "live" },
  { name: "Instagram", does: "DMs, comments, automations and posting", group: "Messaging", status: "live" },
  { name: "Your email mailbox", does: "Guest email in the inbox, replies threaded", group: "Messaging", status: "live" },
  { name: "Facebook lead forms", does: "Form leads arrive as enquiries", group: "Marketing", status: "live" },
  { name: "Meta Ads", does: "Spend and results joined to bookings", group: "Marketing", status: "live" },
  { name: "Google Business Profile", does: "Posts, reviews and profile numbers", group: "Marketing", status: "live" },
  { name: "Google Search Console", does: "Search numbers for your HAIP website", group: "Marketing", status: "live" },
  { name: "Google Analytics 4 and Google Ads", does: "Bookings from your HAIP website, sent back", group: "Marketing", status: "live" },
  { name: "Canva", does: "Brand templates filled from Studio drafts", group: "Marketing", status: "live" },
  { name: "Vobiz", does: "Office number calls, recorded and read", group: "Calls", status: "live" },
  { name: "Mcube", does: "Office number calls, recorded and read", group: "Calls", status: "live" },
  { name: "HAIP Calls app", does: "Calls from staff Android phones", group: "Calls", status: "live" },
  { name: "Razorpay", does: "Payment links, reconciliation, real fees", group: "Payments", status: "live" },
  { name: "Airbnb, Booking.com, MakeMyTrip, Agoda", does: "Calendar links (iCal), both ways", group: "Calendars", status: "live" },
  { name: "Hostaway", does: "Sync with your PMS", group: "Calendars", status: "partial" },
  { name: "Claude and ChatGPT", does: "Ask HAIP from there with a connector", group: "Tools", status: "live" },
];

export const NOT_BUILT = [
  "HAIP is not a channel manager: OTAs connect by calendar link.",
  "No live bank feeds yet: statements are uploaded.",
  "No Tally or Zoho sync yet: books export to Excel.",
  "Google Calendar sync is not two-way.",
];

// One sample stay whose numbers add up everywhere a concept shows it.
export const SAMPLE = {
  label: "Sample data",
  guest: "Rohan Mehta",
  party: "2 adults, 2 children",
  property: "Casa Kokum",
  place: "Coorg",
  dates: "20 to 23 Nov",
  nights: 3,
  total: 125000, // ₹1,25,000 incl. GST
  advance: 62500, // 50% advance
  balance: 62500,
  deposit: 10000, // refundable, never revenue
  enquiryAt: "11:40 PM",
  replyAt: "11:41 PM",
  paidAt: "9:12 AM",
  invoice: "CK/2026-27/0148",
  otherGuests: ["Ananya Iyer", "Farah Khan", "Kabir Sethi", "Meera Pillai", "Ishaan Bose", "Nisha Rao"],
  otherProperties: [
    { name: "Tamarind Cove", place: "Goa" },
    { name: "Neelgiri Farmhouse", place: "Wayanad" },
    { name: "The Banyan Rooms", place: "Udaipur" },
  ],
};

/** ₹ in Indian grouping: 125000 -> "₹1,25,000". */
export const inr = (n: number) => "₹" + n.toLocaleString("en-IN");

// True statements only (no hosting-region or per-workspace-key claims: those are not settled).
export const TRUST = [
  { name: "Roles and permissions", line: "Owner, manager, reservations, front desk and more; each sees what their role allows." },
  { name: "Two-step sign-in", line: "Authenticator-app codes for anyone who turns them on." },
  { name: "Audit trail", line: "Who changed what, and when, for money, settings and guest data." },
  { name: "DPDP tools", line: "Consent records, masked phone numbers, and guest data erased on request." },
  { name: "A person decides", line: "AI drafts and proposes; prices, discounts and refunds wait for your rules or your OK." },
];
