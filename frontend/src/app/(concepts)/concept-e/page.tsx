import type { ReactNode } from "react";
import {
  CAPABILITIES,
  INTEGRATIONS,
  inr,
  NAV,
  NOT_BUILT,
  PILLARS,
  POSITIONING,
  SAMPLE,
  TRUST,
  USE_CASES,
  type Pillar,
} from "../_shared/content";
import { CallOutcomes, Coverage, PnlStreams, Readiness } from "./Charts";
import Dashboard from "./Dashboard";
import { PERIOD, PROPERTIES } from "./data";
import { IconArrow, IconBuilding, IconClipboard, IconKey, IconMessage, IconRupee, IconShield, Mark } from "./icons";
import NavMenu from "./NavMenu";
import s from "./page.module.css";
import { PRODUCT_TABS } from "./Panels";
import ProductTabs from "./ProductTabs";

// Concept E: data-rich enterprise platform. Strict 12-column grid, IBM Plex, one teal data accent on cool greys.
const LINKS = NAV.map((n) => (n.label === "Pricing" ? { label: n.label, href: "/pricing" } : { label: n.label, href: n.href }));
const DEMO = { label: "Book a demo", href: "/book-demo" };
const SIGN_IN = { label: "Sign in", href: "/login" };

const PILLAR_ICON = { growth: <IconMessage />, operations: <IconClipboard />, finance: <IconRupee /> } as const;
const PILLAR_FIG: Record<Pillar["key"], ReactNode> = {
  growth: <CallOutcomes />,
  operations: <Readiness />,
  finance: <PnlStreams />,
};
const GROUPS: { key: Pillar["key"] | "all"; name: string }[] = [
  { key: "growth", name: "Growth" },
  { key: "operations", name: "Operations" },
  { key: "finance", name: "Finance" },
  { key: "all", name: "Across the business" },
];
const INT_GROUPS = ["Messaging", "Calls", "Payments", "Marketing", "Calendars", "Tools"];
const TOTAL = PROPERTIES.reduce(
  (a, p) => ({ enq: a.enq + p.enq, valid: a.valid + p.valid, book: a.book + p.book, value: a.value + p.value, cash: a.cash + p.cash, due: a.due + p.due }),
  { enq: 0, valid: 0, book: 0, value: 0, cash: 0, due: 0 },
);
const AUDIT = [
  { at: "9:12 AM", who: "System", what: `Payment ${inr(SAMPLE.advance)} recorded from Razorpay`, on: `Booking, ${SAMPLE.guest}` },
  { at: "9:13 AM", who: "System", what: `Invoice ${SAMPLE.invoice} issued`, on: SAMPLE.property },
  { at: "10:02 AM", who: "Owner", what: "Discount approval rule changed: above 10% needs the owner", on: "Quote settings" },
  { at: "10:31 AM", who: "Manager", what: "Guest phone number revealed, reason: callback", on: "Lead, Farah Khan" },
];

export default function ConceptE() {
  return (
    <div className={s.root}>
      <a href="#hero" className={s.skip}>
        Skip to content
      </a>
      <header className={s.header}>
        <div className={s.headerInner}>
          <a href="#hero" className={s.brand} aria-label="HAIP, back to top">
            <Mark />
            <span>HAIP</span>
          </a>
          <nav aria-label="Main" className={s.nav}>
            <ul>
              {LINKS.map((l) => (
                <li key={l.label}>
                  <a href={l.href}>{l.label}</a>
                </li>
              ))}
            </ul>
          </nav>
          <div className={s.headerActions}>
            <a href={SIGN_IN.href} className={s.signIn}>
              {SIGN_IN.label}
            </a>
            <a href={DEMO.href} className={s.btnPrimary}>
              {DEMO.label}
            </a>
          </div>
          <NavMenu links={LINKS} signIn={SIGN_IN} demo={DEMO} />
        </div>
      </header>

      <main>
        <section id="hero" className={s.hero} aria-labelledby="e-h1">
          <div className={s.wrap}>
            <div className={s.grid}>
              <div className={s.heroText}>
                <p className={s.lede}>{POSITIONING.category} · India</p>
                <h1 id="e-h1" className={s.h1}>
                  Hospitality software for villas, resorts, boutique hotels, homestays and trip operators in India
                </h1>
              </div>
              <div className={s.heroAside}>
                <p className={s.heroLine}>{POSITIONING.oneLine}</p>
                <div className={s.actions}>
                  <a href={DEMO.href} className={s.btnPrimary}>
                    {DEMO.label}
                  </a>
                  <a href="#product" className={s.btnSecondary}>
                    See how it works
                  </a>
                </div>
              </div>
            </div>
            <dl className={s.facts}>
              <div>
                <dt>Guest channels on one record</dt>
                <dd>WhatsApp, Instagram, Facebook lead forms, email and phone calls</dd>
              </div>
              <div>
                <dt>Payments</dt>
                <dd>Razorpay links sent on WhatsApp, matched when paid</dd>
              </div>
              <div>
                <dt>Invoices</dt>
                <dd>GST invoices and receipts, numbered per financial year</dd>
              </div>
              <div>
                <dt>Decisions</dt>
                <dd>Prices, discounts and refunds wait for your rules or your OK</dd>
              </div>
            </dl>
            <Dashboard />
          </div>
        </section>

        <section id="product" className={s.section} aria-labelledby="e-product">
          <div className={s.wrap}>
            <div className={s.secHead}>
              <h2 id="e-product" className={s.h2}>
                One booking, from enquiry to profit
              </h2>
              <p className={s.secLine}>
                Follow {SAMPLE.guest}&rsquo;s stay at {SAMPLE.property}, {SAMPLE.place}: {SAMPLE.dates}, {inr(SAMPLE.total)} with a
                50% advance of {inr(SAMPLE.advance)}. Every screen below is the same booking.
              </p>
              <p className={s.secMeta}>{SAMPLE.label}</p>
            </div>
            <ProductTabs tabs={PRODUCT_TABS} />
          </div>
        </section>

        <section id="pillars" className={`${s.section} ${s.sectionAlt}`} aria-labelledby="e-pillars">
          <div className={s.wrap}>
            <div className={s.secHead}>
              <h2 id="e-pillars" className={s.h2}>
                Growth, operations and finance in one workspace
              </h2>
              <p className={s.secLine}>
                Three parts of the business that usually live in three tools. Each has its own screens and reports; all of
                them read the same guest, booking and payment records.
              </p>
              <p className={s.secMeta}>Figures: sample workspace, {PERIOD}</p>
            </div>
            <div className={s.pillars}>
              {PILLARS.map((p) => (
                <article key={p.key} className={s.pillar}>
                  <div className={s.pillarHead}>
                    <span className={s.pillarIcon}>{PILLAR_ICON[p.key]}</span>
                    <h3 className={s.h3}>{p.name}</h3>
                  </div>
                  <p className={s.pillarLine}>{p.line}</p>
                  <ul className={s.points}>
                    {p.points.map((pt) => (
                      <li key={pt}>{pt}</li>
                    ))}
                  </ul>
                  <div className={s.pillarFig}>{PILLAR_FIG[p.key]}</div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="properties" className={s.section} aria-labelledby="e-properties">
          <div className={s.wrap}>
            <div className={s.secHead}>
              <h2 id="e-properties" className={s.h2}>
                Four properties, one owner view
              </h2>
              <p className={s.secLine}>
                Every number on the owner dashboard splits by property. Staff duties, alerts and profit and loss follow the
                same split.
              </p>
              <p className={s.secMeta}>
                {SAMPLE.label} · {PERIOD}
              </p>
            </div>
            <div className={s.grid}>
              <div className={s.propTableWrap}>
                <table className={s.propTable}>
                  <caption className={s.srOnly}>Results by property, {PERIOD}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Property</th>
                      <th scope="col">Enquiries</th>
                      <th scope="col">Valid leads</th>
                      <th scope="col">Bookings</th>
                      <th scope="col">Booked value</th>
                      <th scope="col">Cash received</th>
                      <th scope="col">Money due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {PROPERTIES.map((p) => (
                      <tr key={p.name}>
                        <th scope="row">
                          <span className={s.propName}>{p.name}</span>
                          <span className={s.propPlace}>
                            {p.place} · {p.unit}
                          </span>
                        </th>
                        <td>{p.enq}</td>
                        <td>{p.valid}</td>
                        <td>{p.book}</td>
                        <td>{inr(p.value)}</td>
                        <td>{inr(p.cash)}</td>
                        <td>{inr(p.due)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">All four</th>
                      <td>{TOTAL.enq}</td>
                      <td>{TOTAL.valid}</td>
                      <td>{TOTAL.book}</td>
                      <td>{inr(TOTAL.value)}</td>
                      <td>{inr(TOTAL.cash)}</td>
                      <td>{inr(TOTAL.due)}</td>
                    </tr>
                  </tfoot>
                </table>
                <ul className={s.propCards} aria-label={`Results by property, ${PERIOD}`}>
                  {PROPERTIES.map((p) => (
                    <li key={p.name}>
                      <span className={s.propName}>{p.name}</span>
                      <span className={s.propPlace}>
                        {p.place} · {p.unit}
                      </span>
                      <dl>
                        <div>
                          <dt>Enquiries</dt>
                          <dd>{p.enq}</dd>
                        </div>
                        <div>
                          <dt>Bookings</dt>
                          <dd>{p.book}</dd>
                        </div>
                        <div>
                          <dt>Booked value</dt>
                          <dd>{inr(p.value)}</dd>
                        </div>
                      </dl>
                    </li>
                  ))}
                </ul>
              </div>
              <div className={s.coverage}>
                <Coverage />
              </div>
              <div className={s.ask}>
                <p className={s.askLabel}>Ask HAIP</p>
                <p className={s.askQ}>Which source brought the most valid leads in the first half of November?</p>
                <p className={s.askA}>
                  WhatsApp: 58 of the 138 valid leads from Nov 1 to 15. Calls came next with 31, then Instagram with 29.
                </p>
                <p className={s.askSource}>
                  <span>Source</span> Enquiries and your valid-lead rules · {PERIOD} · counted by HAIP, not estimated
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id="capabilities" className={`${s.section} ${s.sectionAlt}`} aria-labelledby="e-capabilities">
          <div className={s.wrap}>
            <div className={s.secHead}>
              <h2 id="e-capabilities" className={s.h2}>
                Platform capabilities
              </h2>
              <p className={s.secLine}>
                {CAPABILITIES.length} parts of one product, grouped by where they sit in the business. All of them are built
                today.
              </p>
            </div>
            <div className={s.capGroups}>
              {GROUPS.map((g) => {
                const items = CAPABILITIES.filter((c) => c.pillar === g.key);
                return (
                  <div key={g.key} className={s.capGroup}>
                    <div className={s.capGroupHead}>
                      <h3 className={s.h3}>{g.name}</h3>
                      <span className={s.capCount}>{items.length}</span>
                    </div>
                    <ul className={s.capList}>
                      {items.map((c) => (
                        <li key={c.name}>
                          <span className={s.capName}>{c.name}</span>
                          <span className={s.capLine}>{c.line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section id="use-cases" className={s.section} aria-labelledby="e-use-cases">
          <div className={s.wrap}>
            <div className={s.secHead}>
              <h2 id="e-use-cases" className={s.h2}>
                Hospitality use cases
              </h2>
              <p className={s.secLine}>
                HAIP sets itself up for the kind of business you run: the words, the checklists and the screens change with
                the unit you rent.
              </p>
            </div>
            <div className={s.cases}>
              {USE_CASES.map((u) => (
                <article key={u.segment} className={s.case}>
                  <div className={s.caseHead}>
                    <IconBuilding className={s.caseIcon} />
                    <h3 className={s.h3}>{u.segment}</h3>
                  </div>
                  <p className={s.caseUnit}>Unit: {u.unit}</p>
                  <p className={s.caseStory}>{u.story}</p>
                  <ul className={s.caseUses}>
                    {u.uses.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                  {u.notYet ? <p className={s.notYet}>Not yet: {u.notYet}</p> : null}
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="integrations" className={`${s.section} ${s.sectionAlt}`} aria-labelledby="e-integrations">
          <div className={s.wrap}>
            <div className={s.secHead}>
              <h2 id="e-integrations" className={s.h2}>
                Integrations
              </h2>
              <p className={s.secLine}>What HAIP connects to today, and what each connection does. Partial means partial.</p>
            </div>
            <div className={s.intGrid}>
              {INT_GROUPS.map((g) => (
                <div key={g} className={s.intGroup}>
                  <h3 className={s.intHead}>{g}</h3>
                  <ul className={s.intList}>
                    {INTEGRATIONS.filter((i) => i.group === g).map((i) => (
                      <li key={i.name}>
                        <span className={s.intTop}>
                          <span className={s.intName}>{i.name}</span>
                          <span className={i.status === "live" ? s.statusLive : s.statusPartial}>
                            {i.status === "live" ? "Live" : "Partial"}
                          </span>
                        </span>
                        <span className={s.intDoes}>{i.does}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <div className={s.notBuilt}>
                <h3 className={s.intHead}>Not built yet</h3>
                <ul>
                  {NOT_BUILT.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section id="trust" className={s.section} aria-labelledby="e-trust">
          <div className={s.wrap}>
            <div className={s.secHead}>
              <h2 id="e-trust" className={s.h2}>
                Controls for a team, not just one login
              </h2>
              <p className={s.secLine}>Roles, sign-in, records of who did what, and the guest&rsquo;s data rights under DPDP.</p>
            </div>
            <div className={s.grid}>
              <ul className={s.trustList}>
                {TRUST.map((t, i) => (
                  <li key={t.name}>
                    <span className={s.trustIcon}>{i === 1 ? <IconKey /> : <IconShield />}</span>
                    <span className={s.trustName}>{t.name}</span>
                    <span className={s.trustLine}>{t.line}</span>
                  </li>
                ))}
              </ul>
              <div className={s.audit}>
                <div className={s.auditHead}>
                  <span className={s.auditTitle}>Audit trail</span>
                  <span className={s.auditMeta}>Nov 5 · {SAMPLE.label}</span>
                </div>
                <table className={s.auditTable}>
                  <caption className={s.srOnly}>Sample audit trail entries</caption>
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">By</th>
                      <th scope="col">What changed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {AUDIT.map((a) => (
                      <tr key={a.at}>
                        <td className={s.mono}>{a.at}</td>
                        <td>{a.who}</td>
                        <td>
                          {a.what}
                          <span className={s.auditOn}>{a.on}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <section id="demo" className={s.cta} aria-labelledby="e-demo">
          <div className={s.wrap}>
            <div className={s.grid}>
              <div className={s.ctaText}>
                <h2 id="e-demo" className={s.ctaH2}>
                  A demo on your own enquiries and stays
                </h2>
                <p>
                  We walk through the inbox, a booking, the ops checklist and the books with your property type and your
                  channels, and show what is built and what is not.
                </p>
              </div>
              <div className={s.ctaActions}>
                <a href={DEMO.href} className={s.btnLight}>
                  {DEMO.label}
                  <IconArrow />
                </a>
                <a href={SIGN_IN.href} className={s.ctaSignIn}>
                  Sign in to your workspace
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <div className={s.wrap}>
          <div className={s.footGrid}>
            <div className={s.footBrand}>
              <span className={s.brand}>
                <Mark />
                <span>HAIP</span>
              </span>
              <p>Hospitality software for India.</p>
            </div>
            <nav aria-label="Footer" className={s.footNav}>
              <ul>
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
                  <a href="#use-cases">Use cases</a>
                </li>
                <li>
                  <a href="#integrations">Integrations</a>
                </li>
                <li>
                  <a href="#trust">Controls</a>
                </li>
                <li>
                  <a href={DEMO.href}>Book a demo</a>
                </li>
                <li>
                  <a href={SIGN_IN.href}>Sign in</a>
                </li>
              </ul>
            </nav>
          </div>
          <div className={s.footBottom}>
            <p>Sample data on this page is made up: the properties, guests and figures are not real.</p>
            <p>© HAIP 2026</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
