# HAIP homepage concepts: shared brief (16 Dec 2026)

Exploration only. Five standalone homepage mockups for genhaip.com that the owner compares side by side,
then picks or combines. Nothing here touches the live site (`frontend/src/app/(site)`), and this folder
is not served by Next.js.

## The product in one line
HAIP is one system a hospitality business runs on: it wins the guest (Growth), runs the stay
(Operations) and keeps the books (Finance), with AI doing the reading, writing and checking and a
person deciding what matters. Owner's words: "an intelligent operating ecosystem for hospitality
businesses". The h1 must still name the category and buyer plainly (e.g. "Software that runs your
villas, from first message to final invoice"), not a slogan.

Who buys: owners and managers of Indian villas, pool villas, resorts, boutique hotels, homestays,
farmhouses, serviced apartments / vacation rentals, caravan and travel operators. Users: owner,
manager, reservations / sales, front desk, caretakers and housekeeping, accountant.

Main action everywhere: **Book a demo** (href `#demo`). Second action at most: **See how it works**
(anchor on the page). Never `tel:`, `wa.me`, `mailto:` links. Nav: Product, Solutions, Pricing,
About, Sign in, Book a demo (all `href="#"`-style placeholders except anchors).

## Honest capability sheet (use only these; wording may change, facts may not)

### Growth
- **Inbox in one place:** WhatsApp Business (official number), Instagram DMs and comments, Facebook lead
  forms, your own email mailbox, and calls, all on one guest record.
- **AI replies on WhatsApp and Instagram:** written from your knowledge base and published packages;
  your choice per channel: off, drafts a person approves, or sends on its own. Hands the chat to a
  person when the guest asks, complains, wants a discount or a custom plan. Never states a price unless
  you allow it.
- **WhatsApp and Instagram automation:** keyword replies, comment-to-DM, short forms inside the DM,
  welcome and away messages by your team's hours, follow-ups, campaigns with templates (Meta approval),
  click and booking results per campaign.
- **Hospitality CRM (Leads):** one card per enquiry, stages you define, valid-lead rules you set, owner
  and follow-up on each lead, a "My day" list of who is waiting on whom. Why leads were won or lost.
- **Calls:** office number through an Indian IVR (Vobiz or Mcube) or the HAIP Calls app for Android on
  staff phones. Each call recorded, transcribed (Indian languages and code-mixed speech), and read once by
  AI: summary, outcome, next step, trip details the guest said, a QA score against your own checklist.
- **Quotes and payment links:** rate calculator from your published packages / rates, GST slab, approval
  if a discount goes too deep, Razorpay payment link sent on WhatsApp.
- **Website:** built from your HAIP data (stays, packages, photos, FAQs, reviews), booking with live
  prices and Razorpay, promo codes, Hindi version, pages set up for Google (structured data, speed checks).
- **Brand and getting found:** Marketing Studio (brand kit, weekly content plan, captions and reels drafted,
  every post approved by a person, scheduled to Instagram, Facebook, Google Business Profile). "Get found"
  checklists for Google Business Profile, Instagram profile and OTA listings (a person does each step;
  HAIP fills in the text and checks it).
- **Ads results:** reads Meta ad spend and joins it to leads, bookings and revenue (cost per booking).
  Google Ads: sends bookings back as conversions. Search Console and Google Business Profile numbers.
- **Marketing done with you:** owner offers "digital marketing services". Scope not written down yet:
  phrase as an invitation ("Want our team to run it with you? Ask on the demo."), never as promised results.

### Operations
- **Bookings and calendar:** every stay with add-ons, payment schedule, security deposit, guest change,
  date-clash guard. Month and timeline calendars per unit.
- **Calendar sync:** iCal links with Airbnb, Booking.com, MakeMyTrip, Agoda and others, both ways (import
  and export). HAIP is NOT a channel manager: say so plainly. Hostaway connection: partial / in progress.
  Two-way Google Calendar: not built.
- **Ops today:** one screen per day: who arrives, what is not ready, what needs a person now.
- **Staff and alerts:** roster, duties, WhatsApp alerts to whoever is on duty, escalation to the manager
  then the owner if nobody acknowledges. Quiet hours.
- **Checklists with photos:** caretakers send WhatsApp photos; HAIP checks the pool, rooms, gas, odometer
  and bills from the photo. Check-out inspection compares arrival and departure photos.
- **Guest details form:** guests fill names and IDs before arrival on a private link; Form C helper for
  foreign guests (HAIP never files it, it prepares and reminds).
- **During the stay:** guest problems on WhatsApp become tickets for the right person; mid-stay check-in
  message; meal plans to the cook; extras (early check-in, meals, transfers) paid by link.
- **After the stay:** review request the day after check-out, same Google review link for every answer.
- **Caravans / trips:** GPS map, off-route and over-speed alerts, odometer-based extra distance.

### Finance
- **GST invoices and receipts:** numbered per financial year, PDF sent on WhatsApp after payment.
- **Payments:** Razorpay links and reconciliation, payment schedule and reminders, deposits kept apart
  from revenue.
- **Accounts:** profit and loss per booking and per month (you choose check-in, nights or cash basis),
  bills and vendors (TDS suggestions, your CA confirms), overheads, petty cash with receipts, OTA payout
  statements with real commission, GST summary, double-entry books, Excel export.
- **Bank:** statement upload (CSV, Excel, OFX) and matching to payments and bills. NOT built: live bank
  feeds, Tally or Zoho sync.

### Across all three
- **Owner dashboard and reports:** leads, bookings, money, calls and team on one screen; lead source per
  day, check-in month, why you win and lose.
- **Ask HAIP:** ask a question about your business in plain words, get the answer with its source.
- **AI Executive:** watches the business daily, raises what is slipping, proposes a fix, waits for the
  owner's OK before it acts.
- **Every business type speaks its own words:** villa, room, apartment or caravan; trip or stay.
- **Privacy:** DPDP consent records, masked phone numbers, guest data erasure on request, audit trail.

### Setup
- We set up the workspace with you: properties and units, team, WhatsApp number, calendar links,
  knowledge base, packages. (Do not promise a number of days.)

### Real integrations (names as text, never drawn logos)
WhatsApp Business Platform, Instagram, Facebook lead forms, Meta Ads, Razorpay, Google Business Profile,
Google Search Console, Google Analytics 4, Google Ads, Airbnb / Booking.com / MakeMyTrip / Agoda (by
calendar link), Hostaway (in progress), Vobiz, Mcube, Canva, your email mailbox, Claude and ChatGPT
(connector to ask HAIP from there).

## Hard rules
- No invented testimonials, customer logos, client names, customer counts, percentages, "x% more
  bookings", awards or prices. Real clients exist; never name or hint at them (no caravan brand names,
  no Bangalore pool-villa names).
- Product UI shown inside the page is HTML/CSS mock UI with made-up guests (Rohan Mehta, Ananya Iyer,
  Farah Khan, Kabir Sethi, Meera Pillai, etc.) and made-up properties (Casa Kokum, Coorg; Tamarind Cove,
  Goa; Neelgiri Farmhouse, Wayanad; The Banyan Rooms, Udaipur). Mark it once, small: "Sample data".
- Money as ₹1,25,000 (lakh grouping). Dates 20 Nov, times 2:14 AM IST style.
- **No AI-looking icons or emoji anywhere**: no sparkles, stars, wands, robots, brains, chips. Icons
  are simple inline stroke SVG of real things (message, phone, calendar, key, receipt, rupee, bed...).
- Plain English, sentence case, no capital-letter eyebrows, no "01 / 02 / 03" numbering, no
  "AI-powered", "revolutionise", "seamless", "unlock", "elevate", "supercharge", "game-changer".
- Headings name a thing. Buttons are a verb + object. No "Learn more".
- Never violet/lavender/purple gradients. No gradient text. No accent bar down one side of a card.
- Accessible: real `<a>`, `<button>`, `<label>`; text contrast 4.5:1; 44px tap targets; visible focus;
  `prefers-reduced-motion` turns motion off; nothing scrolls sideways at 360px.

## Build rules (each concept file)
- ONE self-contained HTML file, inline CSS and JS. Only external resource allowed: one Google Fonts
  `<link>` (fonts.googleapis.com). No images from the web, no CDNs, no frameworks.
- `<!DOCTYPE html>`, `<title>`, viewport meta, `<meta name="claude:search" content="...">` after the title
  (2-4 sentences on what the page is).
- Responsive: designed for 1440 and 390, also fine at 768 and 1024. Phone gets its own deliberate
  layout (menu button, stacked sections, mock UI simplified, not just shrunk).
- **Modular**: every section is `<section data-block="<id>" id="<id>">` with these ids, so the owner can
  mix sections across concepts later: `hero`, `proof` (the product working), `pillars` (Growth /
  Operations / Finance), `story` (how one enquiry becomes a stay and a booked rupee), `modules` (all
  capabilities, each one line, grouped by pillar), `connect` (integrations + the honest "not built"
  lines), `setup` (how we start), `cta`. Plus `<header data-block="nav">` and
  `<footer data-block="footer">`. Order and visual treatment are the concept's own. Each block's CSS is
  scoped under `[data-block="<id>"]` plus shared `:root` tokens at the top of the file.
- Top of `<body>`: an HTML comment with the concept's name and its one-paragraph design philosophy.
- Motion: one signature moment per page at most, plus small hover/press feedback. Must stop under
  `prefers-reduced-motion`. Nothing hidden until scroll (content visible at load).
- Light theme only is fine; set an explicit background.
