import type { ReactNode } from "react";
import { SAMPLE, inr } from "../_shared/content";
import Icon from "./Icon";
import f from "./frames.module.css";

// High-fidelity product frames drawn in HTML/CSS. Every figure comes from SAMPLE or adds up on this page:
// stay ₹1,25,000 incl. GST = taxable ₹1,05,932 + CGST ₹9,534 + SGST ₹9,534; advance ₹62,500 + balance ₹62,500;
// (the meter and the cost/profit bar widths in frames.module.css follow these: 5 of 7 = 71.4%, 2,79,000 / 7,10,000 = 39.3%).
// November P&L revenue ₹7,10,000 - direct ₹1,16,200 - overheads ₹1,62,800 = ₹4,31,000.

const S = SAMPLE;

function Window({ crumb, children, className }: { crumb: string; children: ReactNode; className?: string }) {
  return (
    <div className={`${f.window} ${className ?? ""}`}>
      <div className={f.chrome}>
        <span className={f.dots} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className={f.crumb}>{crumb}</span>
        <span className={f.sample}>{S.label}</span>
      </div>
      <div className={f.body}>{children}</div>
    </div>
  );
}

/* Hero: one booking's thread, first message to invoice. */
const THREAD = [
  { time: S.enquiryAt, what: "Message on WhatsApp", detail: `“Is ${S.property} free ${S.dates}?”`, icon: "message" as const },
  { time: S.replyAt, what: "Reply drafted", detail: "From your published rates; waits for a person", icon: "clipboard" as const },
  { time: "8:47 AM", what: "Quote sent", detail: `${inr(S.total)} with a Razorpay link`, icon: "rupee" as const },
  { time: S.paidAt, what: "Advance paid", detail: `${inr(S.advance)} recorded on the booking`, icon: "check" as const },
  { time: "9:13 AM", what: "Invoice sent", detail: `${S.invoice} on WhatsApp`, icon: "receipt" as const },
];

export function HeroFrame() {
  return (
    <Window crumb={`${S.guest} · ${S.property}, ${S.place}`} className={f.heroWindow}>
      <div className={f.heroHead}>
        <div>
          <p className={f.heroGuest}>{S.guest}</p>
          <p className={f.muted}>
            {S.dates} · {S.nights} nights · {S.party}
          </p>
        </div>
        <span className={`${f.pill} ${f.pillDone}`}>Booking confirmed</span>
      </div>
      <ol className={f.thread}>
        {THREAD.map((step) => (
          <li key={step.what} className={f.step}>
            <span className={f.stepIcon}>
              <Icon name={step.icon} size={16} />
            </span>
            <span className={f.stepTime}>{step.time}</span>
            <span className={f.stepWhat}>{step.what}</span>
            <span className={f.stepDetail}>{step.detail}</span>
          </li>
        ))}
      </ol>
    </Window>
  );
}

/* Growth: inbox with an AI draft waiting for approval, and the lead card. */
const INBOX = [
  { name: S.guest, via: "WhatsApp", at: S.enquiryAt, preview: `Is ${S.property} free from 20…`, draft: true },
  { name: S.otherGuests[0], via: "Instagram", at: "11:12 PM", preview: "Do you allow pets at Tamarind…", draft: false },
  { name: S.otherGuests[1], via: "Missed call", at: "10:58 PM", preview: "Call back before 10 AM", draft: false },
  { name: S.otherGuests[2], via: "Email", at: "9:30 PM", preview: "Group of 12 in January", draft: false },
];

export function InboxFrame() {
  return (
    <Window crumb={`Inbox · ${S.guest}`}>
      <div className={f.inbox}>
        <aside className={f.inboxList} aria-label="Conversations">
          <p className={f.colHead}>
            Waiting for you <span className={f.count}>4</span>
          </p>
          <ul>
            {INBOX.map((c, i) => (
              <li key={c.name} className={i === 0 ? f.convActive : f.conv}>
                <span className={f.convTop}>
                  <span className={f.convName}>{c.name}</span>
                  <span className={f.convAt}>{c.at}</span>
                </span>
                <span className={f.convVia}>{c.via}</span>
                <span className={f.convPreview}>{c.preview}</span>
                {c.draft && <span className={f.convDraft}>Draft ready</span>}
              </li>
            ))}
          </ul>
        </aside>

        <div className={f.inboxThread}>
          <div className={f.threadHead}>
            <span className={f.avatar} aria-hidden="true">
              RM
            </span>
            <span>
              <span className={f.threadName}>{S.guest}</span>
              <span className={f.muted}>WhatsApp · reply window open</span>
            </span>
          </div>
          <div className={f.bubbleIn}>
            Hi, is {S.property} free from {S.dates}? We are 2 adults and 2 kids. What would it cost?
            <span className={f.bubbleTime}>{S.enquiryAt}</span>
          </div>
          <div className={f.draft}>
            <p className={f.draftHead}>
              <span>AI draft · waiting for approval</span>
              <span className={f.muted}>{S.replyAt}</span>
            </p>
            <p className={f.draftText}>
              Hi Rohan, {S.property} is free from {S.dates}. For {S.nights} nights with 2 adults and 2 children the stay is{" "}
              {inr(S.total)} including GST. A 50% advance of {inr(S.advance)} holds the dates; the {inr(S.deposit)} deposit is
              refundable. Shall I send the quote with a payment link?
            </p>
            <p className={f.draftSource}>Prices from: {S.property}, published rates</p>
            <div className={f.draftActions} aria-hidden="true">
              <span className={f.fakeBtnPrimary}>Approve and send</span>
              <span className={f.fakeBtn}>Edit</span>
              <span className={f.fakeBtn}>Reject</span>
            </div>
          </div>
        </div>

        <aside className={f.leadCard} aria-label="Lead card">
          <p className={f.colHead}>Lead</p>
          <p className={f.leadName}>{S.guest}</p>
          <span className={`${f.pill} ${f.pillQuiet}`}>Active</span>
          <dl className={f.facts}>
            <div>
              <dt>Dates</dt>
              <dd>
                {S.dates} · {S.nights} nights
              </dd>
            </div>
            <div>
              <dt>Party</dt>
              <dd>{S.party}</dd>
            </div>
            <div>
              <dt>Stay</dt>
              <dd>
                {S.property}, {S.place}
              </dd>
            </div>
            <div>
              <dt>Came from</dt>
              <dd>WhatsApp</dd>
            </div>
          </dl>
          <p className={f.next}>
            <span className={f.nextLabel}>Next step</span>
            Approve the reply, then send the quote
          </p>
        </aside>
      </div>
    </Window>
  );
}

/* Operations: the booking with its payment schedule, and the readiness checklist. */
const CHECKS = [
  { item: "Pool and chlorine", note: "Photo, 1.8 ppm", done: true, icon: "waves" as const },
  { item: "Bedrooms", note: "Photo, 4 rooms", done: true, icon: "bed" as const },
  { item: "AC and hot water", note: "Photo", done: true, icon: "check" as const },
  { item: "Gas and kitchen", note: "Photo asked from caretaker", done: false, icon: "clock" as const },
  { item: "Welcome kit", note: "Ticked by caretaker", done: true, icon: "key" as const },
  { item: "Guest details form", note: "4 of 4 guests", done: true, icon: "user" as const },
  { item: "Payment", note: "Balance due 13 Nov", done: false, icon: "rupee" as const },
];

export function BookingFrame() {
  const doneCount = CHECKS.filter((c) => c.done).length;
  return (
    <Window crumb={`Bookings · ${S.property} · ${S.dates}`}>
      <div className={f.booking}>
        <div className={f.bookingMain}>
          <div className={f.bookingHead}>
            <div>
              <p className={f.leadName}>
                {S.property}, {S.place}
              </p>
              <p className={f.muted}>
                {S.guest} · {S.dates} · {S.nights} nights · {S.party}
              </p>
            </div>
            <span className={`${f.pill} ${f.pillDone}`}>Confirmed</span>
          </div>
          <dl className={f.money}>
            <div>
              <dt>Total</dt>
              <dd>{inr(S.total)}</dd>
            </div>
            <div>
              <dt>Paid</dt>
              <dd>{inr(S.advance)}</dd>
            </div>
            <div>
              <dt>Owed</dt>
              <dd>{inr(S.balance)}</dd>
            </div>
          </dl>
          <p className={f.colHead}>Payment schedule</p>
          <table className={f.table}>
            <thead>
              <tr>
                <th scope="col">Part</th>
                <th scope="col" className={f.num}>
                  Amount
                </th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Advance, 50%</td>
                <td className={f.num}>{inr(S.advance)}</td>
                <td>
                  <span className={`${f.pill} ${f.pillDone}`}>Paid {S.paidAt}</span>
                  <span className={f.cellNote}>Razorpay</span>
                </td>
              </tr>
              <tr>
                <td>Balance</td>
                <td className={f.num}>{inr(S.balance)}</td>
                <td>
                  <span className={`${f.pill} ${f.pillWait}`}>Due 13 Nov</span>
                  <span className={f.cellNote}>Reminder that morning</span>
                </td>
              </tr>
              <tr>
                <td>Security deposit</td>
                <td className={f.num}>{inr(S.deposit)}</td>
                <td>
                  <span className={`${f.pill} ${f.pillQuiet}`}>At check-in</span>
                  <span className={f.cellNote}>Held apart, not revenue</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <aside className={f.checklist} aria-label="Ready to welcome checklist">
          <p className={f.colHead}>
            Ready to welcome
            <span className={f.count}>
              {doneCount} of {CHECKS.length}
            </span>
          </p>
          <div className={f.meter} aria-hidden="true">
            <span />
          </div>
          <ul>
            {CHECKS.map((c) => (
              <li key={c.item} className={f.checkRow}>
                <span className={c.done ? f.checkDone : f.checkWait}>
                  <Icon name={c.done ? "check" : "clock"} size={14} />
                </span>
                <span className={f.checkItem}>{c.item}</span>
                <span className={f.checkNote}>{c.note}</span>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </Window>
  );
}

/* Finance: the month's profit and loss, and the tax invoice for the advance. */
const PNL = [
  {
    group: "Revenue, excluding GST",
    rows: [
      ["Stays", 640000],
      ["Food", 48000],
      ["Experiences", 22000],
    ],
    total: 710000,
  },
  {
    group: "Direct costs",
    rows: [
      ["Channel fees, estimated", -38400],
      ["Payment gateway fees", -6200],
      ["Bills on bookings", -71600],
    ],
    total: -116200,
  },
  {
    group: "Overheads",
    rows: [
      ["Salaries", -120000],
      ["Utilities", -18500],
      ["Meta ads", -24300],
    ],
    total: -162800,
  },
] as const;

const money = (n: number) => (n < 0 ? `−${inr(-n)}` : inr(n));

export function FinanceFrame() {
  const revenue = 710000;
  const profit = 431000;
  return (
    <Window crumb="Accounts · Profit and loss · November 2026">
      <div className={f.finance}>
        <div className={f.pnl}>
          <div className={f.bookingHead}>
            <div>
              <p className={f.leadName}>November 2026</p>
              <p className={f.muted}>All properties · 9 bookings · by check-in date</p>
            </div>
            <span className={`${f.pill} ${f.pillQuiet}`}>Basis: check-in</span>
          </div>
          <div className={f.split} aria-hidden="true">
            <span className={f.splitCost} />
            <span className={f.splitProfit} />
          </div>
          <p className={f.splitKey}>
            <span>
              <i className={f.keyCost} aria-hidden="true" /> Costs {inr(revenue - profit)}
            </span>
            <span>
              <i className={f.keyProfit} aria-hidden="true" /> Profit {inr(profit)}
            </span>
          </p>
          <table className={f.table}>
            <tbody>
              {PNL.map((g) => (
                <PnlGroup key={g.group} group={g.group} rows={g.rows} total={g.total} />
              ))}
              <tr className={f.netRow}>
                <th scope="row">Net profit</th>
                <td className={f.num}>{inr(profit)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <aside className={f.invoice} aria-label="Tax invoice">
          <p className={f.colHead}>Tax invoice</p>
          <p className={f.invoiceNo}>{S.invoice}</p>
          <p className={f.muted}>
            Billed to {S.guest} · sent on WhatsApp 9:13 AM
          </p>
          <dl className={f.invoiceLines}>
            <div>
              <dt>
                {S.property}, {S.nights} nights
              </dt>
              <dd>{inr(105932)}</dd>
            </div>
            <div>
              <dt>CGST 9%</dt>
              <dd>{inr(9534)}</dd>
            </div>
            <div>
              <dt>SGST 9%</dt>
              <dd>{inr(9534)}</dd>
            </div>
            <div className={f.invoiceTotal}>
              <dt>Invoice total</dt>
              <dd>{inr(S.total)}</dd>
            </div>
            <div>
              <dt>Received, Razorpay</dt>
              <dd>{inr(S.advance)}</dd>
            </div>
            <div>
              <dt>Balance</dt>
              <dd>{inr(S.balance)}</dd>
            </div>
          </dl>
        </aside>
      </div>
    </Window>
  );
}

function PnlGroup({ group, rows, total }: { group: string; rows: readonly (readonly [string, number])[]; total: number }) {
  return (
    <>
      <tr className={f.groupRow}>
        <th scope="rowgroup" colSpan={2}>
          {group}
        </th>
      </tr>
      {rows.map(([label, amount]) => (
        <tr key={label}>
          <td>{label}</td>
          <td className={f.num}>{money(amount)}</td>
        </tr>
      ))}
      <tr className={f.subtotal}>
        <td>Total</td>
        <td className={f.num}>{money(total)}</td>
      </tr>
    </>
  );
}
