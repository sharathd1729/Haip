"use client";
// Phase 4 Guest App cards:
//  1. PropertyQaCard — instant Q&A strictly grounded in the property's approved Knowledge Base.
//  2. LoyaltyReferralCard — post-checkout referral code, share link, credits, and consented public review opt-in.
import { useState } from "react";
import { Check, Copy, Star } from "@phosphor-icons/react";
import { call, rupees } from "@/lib/guestApp";
import { useGuest } from "./GuestApp";
import { ErrorNote, useLoad, useSave } from "./kit";
import c from "./guest.module.css";

interface KbAnswer {
  answered: boolean;
  answer: string;
  question_matched?: string | null;
  source?: string | null;
}

interface LoyaltyData {
  referral_code: string;
  share_url: string;
  friend_discount_pct: number;
  referrer_credit_inr: number;
  uses_count: number;
  credits_earned_inr: number;
  status: string;
  review_submitted: boolean;
}

export function PropertyQaCard() {
  const { to, key } = useGuest();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<KbAnswer | null>(null);
  const s = useSave();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 2) return;
    s.save(async () => {
      const res = await call<KbAnswer>(to("/ask"), { key, json: { question: q } });
      setAnswer(res);
    });
  };

  return (
    <section className={c.card} aria-label="Ask about your stay">
      <div className={c.stack} style={{ gap: 10 }}>
        <b className={c.b}>Quick answers</b>
        <p className={c.m}>Ask about Wi-Fi, check-out, house rules, or local spots.</p>
        <form onSubmit={submit} className={c.row} style={{ gap: 8 }}>
          <input
            className={c.input}
            style={{ flex: 1, minHeight: 44 }}
            value={question}
            maxLength={300}
            onChange={e => setQuestion(e.target.value)}
            placeholder="e.g. What is the Wi-Fi password?"
            aria-label="Ask a question about your stay"
          />
          <button type="submit" className={`${c.btn} ${c.small}`} style={{ minHeight: 44 }} disabled={s.busy || question.trim().length < 2}>
            {s.busy ? "…" : "Ask"}
          </button>
        </form>
        <ErrorNote>{s.error}</ErrorNote>
        {answer && (
          <div style={{ paddingTop: 4 }}>
            <p style={{ fontSize: 14, lineHeight: 1.45 }}>{answer.answer}</p>
            {answer.source && <p className={c.m} style={{ marginTop: 4, fontSize: 12 }}>Source: {answer.source}</p>}
          </div>
        )}
      </div>
    </section>
  );
}

export function LoyaltyReferralCard() {
  const { to, key } = useGuest();
  const { data, load } = useLoad<LoyaltyData>(to("/loyalty"), key);
  const [copied, setCopied] = useState(false);
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState("");
  const [consent, setConsent] = useState(true);
  const [reviewSaved, setReviewSaved] = useState(false);
  const s = useSave();

  const copyLink = async () => {
    if (!data?.share_url) return;
    try {
      await navigator.clipboard?.writeText(data.share_url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard refusal in non-HTTPS contexts
    }
  };

  const sendReview = (e: React.FormEvent) => {
    e.preventDefault();
    s.save(async () => {
      await call(to("/review"), {
        key,
        json: { rating: stars, comment: comment.trim(), consent_to_publish: consent },
      });
      setReviewSaved(true);
      await load();
    });
  };

  return (
    <div className={c.stack} style={{ gap: 16 }}>
      {data && (
        <section className={c.card} aria-label="Referral program">
          <div className={c.stack} style={{ gap: 10 }}>
            <b className={c.b}>Share with friends &amp; earn {rupees(data.referrer_credit_inr)}</b>
            <p className={c.m}>
              Friends get {data.friend_discount_pct}% off their direct booking. You earn {rupees(data.referrer_credit_inr)} credit per stay.
            </p>
            <div className={c.row} style={{ gap: 8, alignItems: "center" }}>
              <code
                style={{
                  flex: 1,
                  padding: "10px 12px",
                  borderRadius: 12,
                  border: "1px solid var(--haip-border, #e4dccd)",
                  fontWeight: 700,
                  letterSpacing: "0.06em",
                  fontSize: 15,
                }}
              >
                {data.referral_code}
              </code>
              <button type="button" className={`${c.btn} ${c.small}`} style={{ minHeight: 44 }} onClick={copyLink}>
                {copied ? <><Check size={16} aria-hidden /> Copied</> : <><Copy size={16} aria-hidden /> Share link</>}
              </button>
            </div>
            {(data.uses_count > 0 || data.credits_earned_inr > 0) && (
              <p className={c.m} style={{ fontSize: 13 }}>
                {data.uses_count} booking{data.uses_count === 1 ? "" : "s"} referred · {rupees(data.credits_earned_inr)} earned
              </p>
            )}
          </div>
        </section>
      )}

      {data && !data.review_submitted && !reviewSaved && (
        <section className={c.card} aria-label="Share a verified review">
          <form onSubmit={sendReview} className={c.stack} style={{ gap: 10 }}>
            <b className={c.b}>Leave a verified review</b>
            <div className={c.stars} role="group" aria-label="Review rating">
              {[1, 2, 3, 4, 5].map(n => (
                <button key={n} type="button" aria-label={`${n} stars`} aria-pressed={stars === n} data-on={n <= stars} onClick={() => setStars(n)}>
                  <Star size={26} weight="fill" aria-hidden />
                </button>
              ))}
            </div>
            <textarea
              className={c.input}
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={e => setComment(e.target.value)}
              placeholder="What stood out during your stay?"
            />
            <label className={c.row} style={{ gap: 8, alignItems: "center", fontSize: 13 }}>
              <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
              <span>Yes, you may display my first name &amp; review on your website.</span>
            </label>
            <ErrorNote>{s.error}</ErrorNote>
            <button type="submit" className={c.btn} style={{ minHeight: 44 }} disabled={s.busy || !comment.trim()}>
              {s.busy ? "Saving…" : "Submit review"}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
