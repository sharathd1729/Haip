import type { ReactNode } from "react";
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
import Header from "./Header";
import { Icon, type IconName } from "./icons";
import {
  ArrivalScene,
  BooksScene,
  CaretakerScene,
  CheckoutScene,
  CoastScene,
  DiscoverScene,
  FormScene,
  HeroScene,
  NightScene,
  QuoteScene,
  ReviewScene,
  UseApartment,
  UseCaravan,
  UseFarm,
  UseHotel,
  UseMulti,
  UseVilla,
} from "./scenes";
import {
  BooksCard,
  ChatCard,
  ChecklistCard,
  CheckoutCard,
  FormCard,
  QuoteCard,
  ReviewCard,
  SourceCard,
  StayCard,
} from "./cards";
import s from "./concept-c.module.css";

type ZoneKey = Pillar["key"];
const ZONE_CLASS: Record<ZoneKey, string> = { growth: s.zGrowth, operations: s.zOps, finance: s.zFinance };
const pillar = (k: ZoneKey) => PILLARS.find((p) => p.key === k)!;

/* The guest's side of each zone, for the ecosystem diagram. */
const ZONES: {
  key: ZoneKey;
  where: string;
  guest: { when: string; what: string }[];
  handoff: { to: string; text: string };
}[] = [
  {
    key: "growth",
    where: "Instagram, Google, your website, WhatsApp, calls",
    guest: [
      { when: "Earlier", what: "Sees a reel, the Google profile and the website" },
      { when: SAMPLE.enquiryAt, what: "Asks on WhatsApp, gets an answer in a minute" },
      { when: `${SAMPLE.paidAt}, 10 Nov`, what: `Pays the ${inr(SAMPLE.advance)} advance by link` },
    ],
    handoff: { to: "Hands over to Operations", text: "The advance is paid: the booking, the stay file and the guest form start on their own." },
  },
  {
    key: "operations",
    where: "The villa, the caretaker, the cook, the guest's phone",
    guest: [
      { when: "17 Nov", what: "Fills the guest details form" },
      { when: "20 Nov", what: "Arrives at a villa that passed its photo checks" },
      { when: "21 Nov", what: "Mentions slow hot water; it is fixed that morning" },
      { when: "23 Nov", what: `Checks out; the ${inr(SAMPLE.deposit)} deposit is returned` },
      { when: "24 Nov", what: "Replies 5 to the review request" },
    ],
    handoff: { to: "Hands over to Finance", text: "The guest checks out: the deposit is decided and the stay's bills are in." },
  },
  {
    key: "finance",
    where: "Invoices, payments, bills, the bank, the P&L",
    guest: [
      { when: "10 Nov", what: `Gets tax invoice ${SAMPLE.invoice} on WhatsApp` },
      { when: "20 Nov", what: "Gets a receipt for the balance" },
    ],
    handoff: { to: "The books close", text: `Profit for this booking: ${inr(88732)}, in the month's P&L with every other stay.` },
  },
];

type Step = { zone: ZoneKey; icon: IconName; when: string; title: string; text: string; scene: ReactNode; ui: ReactNode };

const STEPS: Step[] = [
  {
    zone: "growth",
    icon: "pin",
    when: "Earlier that week",
    title: "Rohan finds Casa Kokum",
    text: "A reel of the pool in the rain, the Google profile, then your website. Each link carries a code, so when he writes, HAIP knows where he came from.",
    scene: <DiscoverScene className={s.vignette} />,
    ui: <SourceCard />,
  },
  {
    zone: "growth",
    icon: "message",
    when: `9 Nov, ${SAMPLE.enquiryAt}`,
    title: "He asks on WhatsApp, late at night",
    text: "Nobody is at the desk. HAIP answers from your knowledge base and the live calendar, and the enquiry becomes a lead with a phone number, dates and a guest count.",
    scene: <NightScene className={s.vignette} />,
    ui: <ChatCard />,
  },
  {
    zone: "growth",
    icon: "rupee",
    when: `10 Nov, ${SAMPLE.paidAt}`,
    title: "The quote goes out and the advance comes in",
    text: "Priced from your published rates with GST, sent with a Razorpay link. The payment lands on the booking; the tax invoice goes to him on WhatsApp.",
    scene: <QuoteScene className={s.vignette} />,
    ui: <QuoteCard />,
  },
  {
    zone: "operations",
    icon: "clipboard",
    when: "17 Nov",
    title: "He fills the guest details form",
    text: "Names and IDs for all four guests arrive before the trip, on a private link. Foreign guests would get a Form C reminder for your team.",
    scene: <FormScene className={s.vignette} />,
    ui: <FormCard />,
  },
  {
    zone: "operations",
    icon: "camera",
    when: "20 Nov, 10:30 AM",
    title: "The caretaker prepares the villa",
    text: "Suresh sends WhatsApp photos: pool, bedrooms, AC, gas. HAIP reads each photo against the checklist and reads the chlorine kit, so the manager knows the villa is ready without driving there.",
    scene: <CaretakerScene className={s.vignette} />,
    ui: <ChecklistCard />,
  },
  {
    zone: "operations",
    icon: "door",
    when: "20 to 23 Nov",
    title: "Arrival, and three nights in Coorg",
    text: "A check-in message on day two. When he mentions slow hot water, it becomes a ticket for whoever is on duty, escalated if nobody answers. Meals go to the cook.",
    scene: <ArrivalScene className={s.vignette} />,
    ui: <StayCard />,
  },
  {
    zone: "operations",
    icon: "key",
    when: "23 Nov, 11:00 AM",
    title: "Check-out and the deposit decision",
    text: "The inspection photos are compared with the arrival photos. Nothing is damaged, so the manager returns the deposit in full. A deposit is never counted as revenue.",
    scene: <CheckoutScene className={s.vignette} />,
    ui: <CheckoutCard />,
  },
  {
    zone: "operations",
    icon: "reply",
    when: "24 Nov, 10:00 AM",
    title: "The review request",
    text: "The day after check-out he is asked how it was. Whatever he answers, he gets the same Google review link, so the next guest finds it.",
    scene: <ReviewScene className={s.vignette} />,
    ui: <ReviewCard />,
  },
  {
    zone: "finance",
    icon: "ledger",
    when: "When the month closes",
    title: "Invoice, payments and the profit for this booking",
    text: "The invoice, both payments and the stay's bills sit on one booking. The P&L shows what Rohan's three nights earned after GST, fees and costs.",
    scene: <BooksScene className={s.vignette} />,
    ui: <BooksCard />,
  },
];

const USE_SCENES = [UseVilla, UseHotel, UseFarm, UseApartment, UseCaravan, UseMulti];

const INTEGRATION_GROUPS = Array.from(new Set(INTEGRATIONS.map((i) => i.group)));

export default function ConceptC() {
  return (
    <div className={s.page}>
      <a href="#product" className={s.skip}>
        Skip to the product story
      </a>
      <Header />

      <main>
        {/* Hero */}
        <section id="hero" className={s.hero}>
          <div className={`${s.wrap} ${s.heroGrid}`}>
            <div className={s.heroText}>
              <p className={s.kicker}>{POSITIONING.category} for India</p>
              <h1 className={s.h1}>Hospitality software for villas, resorts, boutique hotels, homestays and trip operators</h1>
              <p className={s.lead}>{POSITIONING.oneLine}</p>
              <div className={s.actions}>
                <a href="/book-demo" className={`${s.btn} ${s.btnPrimary}`}>
                  Book a demo
                </a>
                <a href="#product" className={`${s.btn} ${s.btnGhost}`}>
                  See how it works
                </a>
              </div>
              <ul className={s.facts}>
                <li>
                  <Icon name="message" size={18} /> WhatsApp Business Platform, Instagram, email and calls on one guest record
                </li>
                <li>
                  <Icon name="rupee" size={18} /> Quotes with Razorpay payment links, GST invoices numbered per financial year
                </li>
                <li>
                  <Icon name="clipboard" size={18} /> Caretaker photo checklists, staff alerts and profit per booking
                </li>
              </ul>
            </div>

            <div className={s.heroArt}>
              <div className={s.heroFrame}>
                <HeroScene className={s.heroSvg} />
                <p className={s.heroCaption}>
                  {SAMPLE.property}, {SAMPLE.place} · an enquiry at {SAMPLE.enquiryAt}
                </p>
              </div>
              <div className={s.heroChat} role="group" aria-label={`Sample WhatsApp enquiry from ${SAMPLE.guest}`}>
                <div className={s.heroChatHead}>
                  <span className={s.avatar} aria-hidden="true">
                    RM
                  </span>
                  <div>
                    <p className={s.uiTitle}>{SAMPLE.guest}</p>
                    <p className={s.uiMeta}>WhatsApp · {SAMPLE.property}</p>
                  </div>
                </div>
                <div className={`${s.bubbleIn} ${s.seq1}`}>
                  Is {SAMPLE.property} free from {SAMPLE.dates}? We are {SAMPLE.party}.
                  <span className={s.bubbleTime}>{SAMPLE.enquiryAt}</span>
                </div>
                <div className={`${s.bubbleOut} ${s.seq2}`}>
                  Yes, it is free for those {SAMPLE.nights} nights. Shall I send a quote?
                  <span className={s.bubbleTime}>{SAMPLE.replyAt} · AI reply</span>
                </div>
                <div className={`${s.heroQuote} ${s.seq3}`}>
                  <span>Quote sent · {inr(SAMPLE.total)}</span>
                  <span className={s.pillOk}>Advance {inr(SAMPLE.advance)} paid</span>
                </div>
                <p className={s.sampleTag}>{SAMPLE.label}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Ecosystem: three zones a guest passes through */}
        <section id="pillars" className={s.eco} aria-labelledby="eco-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <h2 id="eco-title" className={s.h2}>
                One guest passes through three zones
              </h2>
              <p>
                Growth wins the guest, Operations runs the stay, Finance keeps the books. They are separate jobs for separate
                people, joined by one record, so nothing is typed twice and nothing falls between them.
              </p>
            </div>

            <div className={s.ecoGrid}>
              {ZONES.map((z, i) => {
                const p = pillar(z.key);
                return (
                  <div key={z.key} className={s.ecoCell}>
                    <article className={`${s.zone} ${ZONE_CLASS[z.key]}`}>
                      <header className={s.zoneTop}>
                        <h3 className={s.h3}>{p.name}</h3>
                        <p className={s.zoneLine}>{p.line}</p>
                        <p className={s.zoneWhere}>{z.where}</p>
                      </header>
                      <div className={s.zoneBody}>
                        <p className={s.zoneLabel}>The guest</p>
                        <ol className={s.guestTrack}>
                          {z.guest.map((g) => (
                            <li key={g.what}>
                              <span className={s.trackWhen}>{g.when}</span>
                              <span>{g.what}</span>
                            </li>
                          ))}
                        </ol>
                        <p className={s.zoneLabel}>What HAIP does here</p>
                        <ul className={s.zonePoints}>
                          {p.points.map((pt) => (
                            <li key={pt}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                      <footer className={s.handoff}>
                        <Icon name={i < 2 ? "arrow" : "ledger"} size={18} className={s.handoffIcon} />
                        <div>
                          <p className={s.handoffTo}>{z.handoff.to}</p>
                          <p>{z.handoff.text}</p>
                        </div>
                      </footer>
                    </article>
                    {i < 2 ? (
                      <span className={s.ecoJoin} aria-hidden="true">
                        <Icon name="arrow" size={18} />
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <p className={s.sampleNote}>
              {SAMPLE.label}: {SAMPLE.guest}, {SAMPLE.property} ({SAMPLE.place}), {SAMPLE.dates}.
            </p>
          </div>
        </section>

        {/* Product story: one booking, every screen */}
        <section id="product" className={s.product} aria-labelledby="product-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <h2 id="product-title" className={s.h2}>
                Follow one booking through HAIP
              </h2>
              <p>
                {SAMPLE.guest}, {SAMPLE.party}, {SAMPLE.nights} nights at {SAMPLE.property} in {SAMPLE.place}. Each card
                beside the story is a HAIP screen at that moment.
              </p>
              <p className={s.sampleTag}>{SAMPLE.label}</p>
            </div>

            <ol className={s.journey}>
              {(["growth", "operations", "finance"] as ZoneKey[]).map((zk) => {
                const p = pillar(zk);
                return (
                  <li key={zk} className={`${s.zoneGroup} ${ZONE_CLASS[zk]}`}>
                    <div className={s.zoneHead}>
                      <span className={s.zoneTag}>{p.name}</span>
                      <span className={s.zoneHeadLine}>{p.line}</span>
                    </div>
                    <ol className={s.steps}>
                      {STEPS.filter((st) => st.zone === zk).map((st) => {
                        const flip = STEPS.indexOf(st) % 2 === 1;
                        return (
                          <li key={st.title} className={`${s.step} ${flip ? s.stepFlip : ""}`}>
                            <div className={s.stepStory}>
                              <div className={s.vignetteFrame}>{st.scene}</div>
                              <p className={s.when}>{st.when}</p>
                              <h3 className={s.h3}>{st.title}</h3>
                              <p className={s.stepText}>{st.text}</p>
                            </div>
                            <div className={s.node} aria-hidden="true">
                              <span>
                                <Icon name={st.icon} size={20} />
                              </span>
                            </div>
                            <div className={s.stepUi}>{st.ui}</div>
                          </li>
                        );
                      })}
                    </ol>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>

        {/* Capabilities by zone */}
        <section id="capabilities" className={s.caps} aria-labelledby="caps-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <h2 id="caps-title" className={s.h2}>
                What HAIP does, zone by zone
              </h2>
              <p>Everything in the story above, and the rest of the platform behind it.</p>
            </div>
            <div className={s.capGrid}>
              {PILLARS.map((p) => (
                <div key={p.key} className={`${s.capCol} ${ZONE_CLASS[p.key]}`}>
                  <h3 className={s.capHead}>
                    <span className={s.zoneDot} aria-hidden="true" />
                    {p.name}
                  </h3>
                  <ul className={s.capList}>
                    {CAPABILITIES.filter((c) => c.pillar === p.key).map((c) => (
                      <li key={c.name}>
                        <p className={s.capName}>{c.name}</p>
                        <p className={s.capLine}>{c.line}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className={s.capAll}>
              <h3 className={s.capHead}>Across all three zones</h3>
              <ul className={s.capAllList}>
                {CAPABILITIES.filter((c) => c.pillar === "all").map((c) => (
                  <li key={c.name}>
                    <p className={s.capName}>{c.name}</p>
                    <p className={s.capLine}>{c.line}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Use cases */}
        <section id="use-cases" className={s.uses} aria-labelledby="uses-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <h2 id="uses-title" className={s.h2}>
                Hospitality businesses HAIP is built for
              </h2>
              <p>The same three zones, shaped to the kind of property: a villa has a caretaker, a hotel has rooms, a trip has a route.</p>
            </div>
            <div className={s.useGrid}>
              {USE_CASES.map((u, i) => {
                const Scene = USE_SCENES[i] ?? UseMulti;
                return (
                  <article key={u.segment} className={s.useCard}>
                    <div className={s.useArt}>
                      <Scene className={s.useSvg} />
                    </div>
                    <div className={s.useBody}>
                      <h3 className={s.h3}>{u.segment}</h3>
                      <p className={s.useStory}>{u.story}</p>
                      <ul className={s.useList}>
                        {u.uses.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                      {u.notYet ? <p className={s.notYet}>Not yet: {u.notYet}</p> : null}
                    </div>
                  </article>
                );
              })}
            </div>
            <p className={s.sampleNote}>Property names in these stories are made up.</p>
          </div>
        </section>

        {/* Integrations */}
        <section id="integrations" className={s.ints} aria-labelledby="ints-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <h2 id="ints-title" className={s.h2}>
                What HAIP connects to
              </h2>
              <p>Your own accounts, connected by you. Each line says what it does and how far it goes.</p>
            </div>
            <div className={s.intGrid}>
              {INTEGRATION_GROUPS.map((g) => (
                <div key={g} className={s.intGroup}>
                  <h3 className={s.intHead}>{g}</h3>
                  <ul className={s.intList}>
                    {INTEGRATIONS.filter((x) => x.group === g).map((x) => (
                      <li key={x.name}>
                        <div>
                          <p className={s.intName}>{x.name}</p>
                          <p className={s.intDoes}>{x.does}</p>
                        </div>
                        <span className={x.status === "live" ? s.statusLive : s.statusPartial}>
                          {x.status === "live" ? "Live" : "Partial"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className={s.intBottom}>
              <div className={s.notBuilt}>
                <h3 className={s.intHead}>What HAIP does not do yet</h3>
                <ul>
                  {NOT_BUILT.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </div>
              <div className={s.trust}>
                <h3 className={s.intHead}>Guest data and control</h3>
                <ul>
                  {TRUST.map((t) => (
                    <li key={t.name}>
                      <strong>{t.name}.</strong> {t.line}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* Final call */}
        <section id="demo" className={s.demo} aria-labelledby="demo-title">
          <div className={`${s.wrap} ${s.demoInner}`}>
            <h2 id="demo-title" className={s.h2}>
              See your own guest journey in HAIP
            </h2>
            <p>
              We walk through it with your property, your rates and your team: from the first enquiry to the profit on the
              booking.
            </p>
            <a href="/book-demo" className={`${s.btn} ${s.btnLight}`}>
              Book a demo
            </a>
          </div>
          <div className={s.coast}>
            <CoastScene className={s.coastSvg} />
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <div className={`${s.wrap} ${s.footerGrid}`}>
          <div>
            <p className={s.footerBrand}>HAIP</p>
            <p className={s.footerLine}>Growth, Operations and Finance for hospitality businesses in India.</p>
          </div>
          <nav aria-label="Footer" className={s.footerLinks}>
            <a href="#pillars">Three zones</a>
            <a href="#product">How it works</a>
            <a href="#capabilities">Product</a>
            <a href="#use-cases">Solutions</a>
            <a href="#integrations">Integrations</a>
            <a href="/book-demo">Book a demo</a>
            <a href="/login">Sign in</a>
          </nav>
        </div>
        <div className={`${s.wrap} ${s.footerBase}`}>
          <p>Sample data on this page is made up: guests, properties and figures.</p>
          <p>© HAIP 2026</p>
        </div>
      </footer>
    </div>
  );
}
