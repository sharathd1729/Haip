"use client";
// The product story: one sample booking along a ruled line. Desktop = the line is a row of tabs, one frame at a time.
// Phone = the line turns vertical and every moment is shown in order (no tabs). Nothing moves on its own.
import { useRef, useState, type KeyboardEvent } from "react";
import { BooksMock, DraftMock, EnquiryMock, OpsMock, PaidMock, QuoteMock } from "./mocks";
import s from "./story.module.css";

type Step = { key: string; time: string; when: string; title: string; body: string; Mock: () => React.ReactElement };

const STEPS: Step[] = [
  {
    key: "enquiry",
    time: "11:40 PM",
    when: "That night",
    title: "A family writes in",
    body: "Rohan Mehta asks on WhatsApp whether Casa Kokum is free from 20 to 23 Nov. The message opens a lead card with the dates and the party already filled in.",
    Mock: EnquiryMock,
  },
  {
    key: "draft",
    time: "11:41 PM",
    when: "A minute later",
    title: "The reply is drafted",
    body: "HAIP writes the answer from your knowledge base and the calendar. In draft mode it waits for a person to approve it; you can also let it send on its own, or switch it off.",
    Mock: DraftMock,
  },
  {
    key: "quote",
    time: "8:30 AM",
    when: "Next morning",
    title: "A quote with a payment link",
    body: "The price comes from your published rates with GST worked out, and goes out on WhatsApp with a Razorpay link for the 50% advance.",
    Mock: QuoteMock,
  },
  {
    key: "paid",
    time: "9:12 AM",
    when: "Next morning",
    title: "Paid, confirmed, invoiced",
    body: "The advance arrives through Razorpay. The booking is confirmed, the lead is marked sold, and a GST invoice numbered for the financial year goes to the guest as a PDF.",
    Mock: PaidMock,
  },
  {
    key: "ready",
    time: "20 Nov",
    when: "Arrival day",
    title: "The villa is checked",
    body: "The caretaker sends photos on WhatsApp. HAIP ticks the pool, the bedrooms and the gas from them and reads the pool test kit. The deposit is the one thing still open.",
    Mock: OpsMock,
  },
  {
    key: "books",
    time: "23 Nov",
    when: "Check-out day",
    title: "The stay closes in the books",
    body: "After check-out the deposit goes back, and the booking shows its own revenue, GST, fees and bills as one result.",
    Mock: BooksMock,
  },
];

export default function ProductStory() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const last = STEPS.length - 1;
    let next = -1;
    if (e.key === "ArrowRight") next = active === last ? 0 : active + 1;
    else if (e.key === "ArrowLeft") next = active === 0 ? last : active - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    if (next < 0) return;
    e.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  }

  const step = STEPS[active];
  const ActiveMock = step.Mock;

  return (
    <>
      {/* Desktop and tablet: the ruled line as tabs */}
      <div className={s.desk}>
        <div className={s.line} role="tablist" aria-label="One sample booking, moment by moment" onKeyDown={onKey}>
          {STEPS.map((st, i) => (
            <button
              key={st.key}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`cd-tab-${st.key}`}
              aria-selected={i === active}
              aria-controls="cd-story-panel"
              tabIndex={i === active ? 0 : -1}
              className={`${s.stop} ${i === active ? s.stopOn : ""} ${i < active ? s.stopPast : ""}`}
              onClick={() => setActive(i)}
            >
              <span className={s.dot} aria-hidden="true" />
              <span className={s.time}>{st.time}</span>
              <span className={s.when}>{st.when}</span>
            </button>
          ))}
        </div>

        <div
          className={s.panel}
          role="tabpanel"
          id="cd-story-panel"
          aria-labelledby={`cd-tab-${step.key}`}
          tabIndex={0}
        >
          <div className={s.copy} key={`copy-${step.key}`}>
            <p className={s.bigTime} aria-hidden="true">
              {step.time}
            </p>
            <h3 className={s.title}>{step.title}</h3>
            <p className={s.body}>{step.body}</p>
            <p className={s.count}>
              Moment {active + 1} of {STEPS.length}
              {active < STEPS.length - 1 ? (
                <button type="button" className={s.next} onClick={() => setActive(active + 1)}>
                  Show the next moment
                </button>
              ) : (
                <button type="button" className={s.next} onClick={() => setActive(0)}>
                  Start again
                </button>
              )}
            </p>
          </div>
          <div className={s.mock} key={`mock-${step.key}`}>
            <ActiveMock />
          </div>
        </div>
      </div>

      {/* Phone: the line turns vertical, every moment in order */}
      <ol className={s.phone}>
        {STEPS.map((st) => (
          <li key={st.key} className={s.item}>
            <p className={s.itemTime}>
              {st.time} <span>{st.when}</span>
            </p>
            <h3 className={s.title}>{st.title}</h3>
            <p className={s.body}>{st.body}</p>
            <div className={s.itemMock}>
              <st.Mock />
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}
