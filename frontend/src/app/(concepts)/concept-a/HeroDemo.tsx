"use client";
import { useEffect, useState } from "react";
import { SAMPLE, inr } from "../_shared/content";
import { IconCheck, IconMessage, IconPause, IconPlay, IconReceipt } from "./Icons";
import s from "./page.module.css";

// The one signature moment: a late-night enquiry traced from message to payment link.
// Every word is in the server render (step = last, all done). Stepping starts in useEffect and never runs
// under prefers-reduced-motion; it only moves emphasis and the two "waiting / done" lines.

const STEPS = [
  { time: SAMPLE.enquiryAt, label: "Message arrives" },
  { time: SAMPLE.enquiryAt, label: "Facts read" },
  { time: SAMPLE.replyAt, label: "Reply drafted" },
  { time: SAMPLE.replyAt, label: "Person approves" },
  { time: SAMPLE.replyAt, label: "Quote and link sent" },
];
const LAST = STEPS.length - 1;

const FACTS = [
  { field: "Dates", value: `${SAMPLE.dates} · ${SAMPLE.nights} nights`, c: 0.97 },
  { field: "Party", value: SAMPLE.party, c: 0.95 },
  { field: "Occasion", value: "Birthday on 21 Nov", c: 0.91 },
  { field: "Budget", value: "about ₹1,30,000", c: 0.84 },
  { field: "Asks about", value: "Pool for children", c: 0.89 },
];

export default function HeroDemo() {
  const [step, setStep] = useState(LAST);
  const [playing, setPlaying] = useState(false);

  // Start once mounted, unless the visitor asked for less motion.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    let start: ReturnType<typeof setTimeout> | undefined;
    if (!mq.matches) {
      start = setTimeout(() => {
        setStep(0);
        setPlaying(true);
      }, 900);
    }
    const onChange = () => {
      if (mq.matches) {
        setPlaying(false);
        setStep(LAST);
      }
    };
    mq.addEventListener("change", onChange);
    return () => {
      if (start) clearTimeout(start);
      mq.removeEventListener("change", onChange);
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => setStep((n) => (n + 1) % STEPS.length), step === LAST ? 4200 : 2600);
    return () => clearTimeout(t);
  }, [playing, step]);

  const state = (i: number) => (i === step ? s.cardNow : i < step ? s.cardDone : s.cardNext);
  const approved = step >= 3;
  const sent = step >= 4;

  return (
    <div className={s.trace}>
      <div className={s.traceTop}>
        <ol className={s.rail} aria-label="How the enquiry moved">
          {STEPS.map((st, i) => (
            <li key={st.label} className={s.railItem}>
              <button
                type="button"
                className={`${s.railButton} ${i === step ? s.railNow : i < step ? s.railDone : ""}`}
                aria-current={i === step ? "step" : undefined}
                onClick={() => {
                  setPlaying(false);
                  setStep(i);
                }}
              >
                <span className={s.railDot} aria-hidden="true">
                  {i < step ? <IconCheck /> : null}
                </span>
                <span className={s.railTime}>{st.time}</span>
                <span className={s.railLabel}>{st.label}</span>
              </button>
            </li>
          ))}
        </ol>
        <div className={s.traceControls}>
          <span className={s.sampleTag}>{SAMPLE.label}</span>
          <button type="button" className={s.pauseButton} onClick={() => setPlaying((p) => !p)}>
            {playing ? <IconPause /> : <IconPlay />}
            <span>{playing ? "Pause" : "Play"}</span>
          </button>
        </div>
      </div>

      <div className={s.traceGrid}>
        {/* 1. The guest's message, with the words HAIP read marked */}
        <article className={`${s.tcard} ${s.tMsg} ${state(0)}`}>
          <header className={s.tcardHead}>
            <IconMessage />
            <span>WhatsApp · {SAMPLE.guest}</span>
            <span className={s.mono}>{SAMPLE.enquiryAt}</span>
          </header>
          <p className={`${s.bubble} ${step >= 1 ? s.bubbleRead : ""}`}>
            Hi, is <mark>Casa Kokum</mark> free from <mark>20 to 23 Nov</mark>? We are <mark>2 adults and 2 kids</mark>.
            The <mark>21st is my wife&apos;s birthday</mark>. Budget is <mark>around 1.3 lakh</mark>. Does the pool have a{" "}
            <mark>shallow side for the kids</mark>?
          </p>
        </article>

        {/* 2. Trip facts lifted into fields, each with a confidence value */}
        <article className={`${s.tcard} ${s.tFacts} ${state(1)}`}>
          <header className={s.tcardHead}>
            <span>Facts read from the message</span>
            <span className={s.mono}>confidence</span>
          </header>
          <dl className={s.facts}>
            {FACTS.map((f) => (
              <div key={f.field} className={s.factRow}>
                <dt>{f.field}</dt>
                <dd>{f.value}</dd>
                <dd className={s.conf}>
                  <span className={s.confBar} aria-hidden="true">
                    <span style={{ width: `${Math.round(f.c * 100)}%` }} />
                  </span>
                  <span className={s.mono}>{f.c.toFixed(2)}</span>
                </dd>
              </div>
            ))}
          </dl>
          <p className={s.tNote}>Written onto the lead: {SAMPLE.guest}, {SAMPLE.property}, {SAMPLE.place}.</p>
        </article>

        {/* 3. The reply draft, with its sources and the rule that held it */}
        <article className={`${s.tcard} ${s.tDraft} ${state(2)}`}>
          <header className={s.tcardHead}>
            <span>Reply draft</span>
            <span className={s.mono}>{SAMPLE.replyAt}</span>
          </header>
          <p className={s.draftText}>
            Hi Rohan, {SAMPLE.property} is free from {SAMPLE.dates} for your family of four. The pool has a shallow side
            that suits children<sup className={s.cite}>1</sup>. Three nights come to {inr(SAMPLE.total)} including GST
            <sup className={s.cite}>2</sup>, and a 50% advance of {inr(SAMPLE.advance)} holds the dates
            <sup className={s.cite}>3</sup>. The payment link follows in the next message.
          </p>
          <ol className={s.sources} aria-label="Sources for the draft">
            <li>
              <span className={s.cite}>1</span> Knowledge base · &ldquo;Casa Kokum: pool and rooms&rdquo; · approved entry
            </li>
            <li>
              <span className={s.cite}>2</span> Published rate · Casa Kokum, November · GST 18% inside
            </li>
            <li>
              <span className={s.cite}>3</span> Calendar · 20 to 23 Nov checked, free
            </li>
          </ol>
          <div className={s.rule}>
            <span className={s.mono}>Rule that fired</span>
            <span>A price is in the reply, so it waits for a person.</span>
          </div>
        </article>

        {/* 4. A person approves */}
        <article className={`${s.tcard} ${s.tApprove} ${state(3)}`}>
          <header className={s.tcardHead}>
            <span>Approval</span>
            <span className={s.mono}>reservations</span>
          </header>
          {approved ? (
            <p className={s.statusLine}>
              <span className={s.okDot} aria-hidden="true">
                <IconCheck />
              </span>
              Approved by Priya S. from her phone at {SAMPLE.replyAt}
            </p>
          ) : (
            <p className={s.statusLine}>
              <span className={s.waitDot} aria-hidden="true" />
              Waiting for a person to approve
            </p>
          )}
          <div className={s.fauxActions} aria-hidden="true">
            <span className={`${s.faux} ${approved ? s.fauxPressed : ""}`}>Approve and send</span>
            <span className={s.faux}>Edit</span>
          </div>
        </article>

        {/* 5. Quote and Razorpay link go out */}
        <article className={`${s.tcard} ${s.tSent} ${state(4)}`}>
          <header className={s.tcardHead}>
            <IconReceipt />
            <span>Quote and payment link</span>
          </header>
          <dl className={s.money}>
            <div>
              <dt>Total, incl. GST</dt>
              <dd>{inr(SAMPLE.total)}</dd>
            </div>
            <div>
              <dt>Advance, 50%</dt>
              <dd>{inr(SAMPLE.advance)}</dd>
            </div>
            <div>
              <dt>Link</dt>
              <dd>Razorpay · valid 3 days</dd>
            </div>
          </dl>
          <p className={s.statusLine}>
            {sent ? (
              <>
                <span className={s.okDot} aria-hidden="true">
                  <IconCheck />
                </span>
                Sent on WhatsApp at {SAMPLE.replyAt}
              </>
            ) : (
              <>
                <span className={s.waitDot} aria-hidden="true" />
                Goes out once approved
              </>
            )}
          </p>
        </article>
      </div>
    </div>
  );
}
