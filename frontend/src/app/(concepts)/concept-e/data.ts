// Sample workspace for concept E: four made-up properties, Nov 1-15, 2026. Every total below is the sum of its parts.
// The one sample stay (Rohan Mehta, Casa Kokum) comes from ../_shared/content SAMPLE.

export const PERIOD = "Nov 1-15";
export const PREV = "Oct 16-31";

export type Kpi = { key: string; label: string; value: string; prev: string; note?: string; phone: boolean };

export const KPIS: Kpi[] = [
  { key: "enq", label: "Enquiries", value: "214", prev: "196", phone: true },
  { key: "valid", label: "Valid leads", value: "138", prev: "121", phone: false },
  { key: "book", label: "Bookings made", value: "23", prev: "19", phone: true },
  { key: "value", label: "Booked value", value: "₹18,40,000", prev: "₹15,10,000", phone: true },
  { key: "cash", label: "Cash received", value: "₹11,62,500", prev: "₹9,80,000", phone: false },
  { key: "due", label: "Money due", value: "₹4,85,000", prev: "", note: "on 9 upcoming stays", phone: true },
];

// Bookings made per week (weeks ending Sunday). The last two weeks are Nov 2-15: 10 + 12, plus 1 on Nov 1 = 23.
export const WEEKS = [
  { label: "Sep 27", n: 7 },
  { label: "Oct 4", n: 9 },
  { label: "Oct 11", n: 8 },
  { label: "Oct 18", n: 11 },
  { label: "Oct 25", n: 10 },
  { label: "Nov 1", n: 9 },
  { label: "Nov 8", n: 10, now: true },
  { label: "Nov 15", n: 12, now: true },
];

// Enquiries by first source, Nov 1-15: totals sum to 214, valid to 138.
export const SOURCES = [
  { label: "WhatsApp", total: 82, valid: 58 },
  { label: "Instagram", total: 54, valid: 29 },
  { label: "Calls", total: 41, valid: 31 },
  { label: "Website", total: 17, valid: 11 },
  { label: "Facebook lead forms", total: 12, valid: 6 },
  { label: "Referral and other", total: 8, valid: 3 },
];

export const WAITING = [
  { kind: "Asked for a discount", who: "Ananya Iyer", where: "Casa Kokum", wait: "12 min", tone: "red" as const },
  { kind: "Missed call", who: "Farah Khan", where: "Casa Kokum", wait: "25 min", tone: "red" as const },
  { kind: "New lead, not contacted", who: "Meera Pillai", where: "Neelgiri Farmhouse", wait: "8 min", tone: "amber" as const },
  { kind: "Quote sent, no reply", who: "Kabir Sethi", where: "The Banyan Rooms", wait: "1 day", tone: "amber" as const },
  { kind: "Balance ₹40,000 due tomorrow", who: "Ishaan Bose", where: "Tamarind Cove", wait: "today", tone: "neutral" as const },
];

// Per property, Nov 1-15. Sums: 214 enquiries, 138 valid, 23 bookings, ₹18,40,000 booked, ₹11,62,500 cash, ₹4,85,000 due.
export const PROPERTIES = [
  { name: "Casa Kokum", place: "Coorg", unit: "Villa", enq: 71, valid: 49, book: 8, value: 710000, cash: 462500, due: 152500 },
  { name: "Tamarind Cove", place: "Goa", unit: "Apartments", enq: 58, valid: 36, book: 6, value: 420000, cash: 280000, due: 120000 },
  { name: "Neelgiri Farmhouse", place: "Wayanad", unit: "Farmhouse", enq: 39, valid: 24, book: 4, value: 230000, cash: 150000, due: 62500 },
  { name: "The Banyan Rooms", place: "Udaipur", unit: "Rooms", enq: 46, valid: 29, book: 5, value: 480000, cash: 270000, due: 150000 },
];

// Call outcomes, Nov 1-15: 96 calls.
export const CALLS = [
  { label: "Quote sent or booked", n: 18, cls: "c1" },
  { label: "Follow-up set", n: 27, cls: "c2" },
  { label: "Other questions", n: 13, cls: "c4" },
  { label: "Not interested", n: 9, cls: "c5" },
  { label: "Missed, called back", n: 22, cls: "c3" },
  { label: "Missed, not returned", n: 7, cls: "c6" },
];

// Valid open enquiries per check-in weekend (as of Nov 15) against a target of 5; units booked of 4.
export const COVERAGE = [
  { label: "Nov 20", n: 9, booked: 3 },
  { label: "Nov 27", n: 6, booked: 2 },
  { label: "Dec 4", n: 4, booked: 1 },
  { label: "Dec 11", n: 3, booked: 1 },
  { label: "Dec 18", n: 7, booked: 2 },
  { label: "Dec 25", n: 14, booked: 4 },
];

// Arrivals in the next three days and their readiness checks.
export const ARRIVALS = [
  { day: "Nov 16", where: "Tamarind Cove", who: "Ishaan Bose", done: 11, total: 11, note: "Ready · balance ₹40,000 due", tone: "ok" as const },
  { day: "Nov 17", where: "Neelgiri Farmhouse", who: "Nisha Rao", done: 9, total: 10, note: "Guest details form not filled", tone: "amber" as const },
  { day: "Nov 18", where: "Casa Kokum", who: "Farah Khan", done: 8, total: 10, note: "Gas check open · pool photo missing", tone: "red" as const },
];

// Net revenue by stream (excluding GST) by check-in month, all four properties.
export const STREAMS = ["Room stays", "Food", "Experiences", "Transfers"] as const;
export const PNL = [
  { month: "Sep", streams: [1340000, 190000, 80000, 50000], net: 1660000, direct: 390000, over: 340000, profit: 930000 },
  { month: "Oct", streams: [1460000, 230000, 110000, 70000], net: 1870000, direct: 440000, over: 340000, profit: 1090000 },
  { month: "Nov 1-15", streams: [820000, 120000, 50000, 30000], net: 1020000, direct: 230000, over: 170000, profit: 620000 },
];
