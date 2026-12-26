import type { ReactNode } from "react";
import { inr, SAMPLE } from "../_shared/content";
import { IconCheck, IconClipboard, IconDot, IconMessage, IconPhone, IconReceipt, IconRupee } from "./icons";
import p from "./product.module.css";
import type { ProductTab } from "./ProductTabs";

// One sample stay, step by step. Figures: total ₹1,25,000 incl. 18% GST (net ₹1,05,932, GST ₹19,068); advance ₹62,500
// (taxable ₹52,966.10 + CGST ₹4,766.95 + SGST ₹4,766.95); balance ₹62,500; deposit ₹10,000 (never revenue).
const S = SAMPLE;

function Story({ title, text, did }: { title: string; text: string; did: string[] }) {
  return (
    <div className={p.story}>
      <h3 className={p.storyTitle}>{title}</h3>
      <p className={p.storyText}>{text}</p>
      <p className={p.didHead}>What HAIP did</p>
      <ul className={p.did}>
        {did.map((x) => (
          <li key={x}>
            <IconCheck className={p.didIcon} />
            <span>{x}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Win({ icon, title, meta, children }: { icon: ReactNode; title: string; meta: string; children: ReactNode }) {
  return (
    <div className={p.mock}>
      <div className={p.win}>
        <div className={p.winBar}>
          <span className={p.winIcon}>{icon}</span>
          <span className={p.winTitle}>{title}</span>
          <span className={p.winMeta}>{meta}</span>
          <span className={p.winSample}>{S.label}</span>
        </div>
        {children}
      </div>
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={`${p.kv} ${strong ? p.kvStrong : ""}`}>
      <span>{k}</span>
      <span className={p.num}>{v}</span>
    </div>
  );
}

const inbox = (
  <div className={p.layout}>
    <Story
      title="A late-night enquiry gets an answer in a minute"
      text={`${S.guest} asks about ${S.property} at ${S.enquiryAt}. HAIP replies from your published rates and calendar, then holds the discount question for a person, because your rules say so.`}
      did={["Matched the guest by phone number", "Checked the calendar for 20 to 23 Nov", "Held the discount ask as a draft for approval"]}
    />
    <Win icon={<IconMessage />} title="Inbox" meta="WhatsApp · your own number">
      <div className={p.inbox}>
        <ul className={p.convList} aria-label="Conversations">
          {[
            { n: S.guest, t: "Yes please. Any discount for 3 nights?", at: "11:44 PM", ch: "WhatsApp", on: true },
            { n: "Ananya Iyer", t: "Rates for 26 Dec, 6 adults?", at: "11:20 PM", ch: "Instagram", on: false },
            { n: "Farah Khan", t: "Missed call, 52 s ring", at: "10:58 PM", ch: "Call", on: false },
          ].map((c) => (
            <li key={c.n} className={c.on ? p.convOn : p.conv}>
              <span className={p.convTop}>
                <span className={p.convName}>{c.n}</span>
                <span className={p.convAt}>{c.at}</span>
              </span>
              <span className={p.convText}>{c.t}</span>
              <span className={p.convCh}>{c.ch}</span>
            </li>
          ))}
        </ul>
        <div className={p.thread}>
          <div className={p.msgIn}>
            Hi, is {S.property} free from 20 to 23 Nov? We are {S.party}.<span className={p.msgAt}>{S.enquiryAt}</span>
          </div>
          <div className={p.msgOut}>
            Hi Rohan, yes, {S.property} is free for 20 to 23 Nov: 3 nights for 2 adults and 2 children. Shall I send a quote
            with a payment link?
            <span className={p.msgAt}>Sent by HAIP · {S.replyAt}</span>
          </div>
          <div className={p.msgIn}>
            Yes please. Any discount for 3 nights?<span className={p.msgAt}>11:44 PM</span>
          </div>
          <div className={p.draft}>
            <div className={p.draftHead}>
              <span className={p.draftTag}>Draft waiting for approval</span>
              <span className={p.draftWhy}>Rule: discount asks wait for a person</span>
            </div>
            <p className={p.draftText}>
              Hi Rohan, the price for 20 to 23 Nov is {inr(S.total)} for 3 nights, GST included. Someone from our team will
              call you in the morning and send the quote.
            </p>
            <div className={p.draftActions} aria-hidden>
              <span className={p.fakeBtnPrimary}>Approve and send</span>
              <span className={p.fakeBtn}>Edit</span>
            </div>
          </div>
        </div>
      </div>
    </Win>
  </div>
);

const lead = (
  <div className={p.layout}>
    <Story
      title="One card per enquiry, with the next step written down"
      text="The enquiry becomes a lead the moment a phone number is known. Stage, owner and trip details fill in from the chat; a person can correct any of them."
      did={["Counted it as a valid lead: phone and check-in date", "Assigned it to reservations", "Set the next step: call, then quote"]}
    />
    <Win icon={<IconDot />} title="Lead" meta="Leads · Active">
      <div className={p.leadCard}>
        <div className={p.leadHead}>
          <span className={p.leadName}>{S.guest}</span>
          <span className={p.pillOk}>Valid lead</span>
          <span className={p.pillWarm}>Warm</span>
        </div>
        <ol className={p.stages} aria-label="Stage">
          {["New", "Active", "Quote sent", "Sold"].map((st, i) => (
            <li key={st} className={i < 2 ? p.stageDone : p.stage} aria-current={i === 1 ? "step" : undefined}>
              {st}
            </li>
          ))}
        </ol>
        <dl className={p.fields}>
          {[
            ["Source", "WhatsApp"],
            ["Property", `${S.property}, ${S.place}`],
            ["Dates", `${S.dates} · ${S.nights} nights`],
            ["Guests", S.party],
            ["Owner", "Priya · reservations"],
            ["Phone", "+91 98••• ••210"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <div className={p.nextStep}>
          <span className={p.nextLabel}>Do this now</span>
          <span>Call Rohan at 8:45 AM, then send the quote with a 50% advance link</span>
        </div>
        <ol className={p.journey} aria-label="Journey">
          {[
            [S.enquiryAt, "Enquiry received"],
            [S.replyAt, "First reply, by HAIP"],
            ["11:44 PM", "Discount ask held for a person"],
            ["8:45 AM", "Call booked with Priya"],
          ].map(([t, x]) => (
            <li key={x}>
              <span className={p.num}>{t}</span>
              <span>{x}</span>
            </li>
          ))}
        </ol>
      </div>
    </Win>
  </div>
);

const call = (
  <div className={p.layout}>
    <Story
      title="Every call recorded, transcribed and read once"
      text="Priya calls from the office line. HAIP transcribes the recording, writes the summary and the next step, scores the call on your rubric and asks a person to confirm the outcome."
      did={["Summary and outcome in under two minutes", "QA score against your own rubric", "Asked Priya: was the AI right?"]}
    />
    <Win icon={<IconPhone />} title="Call" meta="Outbound · office line · 6 min 12 s">
      <div className={p.call}>
        <div className={p.callMain}>
          <p className={p.blockHead}>Summary · 8:47 AM</p>
          <ul className={p.bullets}>
            <li>Confirmed 20 to 23 Nov for 2 adults and 2 children (6 and 9).</li>
            <li>Asked whether the pool is fenced; told it is, with a shallow end.</li>
            <li>Accepted {inr(S.total)} without a discount; will pay the advance today.</li>
          </ul>
          <div className={p.outcome}>
            <span className={p.pillOk}>Ready to pay the advance</span>
            <span className={p.nextInline}>Next: send the quote with a {inr(S.advance)} link</span>
          </div>
          <p className={p.blockHead}>Transcript</p>
          <ul className={p.transcript}>
            <li>
              <span className={p.num}>00:42</span>
              <span>
                <b>Rohan</b> The kids are 6 and 9. Is the pool fenced?
              </span>
            </li>
            <li>
              <span className={p.num}>01:10</span>
              <span>
                <b>Priya</b> Yes, it is fenced, and there is a shallow end.
              </span>
            </li>
            <li>
              <span className={p.num}>04:55</span>
              <span>
                <b>Rohan</b> Send me the link, I will pay the advance today.
              </span>
            </li>
          </ul>
        </div>
        <div className={p.callSide}>
          <p className={p.blockHead}>QA score</p>
          <p className={p.score}>
            86<span>/100</span>
          </p>
          <ul className={p.rubric}>
            {[
              ["Greeting and name", 1, 1],
              ["Dates and party", 3, 3],
              ["Price and terms", 2, 3],
              ["Next step agreed", 3, 3],
            ].map(([k, a, b]) => (
              <li key={k as string}>
                <span>{k}</span>
                <span className={p.num}>
                  {a}/{b}
                </span>
              </li>
            ))}
          </ul>
          <div className={p.aiCheck}>
            <span>Was the AI right?</span>
            <span className={p.aiCheckBtns} aria-hidden>
              <span className={p.fakeBtn}>Yes</span>
              <span className={p.fakeBtn}>No</span>
            </span>
          </div>
        </div>
      </div>
    </Win>
  </div>
);

const quote = (
  <div className={p.layout}>
    <Story
      title="A quote from your published rates, with a Razorpay link"
      text="The rate calculator prices the stay from your published rates with GST. HAIP sends it on WhatsApp with a payment link for the advance, and records the payment when Razorpay confirms it."
      did={["Priced from published rates, GST 18% included", "Advance and balance schedule from your terms", "Payment recorded from Razorpay's signed webhook"]}
    />
    <Win icon={<IconRupee />} title="Quote" meta={`${S.guest} · ${S.property}`}>
      <div className={p.doc}>
        <Row k={`${S.property}, ${S.nights} nights, ${S.dates}`} v={inr(S.total)} />
        <Row k="of which GST 18%" v="₹19,068" />
        <Row k="Total" v={inr(S.total)} strong />
        <div className={p.sched}>
          <div className={p.schedRow}>
            <span>Advance 50%</span>
            <span className={p.num}>{inr(S.advance)}</span>
            <span className={p.pillOk}>Paid {S.paidAt}</span>
          </div>
          <div className={p.schedRow}>
            <span>Balance, due 13 Nov</span>
            <span className={p.num}>{inr(S.balance)}</span>
            <span className={p.pillMuted}>Reminder set</span>
          </div>
          <div className={p.schedRow}>
            <span>Refundable deposit, at check-in</span>
            <span className={p.num}>{inr(S.deposit)}</span>
            <span className={p.pillMuted}>Not revenue</span>
          </div>
        </div>
        <div className={p.payLink}>
          <span className={p.payTitle}>Razorpay payment link · {inr(S.advance)}</span>
          <ol className={p.payTrack}>
            <li className={p.payDone}>
              <span className={p.num}>8:55 AM</span> Sent on WhatsApp
            </li>
            <li className={p.payDone}>
              <span className={p.num}>{S.paidAt}</span> Paid
            </li>
            <li className={p.payDone}>
              <span className={p.num}>9:13 AM</span> Invoice sent
            </li>
          </ol>
        </div>
      </div>
    </Win>
  </div>
);

const invoice = (
  <div className={p.layout}>
    <Story
      title="A GST invoice the minute the advance is paid"
      text="The first payment raises a tax invoice, numbered per financial year; later payments get receipts against it. The PDF goes to the guest on WhatsApp."
      did={["Numbered in sequence for FY 2026-27", "CGST and SGST because supply is in-state", "PDF sent on WhatsApp at 9:13 AM"]}
    />
    <Win icon={<IconReceipt />} title="Tax invoice" meta={S.invoice}>
      <div className={p.doc}>
        <div className={p.invHead}>
          <div>
            <p className={p.invLabel}>Invoice number</p>
            <p className={p.invNo}>{S.invoice}</p>
          </div>
          <div>
            <p className={p.invLabel}>Date</p>
            <p className={p.num}>5 Nov 2026</p>
          </div>
          <div>
            <p className={p.invLabel}>Place of supply</p>
            <p>Karnataka</p>
          </div>
        </div>
        <p className={p.invBill}>
          Billed to {S.guest} · Advance for {S.property}, {S.dates}
        </p>
        <Row k="Taxable value" v="₹52,966.10" />
        <Row k="CGST 9%" v="₹4,766.95" />
        <Row k="SGST 9%" v="₹4,766.95" />
        <Row k="Invoice total" v="₹62,500.00" strong />
        <p className={p.docNote}>Balance of {inr(S.balance)} will be receipted against this invoice.</p>
      </div>
    </Win>
  </div>
);

const ops = (
  <div className={p.layout}>
    <Story
      title="The villa is checked from the caretaker's photos"
      text="The day before arrival, the caretaker sends WhatsApp photos. HAIP ticks the checklist from them, reads the pool test kit, and alerts whoever is on duty about what is still open."
      did={["Read chlorine 2.1 ppm and pH 7.4 from a photo", "Kept the gas check open: no photo yet", "Alert to the caretaker, then the manager after an hour"]}
    />
    <Win icon={<IconClipboard />} title="Ready to welcome" meta={`${S.property} · arrival 20 Nov`}>
      <div className={p.checks}>
        <div className={p.checkHead}>
          <span className={p.num}>8 of 9 ready</span>
          <svg viewBox="0 0 180 8" className={p.progress} aria-hidden focusable={false}>
            <rect x="0" y="0" width="180" height="8" rx="4" className={p.progressBg} />
            <rect x="0" y="0" width="160" height="8" rx="4" className={p.progressFg} />
          </svg>
        </div>
        <ul className={p.checkList}>
          {[
            ["Pool cleaned", "Photo, 4:10 PM", true],
            ["Chlorine and pH", "2.1 ppm · pH 7.4", true],
            ["Bedrooms (3)", "Photo, 4:22 PM", true],
            ["AC and hot water", "Photo, 4:30 PM", true],
            ["Gas and kitchen", "No photo yet · critical", false],
            ["Wi-Fi", "Checked, 4:31 PM", true],
            ["Welcome kit", "Photo, 4:33 PM", true],
            ["Guest details form", "4 guests, IDs received", true],
            ["Payment", "Paid in full, 13 Nov", true],
          ].map(([k, v, ok]) => (
            <li key={k as string} className={ok ? p.checkOk : p.checkOpen}>
              <span className={p.checkMark} aria-hidden>
                {ok ? <IconCheck /> : <IconDot />}
              </span>
              <span className={p.checkName}>{k}</span>
              <span className={p.checkNote}>{v}</span>
              <span className={p.srOnly}>{ok ? "ready" : "open"}</span>
            </li>
          ))}
        </ul>
        <p className={p.docNote}>Alert sent to Suresh, caretaker on duty, at 4:35 PM. Goes to the manager at 5:35 PM if still open.</p>
      </div>
    </Win>
  </div>
);

// Waterfall rows for the booking P&L (₹).
const WF = [
  { k: "Net revenue (excl. GST)", v: 105932, from: 0, cls: "wfIn" },
  { k: "Razorpay fee, estimate", v: -2500, from: 103432, cls: "wfOut" },
  { k: "Bills on this stay", v: -12500, from: 90932, cls: "wfOut" },
  { k: "Share of overheads", v: -9400, from: 81532, cls: "wfOut" },
  { k: "Profit on this booking", v: 81532, from: 0, cls: "wfNet" },
];

const pnl = (
  <div className={p.layout}>
    <Story
      title="Profit on this one booking, after it checks out"
      text="Accounts read the booking's revenue, the bills filed against its stay and its share of the month's overheads. The deposit is held and returned, and never counted as revenue."
      did={["GST taken out at the booking's own rate", "Groceries, housekeeping and pool bills tied to the stay", "Deposit returned 24 Nov, kept out of revenue"]}
    />
    <Win icon={<IconRupee />} title="Booking profit and loss" meta={`${S.guest} · ${S.dates}`}>
      <div className={p.doc}>
        <svg
          viewBox="0 0 420 150"
          className={p.wf}
          role="img"
          aria-label="Waterfall: net revenue ₹1,05,932, less Razorpay fee ₹2,500, bills ₹12,500 and overheads ₹9,400, profit ₹81,532."
        >
          {WF.map((r, i) => {
            const scale = 230 / 105932;
            const x = 180 + r.from * scale;
            const w = Math.abs(r.v) * scale;
            const y = 6 + i * 28;
            return (
              <g key={r.k}>
                <text x={0} y={y + 13} className={p.wfLabel}>
                  {r.k}
                </text>
                <rect x={x} y={y + 2} width={Math.max(w, 2)} height={16} rx={2} className={p[r.cls]} />
              </g>
            );
          })}
        </svg>
        <Row k="Revenue incl. GST" v={inr(S.total)} />
        <Row k="GST 18%" v="−₹19,068" />
        <Row k="Razorpay fee (estimate) · bills · overheads" v="−₹24,400" />
        <Row k="Profit" v="₹81,532" strong />
        <p className={p.docNote}>Deposit {inr(S.deposit)} held 20 Nov, returned 24 Nov: not revenue.</p>
      </div>
    </Win>
  </div>
);

export const PRODUCT_TABS: ProductTab[] = [
  { id: "inbox", label: "Enquiry", time: S.enquiryAt, panel: inbox },
  { id: "lead", label: "Lead", time: "11:44 PM", panel: lead },
  { id: "call", label: "Call", time: "8:47 AM", panel: call },
  { id: "quote", label: "Quote and payment", time: "8:55 AM", panel: quote },
  { id: "invoice", label: "Invoice", time: "9:13 AM", panel: invoice },
  { id: "ops", label: "Ops checklist", time: "Nov 19", panel: ops },
  { id: "pnl", label: "Profit and loss", time: "Nov 24", panel: pnl },
];
