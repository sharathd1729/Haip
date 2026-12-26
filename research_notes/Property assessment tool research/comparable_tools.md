# Comparable "what could my property earn" and hospitality feasibility tools (researched 14 Dec 2026)

Scope note: no accounts were created and no forms were submitted. Gated parts are described only from public pages, help articles, reviews and press. Several vendor sites (AirDNA, Rabbu) refused automated fetches (HTTP 403), so their descriptions come from their search snippets, third-party guides and press coverage; this is flagged where it matters.

## 1. Short-term rental earnings estimators (AirDNA, PriceLabs, Airbnb, Mashvisor, Rabbu, AirROI, Hostaway, Vrbo, Vacasa, Evolve)

### Takeaway
The common pattern is: 2-4 inputs (address + bedrooms, sometimes bathrooms/guests), a free top-line annual revenue + ADR + occupancy, and the comparables, monthly seasonality and adjustable comp sets held back behind a paid tier or account. Only a few tools show uncertainty honestly (AirROI's 25th/50th/75th/90th percentiles; AirDNA's monthly ranges, which are paid); most show one number with a light disclaimer, and almost all report GROSS revenue on full (365-night) availability. Property-management companies (Vacasa, Evolve) use the estimate as a sales hook: a custom estimate comes from a person on a call.

### Cited Findings

**AirDNA Rentalizer (deepest coverage)**
- AirDNA's own calculator page (search snippet; the page refused a direct fetch) says Rentalizer estimates short-term rental potential for any global address free, "no credit card required" — [AirDNA calculator page](https://www.airdna.co/airbnb-calculator)
- Inputs: an address (street, zip, city, region or country; a specific address gives better results), plus bedrooms, bathrooms and guests; a separate financial calculator takes a purchase price and lets the user adjust operating expenses (management fee, lodging tax, property tax, cleaning) and startup costs — [Your.Rentals guide to Rentalizer](https://your.rentals/blog/airdna-rentalizer/)
- Free outputs: annual revenue, ADR and occupancy; these include cleaning fees and assume 365 days of availability; a free account is required; free use is capped at 50 searches per month — [Your.Rentals guide](https://your.rentals/blog/airdna-rentalizer/) (guide references 2023 pricing; date of its core content uncertain)
- Gated behind the paid tier: comparables, the Seasonal Revenue Forecast (monthly breakdown, which shows a revenue RANGE per month on hover) and Rentalizer Estimate History; tiers quoted as Free / Basic ($15) / Pro ($50), billing period not stated — [Your.Rentals guide](https://your.rentals/blog/airdna-rentalizer/)
- Method: comparables matched mainly on bedroom and bathroom counts; usually the top 12 comps drive the projection; each comp shows "Revenue" (last 12 months on days available) and "Revenue Potential" (365 days, seasonality-adjusted); data from Airbnb, Vrbo/HomeAway plus channel managers, property managers and user uploads, refreshed monthly; AirDNA claims 97.5% accuracy for active STRs and 96.2% for earned revenue (vendor claim, not verified) — [Your.Rentals guide](https://your.rentals/blog/airdna-rentalizer/)
- Recent change: AirDNA relaunched Rentalizer on 21 May 2025 (press release); coverage says users can see what drives a projection, tweak inputs, and that it added custom comps, a confidence score and filters by property type and price bracket; it keeps 12-month projections of revenue, occupancy, ADR and seasonality — [AirDNA press release (via search)](https://www.airdna.co/press/rentalizer-update-launch); [ShortTermRentalz](https://shorttermrentalz.com/news/technology-news/airdna-launches-rentalizer/)
- 2026: AirDNA added a "Rentalizer Agent" (an AI research agent inside Rentalizer) that returns comps with similarity scores, revenue projections, guest insights, market analysis and regulation risk in one report; it covers US addresses — [AirDNA blog (via search)](https://www.airdna.co/blog/rentalizer-agent)
- AirDNA moved into dynamic pricing in Sept 2026 (Skift headline: "AirDNA enters revenue management market with host dynamic pricing tool") — [Skift](https://skift.com/2026/09/01/airdna-enters-revenue-management-market-with-host-dynamic-pricing-tool-exclusive/)

**PriceLabs Revenue Estimator (free) and Revenue Estimator Pro (paid)**
- Free inputs: a location/address, a currency, and bedroom count (studio to 5); outputs: projected revenue, ADR and occupancy "in seconds" — [PriceLabs Revenue Estimator](https://hello.pricelabs.co/revenue-estimator); [PriceLabs free tools page, updated 9 Nov 2026](https://hello.pricelabs.co/blog/free-tools-by-pricelabs/)
- A search summary of PriceLabs pages says the free version needs no email or sign-in and shows an ADR range, occupancy and the number of similar listings in the radius; the pages fetched directly did not confirm the "range" or "no sign-in" details — [PriceLabs (search summary)](https://hello.pricelabs.co/calculate-revenue-estimate/)
- Pro: estimates from nearby listings weighted to the most similar, an adjustable comp set (location, amenities, features, performance, review score), neighbourhood map, seasonality and local demand, a full-time (long-term) rental scenario, PDF/CSV export, saved dashboard; accounts with a Dynamic Pricing listing get 2 free estimates, then "$2.50 each, plus applicable taxes" — [PriceLabs free tools page](https://hello.pricelabs.co/blog/free-tools-by-pricelabs/)
- Free market dashboard: one free dashboard once a listing is added to Dynamic Pricing ("no credit card required"); data = "publicly available Airbnb and Vrbo data that is updated daily" — [PriceLabs free tools page](https://hello.pricelabs.co/blog/free-tools-by-pricelabs/)
- The Revenue Estimator page itself carries no explicit accuracy disclaimer and no ranges/percentiles in the fetched text — [PriceLabs Revenue Estimator](https://hello.pricelabs.co/revenue-estimator)

**Airbnb "Airbnb your home" earnings estimate (India version exists)**
- India help article "How we estimate your earning potential": Airbnb estimates average nightly earnings and multiplies by the number of nights the host says they will host; uses the past 12 months of booking data for similar listings; with a specific address it uses the closest listings, with only an area it uses "the top 50% of similar listings there, ranked by earnings"; nightly earnings = host price minus the Airbnb host service fee; taxes and hosting expenses are NOT subtracted — [Airbnb India Help 4145](https://www.airbnb.co.in/help/article/4145)
- It also shows average nights booked per month "assuming places are available on Airbnb every night of the month" — [Airbnb India Help 4145](https://www.airbnb.co.in/help/article/4145)
- Disclaimers: actual earnings depend on availability, pricing and demand; local laws may limit hosting; "These earning estimates are not an appraisal or estimate of property value" — [Airbnb India Help 4145](https://www.airbnb.co.in/help/article/4145)
- The India page (airbnb.co.in/host/homes) shows a nights slider ("How many nights?") and a per-night figure (rendered by JavaScript, not visible to the fetch), a "Learn how we estimate earnings" link, "Get started" (to become a host) and "Let's talk" (form for tips from Airbnb specialists); no contact details are asked to see the estimate — [Airbnb India host page](https://www.airbnb.co.in/host/homes)

**AirROI (free AirDNA alternative, useful as an "honest range" example)**
- Inputs: address, bedrooms, bathrooms, guests only; the page states the model does not know finish quality, photos, views, amenities or nights the owner will block, and tells users to adjust the range for those — [AirROI methodology](https://www.airroi.com/calculator/methodology)
- Output is a RANGE: 25th, 50th, 75th and 90th percentiles of annual gross revenue, with revenue per booked night and occupancy at the same percentiles; recommends planning around the median; up to 50 comps within 2 miles shown free, no signup, 190+ countries — [AirROI methodology](https://www.airroi.com/calculator/methodology); [AirROI alternative page](https://www.airroi.com/calculator/airdna-rentalizer-alternative)
- Says a new listing typically starts below the median and grows as reviews build (20+ review listings earned about twice as much in its Nashville example), and counts blocked nights as unbooked rather than assuming 365 open nights — [AirROI methodology](https://www.airroi.com/calculator/methodology)

**Rabbu**
- Free: address + bedroom count; returns a revenue estimate and shows nearby Airbnb comps that the user can include or exclude; figures are gross (exclude cleaning fees, Airbnb fees, other service fees, management fees); "verified historical income data from actual Airbnb listings"; Rabbu is a US marketplace that earns when a deal is done — [Rabbu (search summary of rabbu.com pages)](https://rabbu.com/airbnb-calculator); [BNBCalc review of Rabbu (competitor)](https://www.bnbcalc.com/it/reviews/rabbu-review-2026)
- No evidence found of an emailed report; the only email capture seen was a newsletter of STR-ready homes — [search summary](https://rabbu.com/airbnb-calculator)

**Mashvisor**
- Paid investor tool; sources conflict on a free trial (BNBCalc says none; Mashvisor's Trustpilot reply and a BiggerPockets listing cite a 7-day trial); no published accuracy figure; Trustpilot complaints about being charged after trials — [BNBCalc Mashvisor review (competitor)](https://www.bnbcalc.com/reviews/mashvisor-review-2026); [Trustpilot](https://uk.trustpilot.com/review/www.mashvisor.com?page=5); [Awning review](https://awning.com/post/mashvisor-review)

**Hostaway, Vrbo, Vacasa, Evolve (PMS / manager calculators)**
- Hostaway: its live free tool is a fee calculator (what the guest pays vs what the host keeps, compared across Airbnb, Vrbo and Booking.com); a "Short-Term Rental Income Calculator" by city, property type and bedrooms is listed as "Coming soon" — [Hostaway tools](https://www.hostaway.com/tools/airbnb-fee-calculator/)
- Vrbo: no official Vrbo earnings estimator was found; third-party Vrbo calculators compute nightly rate × occupied nights × (1 − commission) − operating costs — [EveryCalculators Vrbo calculator](https://everycalculators.com/vrbo-income-calculator.html); [Airbtics](https://airbtics.com/vrbo-calculator/)
- Vacasa: offers a free, custom yearly income estimate tailored to location, size and amenities, given by a local Homeowner Consultant by phone or email; its proposal carries a gross range (from comparable properties) and a net figure — [Vacasa estimator page (via search)](https://www.vacasa.com/vacation-rental-estimator/); [Awning on Vacasa contracts](https://awning.com/post/vacasa-owner-contract)
- Evolve: public calculator is DIY (owner types nightly rate and nights booked); owner path = "schedule a call with one of our vacation rental advisors to see if you qualify"; claims owners earn 18% more than the market average (company claim) — [Evolve income calculator blog](https://evolve.com/blog/homeowner-tips/vacation-rental-income-calculator); [Evolve owner page](https://evolve.com/owner)

### Comparison table (STR tools)
| Tool | Inputs | Free output | Gated (behind what) | Uncertainty shown | Follow-up |
|---|---|---|---|---|---|
| AirDNA Rentalizer | address, beds, baths, guests (+ costs in financial calc) | annual revenue, ADR, occupancy (free account, 50/month) | comps, monthly forecast, estimate history (paid tier) | monthly ranges (paid); confidence score added 2025 | account/paid upsell |
| PriceLabs | address, currency, bedrooms | revenue, ADR, occupancy | adjustable comps, map, seasonality, export ($2.50/estimate after 2 free) | not shown on free page (range unconfirmed) | trial / pricing-tool upsell |
| Airbnb | address or area, place details, nights slider | per-night / per-period earnings | nothing (it's a host-signup hook) | none; "top 50%" when only an area is given | "Get started", "Let's talk" |
| AirROI | address, beds, baths, guests | P25/P50/P75/P90 range + 50 comps | nothing (API is paid) | percentile range | none |
| Rabbu | address, bedrooms | estimate + editable comps | not found | not found | marketplace (US) |
| Vacasa / Evolve | via a person | custom estimate by consultant | the estimate itself (behind a call) | gross range + net (Vacasa) | phone / email consultant |
Sources: as cited in the bullets above.

### Inferences
- The industry norm is "top-line number free, the WHY (comps, seasonality, assumptions you can change) paid or behind a person". For a lead tool, the gated part should be the detail and the human help, not the headline.
- Most tools over-state by construction: gross revenue, cleaning fees included, 365 open nights, comps drawn from established listings. A tool that shows net, a ramp-up year and a percentile range would stand apart, and AirROI shows this is feasible as a public free product.
- Manager-company tools (Vacasa, Evolve, Airbnb's "Let's talk") are closest to a lead-gen use case: the estimate exists to start a conversation.

### Gaps
- AirDNA's and Rabbu's own pages blocked direct fetching; current (Dec 2026) Rentalizer free limits and tier prices could not be confirmed first-hand; the $15/$50 prices come from a guide referencing 2023.
- Whether PriceLabs' free estimator shows a range/percentiles and whether it asks for email could not be confirmed from the page text.
- Airbnb India's estimator inputs beyond the nights slider (location, property type, guests) render by JavaScript and could not be read.
- Vrbo's own owner page (vrbo.com/lyp) was not fetched; no official Vrbo estimator confirmed.
- Mashvisor's exact inputs and current pricing were not confirmed.

## 2. Indian villa managers, homestay platforms and budget-hotel chains (StayVista, Elivaas, Lohono/Isprava, SaffronStays, Vista Rooms, Treebo, OYO, FabHotels)

### Takeaway
None of the Indian villa managers found has a self-serve earnings calculator. Their owner pages are short pitches ("higher revenue, low maintenance", traveller counts, number of homes) ending in a callback form (name + phone) or an email address; numbers are given in a conversation. Budget-hotel chains sell a contract model (franchise fee ~20%, revenue share, or historically OYO's minimum guarantee), and the guarantee model drew public owner complaints.

### Cited Findings
- **StayVista**: "List Your Property With Us" section promises "Higher revenue, low maintenance", dynamic pricing, design upgrades and a dedicated sales manager, access to "8L+ verified travellers", "80% of bookings come directly"; "Hassle-free, end-to-end management" (onboarding, staff training, marketing, F&B); no earnings guarantee, no calculator; CTA = Contact Us / "Request Callback" / phone number — [StayVista homepage](https://stayvista.com/)
- StayVista contact page: "Got a great property? Let's list it!" → partnerships@stayvista.com — [StayVista contact (via search)](https://www.stayvista.com/contact-us)
- **Elivaas**: homepage "PARTNER WITH US": "Let Your Second Home Welcome the World", "Tailored earnings, zero hassle", "Fully managed by experts", "Trusted by 350+ homeowners"; no calculator on the homepage; "Learn More" goes to elivaas.com/explore/partner (not read) — [Elivaas homepage](https://www.elivaas.com/)
- Elivaas runs a separate Homeowner app with real-time bookings, reviews and maintenance — [Inc42 / YourStory funding coverage (via search)](https://yourstory.com/2024/09/elivaas-raises-5-million-series-a-from-3one4-capital-travel); scale ~620 villas within two years, $10M raise in Aug 2025 — [Hospemag tag page](https://hospemag.squarespace.com/cms/tag/ELIVAAS); [Skift](https://skift.com/es/2025/08/12/vacation-rental-platform-elivaas-raises-10-million/)
- **Lohono Stays (Isprava group)**: homeowner page promises "Seamless monthly payouts, with complete transparency and no hidden costs", multi-channel listing "to maximize revenue", "2 Lakh+ Guests Hosted", a curated list of over 300 homes; form = full name, phone code, phone number only (no email); "a team member will contact you shortly"; also Call Now and WhatsApp links; no calculator — [Lohono homeowner page](https://www.lohono.com/homeowner)
- Lohono rents Isprava-built homes and contracts with independent owners/developers of ultra-luxury homes — [ShortTermRentalz](https://shorttermrentalz.com/news/isprava-lohono-stays-venture/)
- **SaffronStays**: only a blog on choosing a rental partner was found, pointing owners to partner@saffronstays.com; no calculator or published split found — [SaffronStays blog](https://blog.saffronstays.com/tag/second-home/)
- **Treebo**: partner page describes a franchise/managed model and a revenue-share option where the owner gets "a predetermined percentage of the hotel's rooms & F&B revenue without day-to-day management responsibilities or P&L risk" — [Treebo join us (via search)](https://www.treebo.com/joinus); company claims "up to 6x" net earnings for owners and RevPAR 30% above industry (unverified) — [Z47 podcast page](https://www.z47.com/podcast/the-treebo-story-building-india-most-loved-budget-hotel-brand); Treebo is spinning off its Hotel Superhero tech platform — [Skift](https://skift.com/?p=772956)
- **OYO**: owners apply via a partner portal and request a callback (third-party lender guide); owner app Co-OYO shows revenue, net payments, net earnings — [Bajaj Finserv guide](https://www.bajajfinservmarkets.in/business-loan/oyo-franchise-cost-in-india); [Co-OYO App Store](https://apps.apple.com/in/app/co-oyo/id1424149517)
- OYO's "Minimum Guarantee Fee" drew owner complaints of unspecified deductions (example: 20-room property, MG of ₹4 lakh/month cut when bookings fell short) — [Inc42](https://inc42.com/?p=166767); a low-quality franchise blog says OYO is moving to revenue share at 20-27% commission (unsourced, has errors) — [FranchiseBazar](https://www.franchisebazar.com/blog/how-to-apply-for-an-oyo-hotel-franchise-in-india)
- **FabHotels**: asset-light franchise; owner keeps ownership and name; fee ~20% of monthly revenue (secondary sources) — [StartupTalky](https://startuptalky.com/fabhotels-success-story); [HotelManagement.net](https://www.hotelmanagement.net/development/india-s-fabhotels-plans-growth-through-partnerships)

### Inferences
- In the Indian villa segment the earnings number is used as a negotiation output, not a lead magnet: every operator asks for a phone number and calls. A public, honest estimator for boutique owners would have no direct Indian equivalent among these operators.
- Owners in India have been burned by guaranteed numbers (OYO MG disputes), so a tool should avoid sounding like a promise: ranges, stated assumptions, "not a guarantee" wording.
- Lohono's form (name + phone, no email) and WhatsApp/Call links reflect how Indian owners are reached: phone-first, not email-first.

### Gaps
- Vista Rooms: no owner/listing page found in search; could not confirm whether it still operates an owner programme.
- Isprava's own owner page, SaffronStays' partner page and Elivaas's /explore/partner page were not read; none of these companies' commission splits or contract terms were found.
- Whether any of these operators send a written estimate (PDF, WhatsApp) after the call is not documented publicly.

## 3. Hotel feasibility and advisory firms (HVS ANAROCK, Hotelivate, Horwath HTL India, JLL)

### Takeaway
No free self-serve estimator was found from HVS ANAROCK, Hotelivate or Horwath HTL; they publish free market reports and sell bespoke market and feasibility studies. Fees are quote-only; no published India fee was found.

### Cited Findings
- Horwath HTL India: over 40 years of practice, over 150 Indian markets; core services are market and financial feasibility studies, strategic planning and asset services; its feasibility study is "an independent profitability review" used for operator/brand selection, architectural planning, construction cost estimates and investor decisions; India projects include Grand Hyatt Mumbai and Oberoi resorts (Agra, Jaipur, Udaipur) — [Horwath HTL India office page](https://horwathhtl.com/office/india); [Grand Hyatt feasibility project](https://horwathhtl.com/project/grand-hyatt-feasibility-study/); [Oberoi feasibility project](https://horwathhtl.com/project/oberoi-hotels-feasibility-study/)
- Horwath HTL publishes a free India Hotel Market Review (2024, 2025 editions) — [Hospitalitynet](https://www.hospitalitynet.org/news/4086815/horwath-htl-market-report-india)
- Hotelivate: founded by former HVS India team; services include feasibility studies, asset management, investment advisory, executive search; operates as Hotelivate–Savills since 2025; Managing Partner Achin Khanna argues a study should scrutinise "the past, present and future of demand-supply dynamics in a micro-market" — [Hospitalitynet profile](https://www.hospitalitynet.org/organization/17020702/hotelivate-savills); [GoodFirms](https://www.goodfirms.co/company/hotelivate-private-limited); [Hospitalitynet opinion](https://www.hospitalitynet.org/opinion/4096000/how-to-create-hotels-that-are-profitable)
- HVS offers tiered deliverables: a feasibility study with data/tables and limited narrative, a summary study, and a full-scale study (search summary; the HVS article PDF could not be read) — [HVS market study vs feasibility study](https://hvs.com/Print/The-Hotel-Market-Study-vs-the-Hotel-Feasibility-Study-Whats-the-Right-Solution-for-You?id=9979)
- HVS publishes India hotel development cost surveys (2016 edition sampled 180 hotels) — cost benchmarks, not consultant fees — [HVS India 2016 Hotel Development Cost Survey](https://hvs.com/Print/India-2016-Hotel-Development-Cost-Survey?id=7852)
- Cost drivers stated by vendors: hotel type and size, project complexity and scope — [Cloudbeds](https://www.cloudbeds.com/hotel-business/feasibility-study/)
- A trade paper notes feasibility fees are "generally quite low" given many providers and limited perceived value — [Hospitalitynet](https://www.hospitalitynet.org/news/4099979.html)
- Public examples of Indian feasibility reports exist in tenders: MP Tourism's Lakeview Residency report (March 2025) and a feasibility report for a proposed Hyatt Regency Puri — [MP Tourism tender annexure](https://tourism.mp.gov.in/Uploaded%20Document/Tenders/28052025054422Annexure%20II-Lakeview%20-%20MPT%20Lakeview%20Report%20Updated%20(1).pdf); [Invest Odisha](https://investodisha.gov.in/goswift/Enclosure/1760720220823052311FeasibilityReport.pdf)
- Ready-made "detailed project reports" for hotels/resorts are sold by NIIR (generic DPRs covering cost, revenue, break-even) — [NIIR holiday resort DPR](https://www.niir.org/profile-project-reports/profile/1124/holiday-resort-detailed-project-report-profile-business-plan-trends-market-research-survey-feasibility-study-investment-opportunities-cost-revenue-plant-economics-working-capital-requirement-plant-layout-cost-project.html)

### Inferences
- There is a wide gap between free STR estimators (seconds, no person) and paid feasibility studies (weeks, bespoke, quote-only). A boutique-owner tool that borrows the feasibility study's structure (demand, ADR, occupancy, costs, investment, payback) but in a free, rough, ranged form sits in that gap.
- The "next step" for a serious owner is a paid or partner-led study; a lead tool can position its full report as a lighter preview of that.

### Gaps
- No published fee for a hotel feasibility study in India from HVS ANAROCK, Hotelivate or Horwath HTL; one blog in search results cited $20,000-$50,000 for a mid-sized urban hotel (US context), but the exact source could not be confirmed, so it is not cited.
- JLL hotel feasibility (India) was not researched in the time available.
- HVS ANAROCK's own India service pages were not reached.

## 4. India-specific ROI calculators for resorts, homestays, farmhouses

### Takeaway
No interactive Indian ROI or payback calculator for homestays/resorts was found from banks, MSME portals or tourism departments. What exists is static: sample Detailed Project Reports (DPRs) with payback and DSCR tables, and state subsidy schemes that materially change payback.

### Cited Findings
- NCDC publishes a sample DPR for "Establishment of Rural Home-Stay Tourism" for a cooperative society — [NCDC sample DPR](https://www.ncdc.in/documents/downloads/201508052023.Sample-DPR_Rural-Home-Stay_Tourism.pdf)
- A Uttarkashi homestay project profile includes a debt service coverage ratio calculation — [project profile PDF](https://duy-heduk.org/downloads/project-profiles/homestay.pdf)
- NITI Aayog report "Rethinking Homestays: Navigating Policy Pathways" (Aug 2025) — [NITI Aayog](https://niti.gov.in/sites/default/files/2025-08/Rethinking-Homestays-Navigating-Policy-Pathways.pdf)
- State support varies: Himachal interest subsidy 3% urban / 4% rural / 5% tribal on loans up to ₹2 crore — [Tribune](https://www.tribuneindia.com/news/himachal/to-boost-tourism-himachal-government-offers-35-interest-subsidy-for-homestays/amp); Meghalaya 70% combined subsidy for projects up to ₹10 lakh (Feb 2026) — [News on AIR](https://www.newsonair.gov.in/meghalaya-cm-announces-70-subsidy-for-homestays-ahead-of-national-games-2027); Bihar ₹2.5 lakh per room up to 4 rooms (secondary source) — [GovtSchemes](https://www.govtschemes.in/bihar-mukhyamantri-homestay-protsahan-yojana)
- Ministry of Tourism: homestays in tribal areas sub-scheme under Swadesh Darshan — [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2204113)

### Inferences
- A subsidy line (state-specific, owner-entered or looked up) could change payback enough to be worth asking for; no existing Indian tool does this interactively.

### Gaps
- No Karnataka-specific homestay/resort ROI calculator or Karnataka subsidy figure was found in this pass.
- Several subsidy figures come from secondary aggregators and should be checked against state notifications.

## 5. Lead-gen calculator design: completion, gating, showing ranges honestly

### Takeaway
Independent evidence is thin. The best usability research (NN/g, March 2024) says people use calculators to explore anonymously, and asking for contact details before showing results makes them feel tricked. Vendor data favours "show a result first, then ask for contact details for the detailed report". Conversion figures (20-60%) come from calculator vendors' own case studies and are not independent.

### Cited Findings
- NN/g (Tanner Kohler, 22 Mar 2024): users use calculators to "gather information and build a mental model", start with rough or fake inputs, and treat outputs as one input to a decision; calculators typically take 2-7 inputs; too few inputs looks generic and many inputs with a generic result looks like the details were ignored; users "don't want to share contact information or register for an account" while exploring; requiring contact information before results "often makes people feel tricked" (example: Prose asking for name and email after 28 questions) — [NN/g Calculators and Quizzes: User Expectations](https://www.nngroup.com/articles/calculator-expectations/)
- NN/g: users like these tools because they give expert advice "without having to speak to anyone or make long-term commitments"; categories conversion / prediction / recommendation — [NN/g 3 types of calculators (via search)](https://www.nngroup.com/articles/3-types-calculator/); [NN/g recommendations calculator](https://www.nngroup.com/articles/recommendations-calculator/)
- Outgrow (vendor) gives a 20-60% visit-to-lead range "depending on your gating strategy" and case studies of 20-54% (selected successes, definitions vary) — [Outgrow case studies](https://outgrow.co/case-studies); [Outgrow conversion rate guide](https://outgrow.co/blog/conversion-rate-calculator/)
- Vendor claim: asking for contact details right after personalised results converts 3-5x better than before calculations; only 34% of top calculators gate initial results, the rest show a preview and gate the detailed report (no underlying data cited) — [MindStudio blog](https://www.mindstudio.ai/blog/build-ai-driven-calculators-lead-capture)
- Closest controlled test found (white paper, not a calculator): on ungated days downloads were 47 times higher; on gated days 100% of leads came from the gate — [Practical Ecommerce](https://www.practicalecommerce.com/content-downloads-vs-lead-generation)
- Trade-off noted by HubSpot and others: gating cuts reach and SEO but yields identifiable leads — [HubSpot](https://blog.hubspot.com/marketing/ungated-content-free)
- Honest-range practice examples: AirROI shows P25/P50/P75/P90 and advises planning on the median, lists what the model does not know, and describes a new-listing ramp — [AirROI methodology](https://www.airroi.com/calculator/methodology); Airbnb states its method and "not an appraisal" in a help article — [Airbnb India Help 4145](https://www.airbnb.co.in/help/article/4145)

### Inferences
- A defensible design: free headline range immediately (no contact), the detailed report (assumptions, monthly view, costs, payback, comparables) behind phone + consent, and a human follow-up offered rather than forced. This matches both NN/g's findings and the industry's paid/free split.
- Showing the assumptions and letting the owner change them is what experienced owners expect; NN/g notes experienced users abandon outputs that conflict with what they know.

### Gaps
- No independent study of completion rates for property-earnings calculators specifically, nor any India-specific data on phone vs email gating.
- NN/g's article does not cover how to present ranges or assumptions; no rigorous source on that was found beyond tool examples.
- No public data on how often a WhatsApp follow-up converts vs an email report.

## 6. Common criticisms of earnings estimators

### Takeaway
Owners and investors mostly complain about optimistic numbers driven by gross revenue, full-availability assumptions, comps that are better or different properties, and sudden swings in projections; some report the opposite. Guaranteed-income models in India drew disputes over deductions.

### Cited Findings
- BiggerPockets threads: "AirDNA projections inflated", "does anyone find AirDNA to be way way off", one investor saw a projection fall from $120k to $40k in a week and noted irrelevant comps; others say top comps have 90% occupancy or no reviews; some say AirDNA is "scarily accurate" or that their rentals outperform it — [BiggerPockets: projections inflated](https://www.biggerpockets.com/forums/530/topics/873342-airdna-projections-inflated); [BiggerPockets: way off](https://www.biggerpockets.com/forums/530/topics/1104512-does-anyone-find-airdna-to-be-way-way-off-in-some-scenarios); [BiggerPockets: nose dive](https://www.biggerpockets.com/forums/530/topics/1268169-did-airdna-projected-revenue-just-take-a-nose-dive)
- Gross vs net confusion: AirDNA figures include cleaning fees and other fees — [BiggerPockets thread (via search)](https://www.biggerpockets.com/forums/530/topics/1145464-how-accurate-is-airdna-for-str-revenue-projection); [Your.Rentals guide](https://your.rentals/blog/airdna-rentalizer/)
- Comps may not match amenities or quality, especially in small markets — [Your.Rentals guide](https://your.rentals/blog/airdna-rentalizer/)
- Same home, different tools: AirDNA $39.6k vs Rabbu $20k a year for a Sahuarita, Arizona home (Feb 2025 Reddit example, analysed by competitor AirROI: ~$4,800 from definitions, ~$14,800 from comp choice and method) — [AirROI methodology](https://www.airroi.com/calculator/methodology)
- Airbnb's area-level estimate uses the top 50% of similar listings by earnings, which leans optimistic by design — [Airbnb India Help 4145](https://www.airbnb.co.in/help/article/4145)
- India: OYO minimum-guarantee disputes over unspecified deductions — [Inc42](https://inc42.com/?p=166767)

### Inferences
- The fixes owners ask for are cheap to build: net not gross, realistic availability, a first-year ramp, comps or benchmarks named with their source and date, and a range instead of a point.

### Gaps
- No Reddit/forum threads specific to Indian owners' experience with Airbnb or villa-manager estimates were found.
- No independent accuracy audit of any of these tools was found; accuracy claims (AirDNA 97.5%) are vendor figures.
