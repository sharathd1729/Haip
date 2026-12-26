// Concept D: editorial and creative technology. A magazine about running a hospitality business, with the product as
// its subject. One sample booking is the cover story; the rest of the issue is departments, an index and listings.
import Link from "next/link";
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
  type Integration,
} from "../_shared/content";
import {
  ApartmentDrawing,
  ArrowIcon,
  CaravanDrawing,
  ClipboardIcon,
  FarmDrawing,
  HotelDrawing,
  MailIcon,
  MessageIcon,
  MultiDrawing,
  PhoneIcon,
  VillaDrawing,
} from "./drawings";
import Masthead from "./Masthead";
import ProductStory from "./ProductStory";
import { FIGURES } from "./mocks";
import p from "./page.module.css";

const DRAWINGS = [VillaDrawing, HotelDrawing, FarmDrawing, ApartmentDrawing, CaravanDrawing, MultiDrawing];

const PILLAR_FIGURE: Record<string, { figure: string; caption: string }> = {
  growth: { figure: SAMPLE.replyAt, caption: "Reply drafted, a minute after the enquiry" },
  operations: { figure: "6 of 7", caption: "Checks done from the caretaker's photos" },
  finance: { figure: SAMPLE.invoice, caption: "Invoice numbered for the financial year" },
};

const CAP_GROUPS: { key: Capability["pillar"]; name: string; line: string }[] = [
  { key: "growth", name: "Growth", line: "Winning the guest" },
  { key: "operations", name: "Operations", line: "Running the stay" },
  { key: "finance", name: "Finance", line: "Keeping the books" },
  { key: "all", name: "Across the business", line: "For the owner" },
];

const INTEGRATION_GROUPS = Array.from(new Set(INTEGRATIONS.map((i) => i.group)));

function Status({ i }: { i: Integration }) {
  return i.status === "live" ? (
    <span className={p.live}>Live</span>
  ) : (
    <span className={p.partial}>Partial</span>
  );
}

export default function ConceptD() {
  return (
    <div className={p.page}>
      <a href="#product" className={p.skip}>
        Skip to the product
      </a>
      <Masthead />

      <main>
        {/* ---------- Hero: the cover ---------- */}
        <section id="hero" className={p.hero} aria-labelledby="cd-h1">
          <div className={p.wrap}>
            <p className={p.dateline}>
              <span>In this issue</span> One enquiry at {SAMPLE.enquiryAt}, followed from the first message to the books.
            </p>

            <div className={p.heroGrid}>
              <h1 id="cd-h1" className={p.h1}>
                Hospitality software for villas, resorts, boutique hotels, homestays and trip operators{" "}
                <em>in India</em>
              </h1>

              <aside className={p.fact} aria-label="The fact">
                <p className={p.factFigure}>Five channels, one guest record.</p>
                <ul className={p.factList}>
                  <li>
                    <MessageIcon /> WhatsApp
                  </li>
                  <li>
                    <MessageIcon /> Instagram
                  </li>
                  <li>
                    <ClipboardIcon /> Facebook lead forms
                  </li>
                  <li>
                    <MailIcon /> Email
                  </li>
                  <li>
                    <PhoneIcon /> Phone calls
                  </li>
                </ul>
              </aside>

              <div className={p.deck}>
                <p>{POSITIONING.oneLine}</p>
                <div className={p.actions}>
                  <Link href="/book-demo" className={p.btn}>
                    Book a demo
                  </Link>
                  <a href="#product" className={p.textLink}>
                    See how it works <ArrowIcon />
                  </a>
                </div>
              </div>

              {/* Cover image: drawn, not photographed. The draft card crosses into the dark product section. */}
              <div className={p.cover} aria-hidden="true">
                <VillaDrawing className={p.coverDrawing} />
                <p className={p.coverTime}>
                  11:40<span>PM</span>
                </p>
                <div className={p.coverMsg}>
                  <span className={p.coverWho}>{SAMPLE.guest} · WhatsApp</span>
                  Is {SAMPLE.property} free from {SAMPLE.dates}? We are {SAMPLE.party}.
                </div>
                <div className={p.coverDraft}>
                  <span className={p.coverWho}>Draft reply · {SAMPLE.replyAt}</span>
                  {SAMPLE.property} is free for those dates. The quote with a payment link follows in the morning.
                  <span className={p.coverWait}>Waiting for your OK</span>
                </div>
                <span className={p.coverSample}>{SAMPLE.label}</span>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Product: the cover story ---------- */}
        <section id="product" className={p.product} aria-labelledby="cd-product-h">
          <div className={p.wrap}>
            <div className={p.productHead}>
              <h2 id="cd-product-h" className={p.h2Light}>
                One booking, from the first message to the books
              </h2>
              <p className={p.productIntro}>
                Follow a sample stay through HAIP: {SAMPLE.guest}, {SAMPLE.property} in {SAMPLE.place}, {SAMPLE.dates},{" "}
                {inr(SAMPLE.total)} with a 50% advance of {inr(SAMPLE.advance)}. Choose a moment on the line.
                <span className={p.sampleNote}>{SAMPLE.label}: names and figures are made up.</span>
              </p>
            </div>
            <ProductStory />
          </div>
        </section>

        {/* ---------- Pull quote band, made of product facts ---------- */}
        <section className={p.quoteBand} aria-label="How HAIP treats a deposit">
          <div className={`${p.wrap} ${p.bandGrid}`}>
            <figure className={p.pull}>
              <blockquote>
                <p>
                  The {inr(SAMPLE.deposit)} deposit is held, returned or deducted with a reason. It is never counted as
                  revenue.
                </p>
              </blockquote>
              <figcaption>
                From the sample booking: revenue {inr(FIGURES.TAXABLE)} after GST, result {inr(FIGURES.RESULT)}, deposit
                kept apart.
              </figcaption>
            </figure>
            <table className={p.ledger}>
              <caption>The deposit on the sample booking</caption>
              <tbody>
                <tr>
                  <th scope="row">Taken at check-in, 20 Nov</th>
                  <td>{inr(SAMPLE.deposit)}</td>
                </tr>
                <tr>
                  <th scope="row">Returned after inspection, 23 Nov</th>
                  <td>{inr(SAMPLE.deposit)}</td>
                </tr>
                <tr>
                  <th scope="row">Counted as revenue</th>
                  <td>{inr(0)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* ---------- Pillars: three departments ---------- */}
        <section id="pillars" className={p.pillars} aria-labelledby="cd-pillars-h">
          <div className={p.wrap}>
            <div className={p.sectionHead}>
              <h2 id="cd-pillars-h" className={p.h2}>
                Growth, operations and finance in one system
              </h2>
              <p className={p.lede}>
                Three departments of the same business, sharing one guest, one booking and one set of books.
              </p>
            </div>
            <div className={p.pillarGrid}>
              {PILLARS.map((pl) => (
                <article key={pl.key} className={`${p.pillar} ${p[`pillar_${pl.key}`]}`}>
                  <p className={p.pillarFigure} aria-hidden="true">
                    {PILLAR_FIGURE[pl.key].figure}
                  </p>
                  <p className={p.pillarCaption}>{PILLAR_FIGURE[pl.key].caption}</p>
                  <h3 className={p.pillarName}>{pl.name}</h3>
                  <p className={p.pillarLine}>{pl.line}</p>
                  <ul className={p.pillarPoints}>
                    {pl.points.map((pt) => (
                      <li key={pt}>{pt}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>

            <figure className={p.pullInline}>
              <blockquote>
                <p>A price, a discount or a refund waits for your rules or your OK.</p>
              </blockquote>
              <figcaption>How HAIP&rsquo;s AI is set up: it drafts and proposes, a person decides.</figcaption>
            </figure>
          </div>
        </section>

        {/* ---------- Capabilities: the index ---------- */}
        <section id="capabilities" className={p.index} aria-labelledby="cd-cap-h">
          <div className={p.wrap}>
            <div className={p.sectionHead}>
              <h2 id="cd-cap-h" className={p.h2}>
                Capabilities, by department
              </h2>
              <p className={p.lede}>Everything HAIP does today, listed like the contents page of an issue.</p>
            </div>
            {CAP_GROUPS.map((g) => {
              const items = CAPABILITIES.filter((c) => c.pillar === g.key);
              return (
                <div key={g.key} className={p.indexGroup}>
                  <div className={p.indexLabel}>
                    <h3>{g.name}</h3>
                    <p>
                      {g.line} · {items.length}
                    </p>
                  </div>
                  <ul className={p.indexList}>
                    {items.map((c) => (
                      <li key={c.name}>
                        <h4>{c.name}</h4>
                        <p>{c.line}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>

        {/* ---------- Use cases: features ---------- */}
        <section id="use-cases" className={p.cases} aria-labelledby="cd-cases-h">
          <div className={p.wrap}>
            <div className={p.sectionHead}>
              <h2 id="cd-cases-h" className={p.h2}>
                Six kinds of hospitality business
              </h2>
              <p className={p.lede}>
                What HAIP does for each, and only that. The places named here are made-up examples.
              </p>
            </div>
            <div className={p.caseGrid}>
              {USE_CASES.map((u, i) => {
                const Drawing = DRAWINGS[i % DRAWINGS.length];
                return (
                  <article key={u.segment} className={`${p.case} ${p[`case_${i}`]}`}>
                    <Drawing className={p.caseDrawing} />
                    <h3 className={p.caseName}>{u.segment}</h3>
                    <p className={p.caseStory}>{u.story}</p>
                    <ul className={p.caseUses}>
                      {u.uses.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                    {u.notYet ? (
                      <p className={p.notYet}>
                        <strong>Not yet:</strong> {u.notYet}
                      </p>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* ---------- Integrations: listings ---------- */}
        <section id="integrations" className={p.listings} aria-labelledby="cd-int-h">
          <div className={p.wrap}>
            <div className={p.sectionHead}>
              <h2 id="cd-int-h" className={p.h2Light}>
                Integrations, and what is not built
              </h2>
              <p className={p.ledeLight}>
                Named in words, with their real status. HAIP connects to your own accounts on each.
              </p>
            </div>
            <div className={p.listGrid}>
              {INTEGRATION_GROUPS.map((g) => (
                <div key={g} className={p.listGroup}>
                  <h3>{g}</h3>
                  <ul>
                    {INTEGRATIONS.filter((i) => i.group === g).map((i) => (
                      <li key={i.name}>
                        <div className={p.listTop}>
                          <span className={p.listName}>{i.name}</span>
                          <Status i={i} />
                        </div>
                        <p>{i.does}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className={p.notBuilt}>
              <h3>Not built yet</h3>
              <ul>
                {NOT_BUILT.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* ---------- Trust: the fine print ---------- */}
        <section id="trust" className={p.fine} aria-labelledby="cd-fine-h">
          <div className={p.wrap}>
            <h2 id="cd-fine-h" className={p.h2Small}>
              The fine print
            </h2>
            <ul className={p.fineList}>
              {TRUST.map((t) => (
                <li key={t.name}>
                  <h3>{t.name}</h3>
                  <p>{t.line}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ---------- Final CTA ---------- */}
        <section id="demo" className={p.demo} aria-labelledby="cd-demo-h">
          <div className={p.wrap}>
            <div className={p.demoGrid}>
              <h2 id="cd-demo-h" className={p.demoH}>
                A demo of HAIP, on a stay like yours
              </h2>
              <div className={p.demoSide}>
                <p>
                  We show HAIP on an enquiry like yours, from the first message to the invoice, the way{" "}
                  {SAMPLE.guest}&rsquo;s stay went above.
                </p>
                <Link href="/book-demo" className={p.btnLight}>
                  Book a demo
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className={p.footer}>
        <div className={p.wrap}>
          <p className={p.footWord} aria-hidden="true">
            HAIP
          </p>
          <div className={p.footGrid}>
            <nav aria-label="Footer">
              <h2 className={p.footH}>On this page</h2>
              <ul>
                <li>
                  <a href="#product">The product</a>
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
                  <a href="#demo">Book a demo</a>
                </li>
              </ul>
            </nav>
            <div>
              <h2 className={p.footH}>HAIP</h2>
              <ul>
                <li>
                  <Link href="/login">Sign in</Link>
                </li>
                <li>
                  <Link href="/book-demo">Book a demo</Link>
                </li>
              </ul>
            </div>
            <div className={p.footNote}>
              <p>Sample data on this page is made up: the guest, the villa and every figure in the screens.</p>
              <p>© HAIP 2026</p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
