// Small, real-looking HAIP screens used inside the journey. Numbers follow SAMPLE and add up:
// ₹1,25,000 incl. GST = ₹1,05,932 + CGST ₹9,534 + SGST ₹9,534; advance ₹62,500 + balance ₹62,500;
// profit ₹1,05,932 - ₹1,250 - ₹8,600 - ₹4,200 - ₹3,150 = ₹88,732. Deposit ₹10,000 is never revenue.
import { SAMPLE, inr } from "../_shared/content";
import { Icon } from "./icons";
import s from "./concept-c.module.css";

function Tick({ tone = "ok" }: { tone?: "ok" | "wait" }) {
  return (
    <span className={tone === "ok" ? s.tickOk : s.tickWait} aria-hidden="true">
      {tone === "ok" ? <Icon name="check" size={14} /> : null}
    </span>
  );
}

function Head({ title, meta, icon }: { title: string; meta: string; icon: Parameters<typeof Icon>[0]["name"] }) {
  return (
    <div className={s.uiHead}>
      <span className={s.uiIcon}>
        <Icon name={icon} size={16} />
      </span>
      <div>
        <p className={s.uiTitle}>{title}</p>
        <p className={s.uiMeta}>{meta}</p>
      </div>
    </div>
  );
}

export function SourceCard() {
  return (
    <div className={s.ui}>
      <Head icon="pin" title={`${SAMPLE.guest} · new lead`} meta="Where this guest came from" />
      <ol className={s.uiTrail}>
        <li>
          <span>First touch</span>
          <strong>Instagram reel: monsoon at {SAMPLE.property}</strong>
        </li>
        <li>
          <span>Then</span>
          <strong>Google Business Profile</strong>
        </li>
        <li>
          <span>Then</span>
          <strong>Your website, WhatsApp button</strong>
        </li>
      </ol>
      <p className={s.uiFoot}>Each link carries a code, so the booking is traced back to the post.</p>
    </div>
  );
}

export function ChatCard() {
  return (
    <div className={s.ui}>
      <Head icon="message" title={SAMPLE.guest} meta="WhatsApp · your official number" />
      <div className={s.chat}>
        <div className={s.bubbleIn}>
          Hi, is {SAMPLE.property} free from {SAMPLE.dates}? We are {SAMPLE.party}.
          <span className={s.bubbleTime}>{SAMPLE.enquiryAt}</span>
        </div>
        <div className={s.bubbleOut}>
          Hello Rohan, yes, {SAMPLE.property} is free for those {SAMPLE.nights} nights. It has a private pool and sleeps six.
          Shall I send you a quote?
          <span className={s.bubbleTime}>{SAMPLE.replyAt} · AI reply</span>
        </div>
      </div>
      <div className={s.uiChips}>
        <span className={s.pillOk}>Valid lead: phone, dates, 4 guests</span>
        <span className={s.pillPlain}>Answered from your knowledge base and calendar</span>
      </div>
    </div>
  );
}

export function QuoteCard() {
  return (
    <div className={s.ui}>
      <Head icon="receipt" title={`Quote · ${SAMPLE.property}`} meta={`${SAMPLE.dates} · ${SAMPLE.nights} nights · ${SAMPLE.party}`} />
      <dl className={s.uiRows}>
        <div>
          <dt>Villa, {SAMPLE.nights} nights</dt>
          <dd>{inr(110000)}</dd>
        </div>
        <div>
          <dt>Breakfast and dinner</dt>
          <dd>{inr(15000)}</dd>
        </div>
        <div className={s.rowTotal}>
          <dt>Total, GST included</dt>
          <dd>{inr(SAMPLE.total)}</dd>
        </div>
        <div>
          <dt>Advance, 50%</dt>
          <dd>{inr(SAMPLE.advance)}</dd>
        </div>
        <div>
          <dt>Balance, due 20 Nov</dt>
          <dd>{inr(SAMPLE.balance)}</dd>
        </div>
      </dl>
      <div className={s.payLine}>
        <span>Razorpay link sent on WhatsApp</span>
        <span className={s.pillOk}>Paid {SAMPLE.paidAt}, 10 Nov</span>
      </div>
    </div>
  );
}

export function FormCard() {
  return (
    <div className={s.ui}>
      <Head icon="clipboard" title="Guest details form" meta="Private link sent on WhatsApp, 17 Nov" />
      <ul className={s.checks}>
        <li>
          <Tick /> {SAMPLE.guest} · ID received
        </li>
        <li>
          <Tick /> Aisha Mehta · ID received
        </li>
        <li>
          <Tick /> 2 children · names and ages
        </li>
        <li>
          <Tick /> Signed · consent recorded
        </li>
      </ul>
      <p className={s.uiFoot}>Form C: not needed, all guests are Indian nationals.</p>
    </div>
  );
}

export function ChecklistCard() {
  return (
    <div className={s.ui}>
      <Head icon="camera" title={`Ready to welcome · ${SAMPLE.property}`} meta="Photos from Suresh, caretaker · 20 Nov, 10:30 AM" />
      <ul className={s.checks}>
        <li>
          <Tick /> Pool and chlorine <span className={s.checkNote}>2 ppm, in range</span>
        </li>
        <li>
          <Tick /> Bedrooms and linen
        </li>
        <li>
          <Tick /> AC and hot water
        </li>
        <li>
          <Tick /> Gas and kitchen
        </li>
        <li>
          <Tick tone="wait" /> Welcome kit <span className={s.checkNote}>waiting for a photo</span>
        </li>
      </ul>
      <div className={s.payLine}>
        <span>Every critical check is green</span>
        <span className={s.pillOk}>Ready</span>
      </div>
    </div>
  );
}

export function StayCard() {
  return (
    <div className={s.ui}>
      <Head icon="message" title="Mid-stay check" meta="Day 2 · 21 Nov, 11:00 AM" />
      <div className={s.chat}>
        <div className={s.bubbleOut}>
          Hi Rohan, how is your stay at {SAMPLE.property} so far?
          <span className={s.bubbleTime}>11:00 AM</span>
        </div>
        <div className={s.bubbleIn}>
          All good, but the hot water in bedroom 2 is slow.
          <span className={s.bubbleTime}>11:06 AM</span>
        </div>
      </div>
      <div className={s.ticket}>
        <div>
          <p className={s.uiTitle}>Hot water, bedroom 2</p>
          <p className={s.uiMeta}>Maintenance · alert to the caretaker on duty</p>
        </div>
        <span className={s.pillOk}>Taken in 6 min</span>
      </div>
      <p className={s.uiFoot}>Dinner for 4 on 21 Nov · confirmed by the cook on WhatsApp.</p>
    </div>
  );
}

export function CheckoutCard() {
  return (
    <div className={s.ui}>
      <Head icon="key" title="Check-out · 23 Nov, 11:00 AM" meta="Inspection compared with the arrival photos" />
      <dl className={s.uiRows}>
        <div>
          <dt>Inspection</dt>
          <dd className={s.okText}>All zones green</dd>
        </div>
        <div>
          <dt>Balance, paid 20 Nov</dt>
          <dd>{inr(SAMPLE.balance)}</dd>
        </div>
        <div>
          <dt>Security deposit held</dt>
          <dd>{inr(SAMPLE.deposit)}</dd>
        </div>
      </dl>
      <div className={s.payLine}>
        <span>Deposit decision, by the manager</span>
        <span className={s.pillOk}>Refund {inr(SAMPLE.deposit)} in full</span>
      </div>
    </div>
  );
}

export function ReviewCard() {
  return (
    <div className={s.ui}>
      <Head icon="reply" title="Review request" meta="The day after check-out · 24 Nov, 10:00 AM" />
      <div className={s.chat}>
        <div className={s.bubbleOut}>
          Thank you for staying at {SAMPLE.property}, Rohan. How was it? Reply 1 to 5.
          <span className={s.bubbleTime}>10:00 AM</span>
        </div>
        <div className={s.bubbleIn}>
          5
          <span className={s.bubbleTime}>10:14 AM</span>
        </div>
        <div className={s.bubbleOut}>
          Thank you! If you have a minute, here is our Google review page.
          <span className={s.bubbleTime}>10:14 AM</span>
        </div>
      </div>
      <p className={s.uiFoot}>Every answer gets the same review link. A 1 to 3 also opens a ticket for the team.</p>
    </div>
  );
}

export function BooksCard() {
  return (
    <div className={s.ui}>
      <Head icon="ledger" title={`Invoice ${SAMPLE.invoice}`} meta="Tax invoice sent 10 Nov with the advance · receipt for the balance 20 Nov" />
      <dl className={s.uiRows}>
        <div>
          <dt>Booking value</dt>
          <dd>{inr(SAMPLE.total)}</dd>
        </div>
        <div>
          <dt>CGST + SGST, 9% each</dt>
          <dd>−{inr(19068)}</dd>
        </div>
        <div className={s.rowSub}>
          <dt>Revenue</dt>
          <dd>{inr(105932)}</dd>
        </div>
        <div>
          <dt>Payment gateway fee</dt>
          <dd>−{inr(1250)}</dd>
        </div>
        <div>
          <dt>Groceries and meals</dt>
          <dd>−{inr(8600)}</dd>
        </div>
        <div>
          <dt>Housekeeping and laundry</dt>
          <dd>−{inr(4200)}</dd>
        </div>
        <div>
          <dt>Electricity and gas</dt>
          <dd>−{inr(3150)}</dd>
        </div>
        <div className={s.rowTotal}>
          <dt>Profit for this booking</dt>
          <dd>{inr(88732)}</dd>
        </div>
      </dl>
      <p className={s.uiFoot}>Deposit {inr(SAMPLE.deposit)} held and returned: never counted as revenue.</p>
    </div>
  );
}
