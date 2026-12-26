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
  type Capability,
} from "../_shared/content";
import Header from "./Header";
import HeroDemo from "./HeroDemo";
import { IconArrow, IconBed, IconCalendar, IconCheck, IconClipboard, IconPhone, IconReceipt } from "./Icons";
import s from "./page.module.css";

// Concept A: an AI-native technology platform. The product's own screens carry the story; intelligence is shown as
// what the system read, where an answer came from and which rule held it, never as an AI symbol.

// One sample stay, worked out once so every figure on the page agrees.
const NET = Math.round(SAMPLE.total / 1.18); // 18% GST slab inside the price
const GST = SAMPLE.total - NET;
const HALF_GST = GST / 2;
const GATEWAY = Math.round(SAMPLE.total * 0.02); // owner's estimated gateway %, on Razorpay payments
const BILLS = [
  { name: "Groceries for the stay", amount: 4200 },
  { name: "Cleaning after check-out", amount: 3500 },
];
const BILLS_TOTAL = BILLS.reduce((a, b) => a + b.amount, 0);
const CONTRIBUTION = NET - GATEWAY - BILLS_TOTAL;

const GROUPS: { key: Capability["pillar"]; name: string; line: string }[] = [
  { key: "growth", name: "Growth", line: "Win the guest" },
  { key: "operations", name: "Operations", line: "Run the stay" },
  { key: "finance", name: "Finance", line: "Keep the books" },
  { key: "all", name: "Across the business", line: "See and decide" },
];

const PILLAR_PROOF: Record<string, { label: string; value: string }[]> = {
  growth: [
    { label: "reply", value: SAMPLE.replyAt },
    { label: "quote", value: inr(SAMPLE.total) },
  ],
  operations: [
    { label: "pool", value: "2.1 ppm · pH 7.4" },
    { label: "guest forms", value: "4 of 4" },
  ],
  finance: [
    { label: "invoice", value: SAMPLE.invoice },
    { label: "deposit", value: "not revenue" },
  ],
};

const INTEGRATION_GROUPS = Array.from(new Set(INTEGRATIONS.map((i) => i.group)));

export default function ConceptA() {
  return (
    <div className={s.root}>
      <a href="#product" className={s.skip}>
        Skip to the product
      </a>
      <Header />

      <main>
        {/* Hero */}
        <section id="hero" className={`${s.hero} ${s.dark}`} aria-labelledby="hero-title">
          <div className={s.wrap}>
            <p className={s.kicker}>
              <span className={s.kickerDot} aria-hidden="true" />
              {POSITIONING.category} · India
            </p>
            <h1 id="hero-title" className={s.h1}>
              Hospitality software <span className={s.h1Soft}>for villas, resorts, boutique hotels, homestays and trip operators in India.</span>
            </h1>
            <div className={s.heroRow}>
              <p className={s.lede}>{POSITIONING.oneLine}</p>
              <div className={s.heroActions}>
                <a href="/book-demo" className={`${s.btn} ${s.btnSignal}`}>
                  Book a demo
                </a>
                <a href="#product" className={`${s.btn} ${s.btnGhost}`}>
                  See how it works
                </a>
              </div>
            </div>
            <ul className={s.factRow2} aria-label="What HAIP connects">
              <li>Replies from your own official WhatsApp number</li>
              <li>Calls recorded on Vobiz, Mcube or staff Android phones</li>
              <li>Razorpay payment links</li>
              <li>GST invoices numbered per financial year</li>
            </ul>
            <HeroDemo />
          </div>
        </section>

        {/* Product demonstration */}
        <section id="product" className={`${s.section} ${s.light}`} aria-labelledby="product-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <p className={s.label}>One stay, end to end</p>
              <h2 id="product-title" className={s.h2}>
                Rohan&apos;s booking, from the call to the last rupee
              </h2>
              <p className={s.sectionLede}>
                The same record moves through every screen: the call is read, the lead moves, the stay is prepared from
                photos, and the money lands in the books. {SAMPLE.label}.
              </p>
            </div>

            <div className={s.app}>
              <div className={s.appBar} aria-hidden="true">
                <span className={s.appDots}>
                  <i />
                  <i />
                  <i />
                </span>
                <span className={s.mono}>Sample workspace · {SAMPLE.property}, {SAMPLE.place}</span>
              </div>

              <div className={s.panels}>
                {/* Call + lead */}
                <article className={s.panel}>
                  <header className={s.panelHead}>
                    <IconPhone />
                    <h3>Call read and lead moved</h3>
                    <span className={s.stamp}>9:04 AM · 6 min 12 s</span>
                  </header>
                  <div className={s.stageTrack} aria-label="Lead stage: Sold">
                    {["Enquiry", "Talking", "Quote sent", "Sold"].map((st, i) => (
                      <span key={st} className={`${s.stage} ${i === 3 ? s.stageNow : s.stagePast}`}>
                        {st}
                      </span>
                    ))}
                  </div>
                  <div className={s.callBar} aria-hidden="true">
                    <span className={s.callMark} style={{ left: "11%" }} />
                    <span className={s.callMark} style={{ left: "51%" }} />
                    <span className={s.callMark} style={{ left: "94%" }} />
                  </div>
                  <ol className={s.moments}>
                    <li>
                      <span className={s.mono}>00:42</span>
                      <span>&ldquo;The 21st is my wife&apos;s birthday, can you arrange a cake?&rdquo;</span>
                      <span className={s.tag}>Add-on asked</span>
                    </li>
                    <li>
                      <span className={s.mono}>03:10</span>
                      <span>&ldquo;Is a cot possible for the little one?&rdquo;</span>
                      <span className={s.tag}>Request</span>
                    </li>
                    <li>
                      <span className={s.mono}>05:48</span>
                      <span>&ldquo;Okay, I&apos;ll pay the advance now.&rdquo;</span>
                      <span className={`${s.tag} ${s.tagSignal}`}>Commitment</span>
                    </li>
                  </ol>
                  <p className={s.summary}>
                    <span className={s.mono}>Summary</span> Dates and party confirmed; cake and a cot requested. Next: watch
                    for the advance. QA score 86 of 100.
                  </p>
                </article>

                {/* Booking + money */}
                <article className={s.panel}>
                  <header className={s.panelHead}>
                    <IconCalendar />
                    <h3>Booking and payments</h3>
                    <span className={s.stamp}>{SAMPLE.paidAt} · advance paid</span>
                  </header>
                  <div className={s.bookingTop}>
                    <div>
                      <p className={s.bigName}>{SAMPLE.guest}</p>
                      <p className={s.muted}>
                        {SAMPLE.property} · {SAMPLE.dates} · {SAMPLE.party}
                      </p>
                    </div>
                    <span className={s.pill}>Confirmed</span>
                  </div>
                  <table className={s.ledger}>
                    <caption className={s.srOnly}>Payment schedule for {SAMPLE.guest}</caption>
                    <thead>
                      <tr>
                        <th scope="col">Line</th>
                        <th scope="col">Status</th>
                        <th scope="col" className={s.num}>
                          Amount
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Advance, 50%</td>
                        <td>
                          <span className={s.okText}>Paid {SAMPLE.paidAt} · Razorpay</span>
                        </td>
                        <td className={s.num}>{inr(SAMPLE.advance)}</td>
                      </tr>
                      <tr>
                        <td>Balance</td>
                        <td>Due 13 Nov · reminder set</td>
                        <td className={s.num}>{inr(SAMPLE.balance)}</td>
                      </tr>
                      <tr className={s.ledgerMuted}>
                        <td>Security deposit</td>
                        <td>Refundable · never revenue</td>
                        <td className={s.num}>{inr(SAMPLE.deposit)}</td>
                      </tr>
                    </tbody>
                    <tfoot>
                      <tr>
                        <th scope="row" colSpan={2}>
                          Stay total, incl. GST
                        </th>
                        <td className={s.num}>{inr(SAMPLE.total)}</td>
                      </tr>
                    </tfoot>
                  </table>
                  <p className={s.summary}>
                    <span className={s.mono}>Then</span> Tax invoice {SAMPLE.invoice} made and sent on WhatsApp with the
                    receipt.
                  </p>
                </article>

                {/* Ops checklist */}
                <article className={s.panel}>
                  <header className={s.panelHead}>
                    <IconClipboard />
                    <h3>Ready to welcome</h3>
                    <span className={s.stamp}>20 Nov · arrival 2:00 PM</span>
                  </header>
                  <ul className={s.checks}>
                    <li>
                      <span className={s.okDot} aria-hidden="true">
                        <IconCheck />
                      </span>
                      <span>Pool</span>
                      <span className={s.checkFrom}>Photo 11:02 AM · chlorine 2.1 ppm, pH 7.4, in range</span>
                    </li>
                    <li>
                      <span className={s.okDot} aria-hidden="true">
                        <IconCheck />
                      </span>
                      <span>Bedrooms and linen</span>
                      <span className={s.checkFrom}>Photo 11:10 AM · cot set up in bedroom two</span>
                    </li>
                    <li>
                      <span className={s.okDot} aria-hidden="true">
                        <IconCheck />
                      </span>
                      <span>Gas and kitchen</span>
                      <span className={s.checkFrom}>Photo 11:16 AM</span>
                    </li>
                    <li>
                      <span className={s.okDot} aria-hidden="true">
                        <IconCheck />
                      </span>
                      <span>Guest details form</span>
                      <span className={s.checkFrom}>4 of 4 guests, IDs collected before arrival</span>
                    </li>
                    <li className={s.checkOpen}>
                      <span className={s.waitDot} aria-hidden="true" />
                      <span>AC and hot water</span>
                      <span className={s.checkFrom}>Waiting for the caretaker&apos;s photo · alert to whoever is on duty</span>
                    </li>
                  </ul>
                </article>

                {/* Invoice + P&L */}
                <article className={s.panel}>
                  <header className={s.panelHead}>
                    <IconReceipt />
                    <h3>Invoice and profit for this stay</h3>
                    <span className={s.stamp}>After check-out, 23 Nov</span>
                  </header>
                  <div className={s.invoice}>
                    <div className={s.invoiceHead}>
                      <span className={s.mono}>Tax invoice {SAMPLE.invoice}</span>
                      <span className={s.muted}>CGST + SGST, same state</span>
                    </div>
                    <dl className={s.invoiceRows}>
                      <div>
                        <dt>Taxable value</dt>
                        <dd>{inr(NET)}</dd>
                      </div>
                      <div>
                        <dt>CGST 9% + SGST 9%</dt>
                        <dd>
                          {inr(HALF_GST)} + {inr(HALF_GST)}
                        </dd>
                      </div>
                      <div className={s.rowTotal}>
                        <dt>Total</dt>
                        <dd>{inr(SAMPLE.total)}</dd>
                      </div>
                    </dl>
                  </div>
                  <dl className={s.pnl}>
                    <div>
                      <dt>Revenue, without GST</dt>
                      <dd>{inr(NET)}</dd>
                    </div>
                    <div>
                      <dt>Razorpay fee, estimated 2%</dt>
                      <dd>−{inr(GATEWAY)}</dd>
                    </div>
                    {BILLS.map((b) => (
                      <div key={b.name}>
                        <dt>{b.name}</dt>
                        <dd>−{inr(b.amount)}</dd>
                      </div>
                    ))}
                    <div className={s.rowTotal}>
                      <dt>Left from this stay</dt>
                      <dd>{inr(CONTRIBUTION)}</dd>
                    </div>
                  </dl>
                  <p className={s.summary}>
                    <span className={s.mono}>Deposit</span> {inr(SAMPLE.deposit)} returned on 23 Nov, kept out of revenue.
                  </p>
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* Pillars */}
        <section id="pillars" className={`${s.section} ${s.dark}`} aria-labelledby="pillars-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <p className={s.label}>Three jobs, one record</p>
              <h2 id="pillars-title" className={s.h2}>
                Growth, operations and finance on the same guest record
              </h2>
            </div>
            <ol className={s.thread} aria-label="The record every screen shares">
              {["Enquiry", "Conversation", "Booking", "Stay", "Revenue"].map((t, i, a) => (
                <li key={t}>
                  <span>{t}</span>
                  {i < a.length - 1 ? <IconArrow className={s.threadArrow} /> : null}
                </li>
              ))}
            </ol>
            <div className={s.pillars}>
              {PILLARS.map((p) => (
                <article key={p.key} className={s.pillar}>
                  <h3 className={s.h3}>{p.name}</h3>
                  <p className={s.pillarLine}>{p.line}</p>
                  <ul className={s.pillarPoints}>
                    {p.points.map((pt) => (
                      <li key={pt}>{pt}</li>
                    ))}
                  </ul>
                  <dl className={s.proof}>
                    {PILLAR_PROOF[p.key].map((x) => (
                      <div key={x.label}>
                        <dt>{x.label}</dt>
                        <dd>{x.value}</dd>
                      </div>
                    ))}
                  </dl>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Capabilities: a spec sheet */}
        <section id="capabilities" className={`${s.section} ${s.light}`} aria-labelledby="cap-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <p className={s.label}>Platform</p>
              <h2 id="cap-title" className={s.h2}>
                Everything HAIP does today
              </h2>
              <p className={s.sectionLede}>
                {CAPABILITIES.length} modules in one workspace. Each one is built today; what is partial or missing
                is listed under integrations.
              </p>
            </div>
            <div className={s.spec}>
              {GROUPS.map((g) => {
                const items = CAPABILITIES.filter((c) => c.pillar === g.key);
                return (
                  <div key={g.key} className={s.specGroup}>
                    <div className={s.specLabel}>
                      <h3 className={s.h3}>{g.name}</h3>
                      <p className={s.muted}>{g.line}</p>
                      <p className={s.mono}>{items.length} modules</p>
                    </div>
                    <ul className={s.specCells}>
                      {items.map((c) => (
                        <li key={c.name} className={s.specCell}>
                          <h4>{c.name}</h4>
                          <p>{c.line}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Use cases */}
        <section id="use-cases" className={`${s.section} ${s.paper2}`} aria-labelledby="uc-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <p className={s.label}>Solutions</p>
              <h2 id="uc-title" className={s.h2}>
                What HAIP does for each kind of property
              </h2>
              <p className={s.sectionLede}>The words, checklists and screens follow your business type. Names below are sample properties.</p>
            </div>
            <div className={s.cases}>
              {USE_CASES.map((u) => (
                <article key={u.segment} className={s.case}>
                  <header className={s.caseHead}>
                    <IconBed />
                    <h3 className={s.h3}>{u.segment}</h3>
                  </header>
                  <p className={s.mono}>unit: {u.unit}</p>
                  <p className={s.caseStory}>{u.story}</p>
                  <ul className={s.caseUses}>
                    {u.uses.map((x) => (
                      <li key={x}>
                        <IconCheck />
                        {x}
                      </li>
                    ))}
                  </ul>
                  {u.notYet ? <p className={s.notYet}>Not yet: {u.notYet}</p> : null}
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Integrations */}
        <section id="integrations" className={`${s.section} ${s.dark}`} aria-labelledby="int-title">
          <div className={s.wrap}>
            <div className={s.sectionHead}>
              <p className={s.label}>Integrations</p>
              <h2 id="int-title" className={s.h2}>
                The services HAIP connects to
              </h2>
              <p className={s.sectionLede}>Your own accounts, connected by you. Status as of December 2026.</p>
            </div>
            <div className={s.intGrid}>
              {INTEGRATION_GROUPS.map((g) => (
                <div key={g} className={s.intGroup}>
                  <h3 className={s.intGroupName}>{g}</h3>
                  <ul>
                    {INTEGRATIONS.filter((i) => i.group === g).map((i) => (
                      <li key={i.name} className={s.intRow}>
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
            <div className={s.notBuilt}>
              <h3 className={s.intGroupName}>Not built yet</h3>
              <ul>
                {NOT_BUILT.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Final call to action */}
        <section id="demo" className={`${s.section} ${s.light}`} aria-labelledby="demo-title">
          <div className={s.wrap}>
            <div className={s.demo}>
              <div>
                <h2 id="demo-title" className={s.h2}>
                  See HAIP on your own enquiries
                </h2>
                <p className={s.sectionLede}>
                  Walk through the inbox, a booking and the books with us, and bring the questions your team gets at
                  night.
                </p>
                <a href="/book-demo" className={`${s.btn} ${s.btnInk}`}>
                  Book a demo
                </a>
              </div>
              <ul className={s.trust} aria-label="Controls in every workspace">
                {TRUST.map((t) => (
                  <li key={t.name}>
                    <h3>{t.name}</h3>
                    <p>{t.line}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer className={`${s.footer} ${s.dark}`}>
        <div className={`${s.wrap} ${s.footerInner}`}>
          <div>
            <p className={s.wordmark}>
              <span className={s.wordmarkMark} aria-hidden="true" />
              HAIP
            </p>
            <p className={s.footerNote}>{POSITIONING.category} for {POSITIONING.buyer}.</p>
          </div>
          <nav aria-label="Footer" className={s.footerLinks}>
            <a href="#product">Product tour</a>
            <a href="#pillars">Growth, operations, finance</a>
            <a href="#capabilities">Capabilities</a>
            <a href="#use-cases">Solutions</a>
            <a href="#integrations">Integrations</a>
            <a href="/book-demo">Book a demo</a>
            <a href="/login">Sign in</a>
          </nav>
        </div>
        <div className={`${s.wrap} ${s.footerBase}`}>
          <p>Sample data on this page is made up: guests, properties and amounts.</p>
          <p>© HAIP 2026</p>
        </div>
      </footer>
    </div>
  );
}
