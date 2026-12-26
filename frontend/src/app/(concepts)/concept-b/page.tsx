import {
  CAPABILITIES,
  INTEGRATIONS,
  NOT_BUILT,
  PILLARS,
  POSITIONING,
  SAMPLE,
  TRUST,
  USE_CASES,
  inr,
  type Pillar,
} from "../_shared/content";
import { BookingFrame, FinanceFrame, HeroFrame, InboxFrame } from "./Frames";
import Icon, { type IconName } from "./Icon";
import Nav from "./Nav";
import ProductTabs, { type ProductPanel } from "./ProductTabs";
import s from "./page.module.css";

const PANELS: ProductPanel[] = [
  {
    key: "growth",
    label: "Growth",
    hint: "Enquiry to quote",
    heading: `The ${SAMPLE.enquiryAt} enquiry, answered and quoted`,
    lead: `${SAMPLE.guest} writes on WhatsApp late at night. HAIP drafts the reply from your published rates and knowledge base. It waits for a person, or goes out on its own if you allow it.`,
    points: [
      "Prices come only from rates you have published",
      "Approve, edit or reject; your reply mode decides who sends",
      "Dates, party and property land on the lead card",
    ],
    frame: <InboxFrame />,
  },
  {
    key: "operations",
    label: "Operations",
    hint: "Payment to arrival",
    heading: "The stay, paid for and made ready",
    lead: `The advance of ${inr(SAMPLE.advance)} arrives by Razorpay at ${SAMPLE.paidAt}. The booking keeps the payment schedule and the deposit; the caretaker's WhatsApp photos tick off the checklist.`,
    points: [
      "A balance reminder goes out on the day it is due",
      "The deposit is held apart and never counted as revenue",
      "A check still open reaches whoever is on duty",
    ],
    frame: <BookingFrame />,
  },
  {
    key: "finance",
    label: "Finance",
    hint: "Invoice to the month",
    heading: "The invoice, and the month it belongs to",
    lead: `The paid advance becomes tax invoice ${SAMPLE.invoice}, sent on WhatsApp. The booking's revenue, fees and bills roll into the month's profit and loss.`,
    points: [
      "CGST and SGST, or IGST, from the place of supply",
      "Count a month by check-in, by nights or by payment date",
      "Your CA gets the books as an Excel file",
    ],
    frame: <FinanceFrame />,
  },
];

const PILLAR_ICON: Record<Pillar["key"], IconName> = { growth: "message", operations: "key", finance: "receipt" };

const GROUPS: { key: Pillar["key"] | "all"; name: string; line: string }[] = [
  { key: "growth", name: "Growth", line: "Winning the guest" },
  { key: "operations", name: "Operations", line: "Running the stay" },
  { key: "finance", name: "Finance", line: "Keeping the books" },
  { key: "all", name: "Across the business", line: "For the owner" },
];

const INTEGRATION_GROUPS = Array.from(new Set(INTEGRATIONS.map((i) => i.group)));

export default function ConceptB() {
  return (
    <div className={s.page}>
      <a href="#main" className={s.skip}>
        Skip to content
      </a>
      <Nav />

      <main id="main">
        {/* Hero */}
        <section id="hero" className={s.hero} aria-labelledby="b-hero-title">
          <div className={s.container}>
            <h1 id="b-hero-title" className={s.h1}>
              Hospitality software for villas, resorts, boutique hotels and homestays in India
            </h1>
            <div className={s.heroRow}>
              <div>
                <p className={s.heroLead}>
                  One system that wins the guest, runs the stay and keeps the books. AI reads, writes and checks; a person decides
                  what matters. Trip operators run on it too.
                </p>
                <div className={s.actions}>
                  <a href="/book-demo" className={s.btnPrimary}>
                    Book a demo
                  </a>
                  <a href="#product" className={s.btnGhost}>
                    See how it works
                    <Icon name="arrow" size={16} />
                  </a>
                </div>
              </div>
              <ul className={s.facts} aria-label="What it runs on">
                <li>
                  <Icon name="message" />
                  Your own official WhatsApp number
                </li>
                <li>
                  <Icon name="rupee" />
                  Payments by Razorpay link
                </li>
                <li>
                  <Icon name="receipt" />
                  GST invoices numbered per financial year
                </li>
              </ul>
            </div>
            <div className={s.heroFrame}>
              <p className={s.frameCaption}>One booking, one record: from the first message to the invoice.</p>
              <HeroFrame />
            </div>
          </div>
        </section>

        {/* Product */}
        <section id="product" className={s.section} aria-labelledby="b-product-title">
          <div className={s.container}>
            <header className={s.sectionHead}>
              <h2 id="b-product-title">How a booking moves through HAIP</h2>
              <p>
                Follow {SAMPLE.guest}&apos;s stay at {SAMPLE.property}, {SAMPLE.place}: {SAMPLE.dates}, {inr(SAMPLE.total)} with a
                50% advance. The same figures appear on every screen.
              </p>
            </header>
            <ProductTabs panels={PANELS} />
          </div>
        </section>

        {/* Pillars */}
        <section id="pillars" className={`${s.section} ${s.band}`} aria-labelledby="b-pillars-title">
          <div className={s.container}>
            <header className={s.sectionHead}>
              <h2 id="b-pillars-title">Three parts of one business</h2>
              <p>Growth, operations and finance share one guest record, so nothing is typed twice.</p>
            </header>
            <div className={s.pillars}>
              {PILLARS.map((p) => (
                <article key={p.key} className={s.pillar}>
                  <span className={s.pillarIcon}>
                    <Icon name={PILLAR_ICON[p.key]} size={20} />
                  </span>
                  <h3>{p.name}</h3>
                  <p className={s.pillarLine}>{p.line}</p>
                  <ul>
                    {p.points.map((pt) => (
                      <li key={pt}>{pt}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Capabilities */}
        <section id="capabilities" className={s.section} aria-labelledby="b-cap-title">
          <div className={s.container}>
            <header className={s.sectionHead}>
              <h2 id="b-cap-title">Everything HAIP does today</h2>
              <p>Grouped the way the work happens. Every item here is built; what is not built is listed under integrations.</p>
            </header>
            <div className={s.index}>
              {GROUPS.map((g) => {
                const items = CAPABILITIES.filter((c) => c.pillar === g.key);
                return (
                  <div key={g.key} className={s.indexGroup}>
                    <div className={s.indexHead}>
                      <h3>{g.name}</h3>
                      <p>
                        {g.line} · {items.length}
                      </p>
                    </div>
                    <dl className={s.indexList}>
                      {items.map((c) => (
                        <div key={c.name}>
                          <dt>{c.name}</dt>
                          <dd>{c.line}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Use cases */}
        <section id="use-cases" className={`${s.section} ${s.band}`} aria-labelledby="b-uses-title">
          <div className={s.container}>
            <header className={s.sectionHead}>
              <h2 id="b-uses-title">Built for how each kind of stay runs</h2>
              <p>HAIP switches its words and checklists to your business type: a villa, a room, an apartment or a trip.</p>
            </header>
            <div className={s.uses}>
              {USE_CASES.map((u) => (
                <article key={u.segment} className={s.use}>
                  <p className={s.useUnit}>Unit: {u.unit}</p>
                  <h3>{u.segment}</h3>
                  <p className={s.useStory}>{u.story}</p>
                  <ul>
                    {u.uses.map((x) => (
                      <li key={x}>
                        <Icon name="check" size={16} />
                        {x}
                      </li>
                    ))}
                  </ul>
                  {u.notYet && <p className={s.notYet}>Not yet: {u.notYet}</p>}
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Integrations */}
        <section id="integrations" className={s.section} aria-labelledby="b-int-title">
          <div className={s.container}>
            <header className={s.sectionHead}>
              <h2 id="b-int-title">Connections, and where each one stands</h2>
              <p>Named in plain text with an honest status. Partial means some of it works today, not all.</p>
            </header>
            <div className={s.integrations}>
              <div className={s.intTable}>
                {INTEGRATION_GROUPS.map((group) => (
                  <div key={group} className={s.intGroup}>
                    <h3>{group}</h3>
                    <ul>
                      {INTEGRATIONS.filter((i) => i.group === group).map((i) => (
                        <li key={i.name}>
                          <span className={s.intName}>{i.name}</span>
                          <span className={s.intDoes}>{i.does}</span>
                          <span className={i.status === "live" ? s.statusLive : s.statusPartial}>
                            {i.status === "live" ? "Live" : "Partial"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              <aside className={s.notBuilt} aria-labelledby="b-notbuilt-title">
                <h3 id="b-notbuilt-title">Not built yet</h3>
                <ul>
                  {NOT_BUILT.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </aside>
            </div>
          </div>
        </section>

        {/* Trust */}
        <section id="trust" className={`${s.section} ${s.band}`} aria-labelledby="b-trust-title">
          <div className={s.container}>
            <header className={s.sectionHead}>
              <h2 id="b-trust-title">Control stays with your team</h2>
            </header>
            <dl className={s.trust}>
              {TRUST.map((t) => (
                <div key={t.name}>
                  <dt>{t.name}</dt>
                  <dd>{t.line}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Final CTA */}
        <section id="demo" className={s.cta} aria-labelledby="b-demo-title">
          <div className={`${s.container} ${s.ctaInner}`}>
            <div>
              <h2 id="b-demo-title">See HAIP run a booking like yours</h2>
              <p>We walk through your own enquiries, stays and month of money, and answer your team&apos;s questions.</p>
            </div>
            <div className={s.actions}>
              <a href="/book-demo" className={s.btnPrimary}>
                Book a demo
              </a>
              <a href="#product" className={s.btnGhost}>
                See how it works
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <div className={`${s.container} ${s.footerInner}`}>
          <div>
            <p className={s.brandFoot}>HAIP</p>
            <p className={s.footNote}>{POSITIONING.category} for {POSITIONING.buyer}.</p>
          </div>
          <nav aria-label="Footer">
            <ul className={s.footLinks}>
              <li>
                <a href="#product">How it works</a>
              </li>
              <li>
                <a href="#pillars">Growth, operations, finance</a>
              </li>
              <li>
                <a href="#capabilities">Capabilities</a>
              </li>
              <li>
                <a href="#use-cases">Solutions</a>
              </li>
              <li>
                <a href="#integrations">Integrations</a>
              </li>
              <li>
                <a href="/login">Sign in</a>
              </li>
              <li>
                <a href="/book-demo">Book a demo</a>
              </li>
            </ul>
          </nav>
        </div>
        <div className={`${s.container} ${s.footBottom}`}>
          <p>Sample data on this page is made up.</p>
          <p>© HAIP 2026</p>
        </div>
      </footer>
    </div>
  );
}
