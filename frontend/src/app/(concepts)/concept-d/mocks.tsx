// Product frames for the sample stay (Rohan Mehta at Casa Kokum, 20 to 23 Nov). Plain components, no hooks, so the
// story can render them on the server or the client. Every figure here agrees with SAMPLE in ../_shared/content.
import { SAMPLE, inr } from "../_shared/content";
import { CheckIcon, PoolPhoto } from "./drawings";
import m from "./mocks.module.css";

// Booking maths, worked once (GST 18% inside the ₹1,25,000; split CGST + SGST; bills are made up for the sample).
const TOTAL = SAMPLE.total; // 1,25,000
const GST = 19068;
const TAXABLE = TOTAL - GST; // 1,05,932
const HALF_GST = GST / 2; // 9,534
const FEES = 2500;
const BILLS = [
  { name: "Groceries for the stay", amount: 6400 },
  { name: "Housekeeping", amount: 3200 },
  { name: "Pool chemicals", amount: 1100 },
];
const BILLS_TOTAL = BILLS.reduce((s, b) => s + b.amount, 0); // 10,700
const RESULT = TAXABLE - FEES - BILLS_TOTAL; // 92,732
const minus = (n: number) => "−" + inr(n);

function Chrome({ path, children }: { path: string; children: React.ReactNode }) {
  return (
    <div className={m.frame}>
      <div className={m.bar}>
        <span className={m.dots} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className={m.path}>{path}</span>
        <span className={m.sample}>{SAMPLE.label}</span>
      </div>
      <div className={m.body}>{children}</div>
    </div>
  );
}

function GuestHead() {
  return (
    <div className={m.head}>
      <span className={m.avatar} aria-hidden="true">
        RM
      </span>
      <div>
        <strong>{SAMPLE.guest}</strong>
        <span>WhatsApp · number masked</span>
      </div>
    </div>
  );
}

function GuestMessage() {
  return (
    <p className={m.bubbleIn}>
      Hi! Is {SAMPLE.property} free from {SAMPLE.dates}? We are {SAMPLE.party}.
      <time>{SAMPLE.enquiryAt}</time>
    </p>
  );
}

export function EnquiryMock() {
  return (
    <Chrome path={`Inbox › ${SAMPLE.guest}`}>
      <div className={m.split}>
        <div className={m.thread}>
          <GuestHead />
          <GuestMessage />
        </div>
        <div className={m.card}>
          <p className={m.cardTitle}>
            Lead · {SAMPLE.property}, {SAMPLE.place}
          </p>
          <dl className={m.rows}>
            <div>
              <dt>Stage</dt>
              <dd>
                <span className={m.chip}>New</span>
              </dd>
            </div>
            <div>
              <dt>Dates</dt>
              <dd>{SAMPLE.dates}</dd>
            </div>
            <div>
              <dt>Nights</dt>
              <dd>{SAMPLE.nights}</dd>
            </div>
            <div>
              <dt>Party</dt>
              <dd>{SAMPLE.party}</dd>
            </div>
            <div className={m.phoneHide}>
              <dt>Came from</dt>
              <dd>WhatsApp</dd>
            </div>
          </dl>
        </div>
      </div>
    </Chrome>
  );
}

export function DraftMock() {
  return (
    <Chrome path={`Inbox › ${SAMPLE.guest}`}>
      <div className={m.thread}>
        <GuestHead />
        <GuestMessage />
        <div className={m.draft}>
          <p className={m.draftLabel}>Draft reply · waiting for a person to approve</p>
          <p>
            Hello Rohan, {SAMPLE.property} is free from {SAMPLE.dates} for {SAMPLE.party}. I will send the quote with a
            payment link first thing tomorrow morning.
          </p>
          <p className={m.sources}>
            Written from: <span>calendar, {SAMPLE.dates}</span> <span>house rules</span>
          </p>
          <div className={m.actions} aria-hidden="true">
            <span className={m.btnDark}>Approve and send</span>
            <span className={m.btnLine}>Edit</span>
          </div>
          <time className={m.draftTime}>Drafted {SAMPLE.replyAt}</time>
        </div>
      </div>
    </Chrome>
  );
}

export function QuoteMock() {
  return (
    <Chrome path={`Leads › ${SAMPLE.guest} › Quote`}>
      <div className={m.doc}>
        <div className={m.docHead}>
          <p className={m.cardTitle}>
            Quote · {SAMPLE.property}, {SAMPLE.place}
          </p>
          <span className={m.chip}>Quote sent</span>
        </div>
        <table className={m.table}>
          <tbody>
            <tr>
              <th scope="row">
                Stay, {SAMPLE.nights} nights, {SAMPLE.dates}
              </th>
              <td>{inr(TOTAL)}</td>
            </tr>
            <tr className={m.muted}>
              <th scope="row">GST 18%, included</th>
              <td>{inr(GST)}</td>
            </tr>
            <tr className={m.strong}>
              <th scope="row">Advance now, 50%</th>
              <td>{inr(SAMPLE.advance)}</td>
            </tr>
            <tr>
              <th scope="row">Balance by 13 Nov</th>
              <td>{inr(SAMPLE.balance)}</td>
            </tr>
            <tr className={m.muted}>
              <th scope="row">Refundable deposit, at check-in</th>
              <td>{inr(SAMPLE.deposit)}</td>
            </tr>
          </tbody>
        </table>
        <div className={m.payRow}>
          <span className={m.payLink}>Razorpay · Pay {inr(SAMPLE.advance)}</span>
          <span className={m.small}>Sent on WhatsApp, 8:30 AM</span>
        </div>
      </div>
    </Chrome>
  );
}

export function PaidMock() {
  return (
    <Chrome path={`Bookings › ${SAMPLE.property}`}>
      <div className={m.split}>
        <ol className={m.events}>
          <li>
            <time>{SAMPLE.paidAt}</time>
            <span>
              {inr(SAMPLE.advance)} received through Razorpay
            </span>
          </li>
          <li>
            <time>{SAMPLE.paidAt}</time>
            <span>Booking confirmed, lead marked sold</span>
          </li>
          <li>
            <time>9:13 AM</time>
            <span>Tax invoice sent on WhatsApp as a PDF</span>
          </li>
        </ol>
        <div className={m.invoice}>
          <p className={m.cardTitle}>Tax invoice</p>
          <p className={m.invNo}>{SAMPLE.invoice}</p>
          <p className={m.small}>Billed to {SAMPLE.guest}</p>
          <table className={m.table}>
            <tbody>
              <tr>
                <th scope="row">Taxable value</th>
                <td>{inr(TAXABLE)}</td>
              </tr>
              <tr>
                <th scope="row">CGST 9%</th>
                <td>{inr(HALF_GST)}</td>
              </tr>
              <tr>
                <th scope="row">SGST 9%</th>
                <td>{inr(HALF_GST)}</td>
              </tr>
              <tr className={m.strong}>
                <th scope="row">Total</th>
                <td>{inr(TOTAL)}</td>
              </tr>
              <tr className={m.phoneHideRow}>
                <th scope="row">Received</th>
                <td>{inr(SAMPLE.advance)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </Chrome>
  );
}

const CHECKS: { item: string; note: string; done: boolean }[] = [
  { item: "Pool clean", note: "Caretaker's photo, 10:20 AM", done: true },
  { item: "Pool water", note: "Chlorine 2 ppm, pH 7.4: in range", done: true },
  { item: "Bedrooms made", note: "Photo checked", done: true },
  { item: "Gas and kitchen", note: "Photo checked", done: true },
  { item: "Guest details form", note: "4 of 4 guests", done: true },
  { item: "Balance", note: `${inr(SAMPLE.balance)} paid 13 Nov`, done: true },
  { item: "Deposit", note: `${inr(SAMPLE.deposit)} to collect at check-in`, done: false },
];

export function OpsMock() {
  return (
    <Chrome path={`Ops › ${SAMPLE.property} › Ready to welcome`}>
      <div className={m.split}>
        <div>
          <p className={m.cardTitle}>Ready to welcome · arrives 20 Nov</p>
          <p className={m.small}>6 of 7 done</p>
          <ul className={m.checks}>
            {CHECKS.map((c) => (
              <li key={c.item} className={c.done ? m.done : m.open}>
                <span className={m.tick} aria-hidden="true">
                  {c.done ? <CheckIcon /> : null}
                </span>
                <span>
                  <strong>{c.item}</strong>
                  <em>{c.note}</em>
                </span>
                <span className={m.srOnly}>{c.done ? "done" : "open"}</span>
              </li>
            ))}
          </ul>
        </div>
        <figure className={m.photo}>
          <PoolPhoto className={m.photoArt} />
          <figcaption>From the caretaker on WhatsApp: &ldquo;pool&rdquo;</figcaption>
        </figure>
      </div>
    </Chrome>
  );
}

export function BooksMock() {
  return (
    <Chrome path={`Accounts › Bookings › ${SAMPLE.guest}`}>
      <div className={m.doc}>
        <div className={m.docHead}>
          <p className={m.cardTitle}>
            {SAMPLE.property} · {SAMPLE.dates}
          </p>
          <span className={m.chip}>Checked out</span>
        </div>
        <table className={m.table}>
          <tbody>
            <tr>
              <th scope="row">Booking charge, GST included</th>
              <td>{inr(TOTAL)}</td>
            </tr>
            <tr className={m.muted}>
              <th scope="row">Output GST 18%</th>
              <td>{minus(GST)}</td>
            </tr>
            <tr className={m.strong}>
              <th scope="row">Revenue</th>
              <td>{inr(TAXABLE)}</td>
            </tr>
            <tr>
              <th scope="row">Razorpay fees</th>
              <td>{minus(FEES)}</td>
            </tr>
            {BILLS.map((b) => (
              <tr key={b.name}>
                <th scope="row">{b.name}</th>
                <td>{minus(b.amount)}</td>
              </tr>
            ))}
            <tr className={m.result}>
              <th scope="row">Result for this booking</th>
              <td>{inr(RESULT)}</td>
            </tr>
          </tbody>
        </table>
        <p className={m.note}>
          Deposit {inr(SAMPLE.deposit)} returned on 23 Nov after the check-out inspection. Not revenue.
        </p>
      </div>
    </Chrome>
  );
}

export const FIGURES = { TOTAL, GST, TAXABLE, RESULT };
