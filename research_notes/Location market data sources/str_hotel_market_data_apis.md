# Location-level hospitality market data for Indian towns (Karnataka first): commercial and free sources, access, cost, and public-display rights

Research done 14-15 Dec 2026. No accounts created, no forms submitted. Several vendor legal pages (AirDNA terms, AirDNA content terms, CoStar hotel benchmarking terms, Airbnb terms) returned 403/503 to the fetch tool; where that happened, the wording below comes from search-result snippets or third-party summaries and is marked as such. Prices are as published on the vendor's own page unless marked "third party". Nothing here is legal advice; the display-rights readings must be confirmed with each vendor in writing before HAIP ships a public tool.

## Deciding question: which sources' licences allow showing the numbers to anonymous visitors on HAIP's own public website?

### Takeaway
Only two sources found have published terms that can permit public display without a negotiated deal: **AirROI** (a "small-business safe harbor" lets derived, non-raw figures be shown on your own websites with "Data source: AirROI" and an "estimates" note, while your data-related revenue stays under US$1M) and **Inside Airbnb** (CC BY 4.0, but it has no Indian city). **Airbtics** allows "limited market figures" with attribution and a 60-minute cache for client-facing sites, but resale/white-label needs a separate licence, so public use at scale needs written approval. **AirDNA** restricts data to internal business purposes and bills $1,500 per unapproved revenue-generating published use. **PriceLabs**, **STR/CoStar**, **Key Data** and **Lighthouse** publish no terms permitting public redistribution; treat them as "no, unless negotiated".

### Cited Findings
- AirROI terms (last updated 10 Sep 2026): default rule bars selling, sublicensing or publishing Data "in whole or substantial part, in its raw or minimally processed form" to third parties (s.5.4(i)) — [AirROI Terms](https://airroi.com/tos)
- AirROI s.5.10 "small-business safe harbor": if Data-Related Revenue is under US$1,000,000 in the current and prior calendar year, you may display "Derived Outputs to your users and customers inside your own applications, dashboards, and websites", include them in client deliverables and paid products; you must give notice within 30 days of crossing the threshold — [AirROI Terms](https://airroi.com/tos)
- AirROI s.5.10(b): materials with Derived Outputs must "identify AirROI" as the source and say figures are estimates; s.5.9(b) mandatory notice begins "Data source: AirROI" plus a full disclaimer; s.5.9(a) distributed materials "may not contain raw or listing-level Data"; above the safe harbor, external distribution needs a "Redistribution Addendum" at AirROI's sole discretion (s.5.9) — [AirROI Terms](https://airroi.com/tos)
- AirROI s.5.3: the API licence lets you access and display Data "within Your Application"; s.5.3(c) attribution per API docs "may include displaying our Marks or a "powered by AirROI" (or similar) notice" — [AirROI Terms](https://airroi.com/tos)
- AirROI s.10: no caching/storing API Data "beyond what is necessary for Your Application's immediate use", maximum 30 days unless otherwise specified; s.32: delete cached data when access ends; s.10 also bars products that "compete with AirROI" or "could reasonably be expected to substitute for AirROI's offerings", and bars systematically compiling a database without written permission — [AirROI Terms](https://airroi.com/tos)
- AirROI s.10 also bars downloading, screenshotting, copying or republishing AirROI's website reports for external use without written permission (i.e. the free town pages are not a licensed source; the API is) — [AirROI Terms](https://airroi.com/tos)
- Airbtics API terms (last updated 16 Nov 2026) s.2: "You may present limited market figures in your own-branded reports to clients or prospective clients"; "A separate commercial-use agreement or written approval is required for resale of data", and "This requirement can apply even when raw JSON is not exposed" — [Airbtics API terms](https://airbtics.com/api-terms/)
- Airbtics s.5: for public or client-facing sites, apps and dashboards, "Cache responses used to serve end users for up to 60 minutes"; internal storage up to one month; "Do not place raw responses in publicly accessible databases, retain permanent copies"; a growing archive of figures needs written permission; reformatting or renaming does not escape the limits (s.7: "A renamed copy, a supplied figure or a lightly reformatted extract remains supplied data") — [Airbtics API terms](https://airbtics.com/api-terms/)
- Airbtics s.6: visible credit required, e.g. "Source: Airbtics" or "Data powered by Airbtics"; removing attribution or full white-label needs written permission; s.3: "Purchasing pay-as-you-go credits does not automatically grant the rights available under a custom data licence"; s.8: the standard licence does not cover using the data to "train, fit, calibrate" a model — [Airbtics API terms](https://airbtics.com/api-terms/)
- AirDNA Content Usage terms (search snippet; page returned 403): creators must get permission before publishing charts/articles built on AirDNA data; AirDNA may audit and require edits/removal; "If the Creator fails to notify AirDNA and enter into an Agreement, then AirDNA will bill the Creator $1,500 for each documented use of AirDNA's data in a revenue generating capacity" — [AirDNA Content Usage](https://www.airdna.co/content-terms)
- AirDNA (Adapt) terms (search snippet): Data Services restricted to "internal business purposes"; scraping/crawling barred; no use of content "for the training of AI/Machine Learning/Generative AI tools" — [AirDNA terms](https://www.airdna.co/terms)
- A competitor's comparison page says AirDNA's Enterprise Terms were last updated 19 Nov 2025; I could not read the Enterprise Terms text itself — [BNBCalc comparison (third party, competitor)](https://www.bnbcalc.com/developers/rest-api/comparison); [AirDNA enterprise terms URL](https://www.airdna.co/enterprise-terms-of-service)
- BNBCalc API pricing page (search snippet): each billable event "corresponds to a successful response that your product can keep, show, or turn into a client report"; its general Terms of Service (last updated 11 Jan 2025) cover site use, purchases and arbitration, not API display rights — [BNBCalc API pricing](https://www.bnbcalc.com/rest-api/pricing); [BNBCalc Terms](https://www.bnbcalc.com/terms-of-service)
- Inside Airbnb datasets are CC BY 4.0; credit should name Inside Airbnb, the location and collection date, and link the source — [Inside Airbnb data policies](https://insideairbnb.com/data-policies/); [Inside Airbnb get the data](https://insideairbnb.com/get-the-data/)

### Inferences
- AirROI is the only commercial source found whose published terms can be read to allow a public, anonymous-visitor display of town-level aggregates (occupancy, ADR, revenue, listing counts, seasonality) without first negotiating, provided HAIP shows derived/aggregated figures (not listing-level rows), credits "Data source: AirROI", says the figures are estimates, refreshes the cache at least every 30 days, and stays under the US$1M data-related revenue threshold.
- Risk with AirROI: s.10's "substitute for AirROI's offerings" clause. AirROI itself publishes free town pages and a revenue calculator; a public HAIP "plan a property" tool showing the same town metrics could be argued to substitute for them. HAIP should get AirROI's written confirmation (or the Redistribution Addendum) that the intended tool is permitted before launch.
- Airbtics' 60-minute public cache rule implies live API calls per page view (cost scales with traffic) and "limited market figures" implies a cap on how much can be shown; a public tool is closer to "resale / white-label" than to a client report, so assume a custom licence is needed (Enterprise starts at US$500/month minimum, see Airbtics section).
- AirDNA is not usable for a public tool on standard terms; only a negotiated enterprise/redistribution licence would work.
- BNBCalc's "keep, show" wording is the most permissive display wording found, but it is marketing text on a pricing page, not a licence; needs written confirmation.

### Gaps
- AirROI's API documentation attribution specifics (exact "powered by AirROI" requirement) not found; docs.airroi.com returned 404.
- AirDNA Enterprise Terms, AirDNA API licence and any AirDNA redistribution licence: text not retrieved (403); price by quote only.
- PriceLabs, Key Data, Lighthouse, STR/CoStar: no published redistribution or public-display terms found.
- Whether "Data-Related Revenue" under AirROI s.5.10 would include HAIP's SaaS subscription revenue if the public tool is a lead magnet: not defined in what I retrieved; ask AirROI.

## AirROI: API endpoints, India coverage, price, rate limits, display/caching/attribution terms

### Takeaway
AirROI has a self-serve pay-as-you-go API (from US$0.01/call, US$10 starting credit, no minimum) with market metrics, active-listing counts, listing-type and bedroom splits, seasonality and forward pacing, and it already publishes town pages for 37 Karnataka markets including Madikeri, Kodagu, Chikkamagaluru/Chikmagalur, Mysuru, Udupi, Gokarna and Bengaluru. Rate limit 1,000 requests/minute per key. Its terms allow public display of derived figures under the small-business safe harbor (see above).

### Cited Findings
- 30 endpoints: Listings (14, incl. comparables, search by market/radius/polygon, metrics, live calendar/rates/reviews), Markets (13: occupancy, average-daily-rate, revpar, revenue, booking-lead-time, length-of-stay, active-listings, seasonality, future/pacing), Calculator (`/calculator/estimate` from location, bedrooms, guest capacity), Price Recommendation (2) — [AirROI API](https://www.airroi.com/api)
- Claims "190+ countries" and "20M+" properties; India not named on the API page; "365 days of forward-looking" rates and pacing — [AirROI API](https://www.airroi.com/api)
- Pricing: "from $0.01 per call", pay-as-you-go, "Begin with just $10 in Airbnb API credits", "Credits never expire", "No contracts, no monthly minimums"; no free tier beyond that — [AirROI API](https://www.airroi.com/api)
- Rate limit: 1,000 requests per minute per API key, rate-limit headers on every response, custom limits for enterprise; market ADR is in local currency for non-USD markets and `/markets/summary` returns a `currency` field; per-endpoint prices are on a separate pricing page not retrieved — [AirROI API endpoints](https://airroi.com/api/endpoints)
- Markets are found by `/markets/search` (city, state, country, neighbourhood name, autocomplete) and `/markets/lookup` (GPS coordinates to market boundary/hierarchy); `/markets/metrics/all` takes a market object with country, region, locality — [AirROI API (search summary)](https://airroi.com/api); [AirROI MCP listing](https://mcpservers.org/hi/servers/airroi/airroi-mcp)
- Third-party directory lists AirROI as "Pay As You Go, pay per endpoint call"; a GetApp listing claiming AirROI has no API is outdated — [apis.io](https://apis.io/providers/airroi/); [GetApp](https://www.getapp.com/business-intelligence-analytics-software/a/airroi)
- Madikeri page (trailing 12 months Nov 2025-Oct 2026, updated 31 Oct 2026; ₹ converted at ₹93.8/US$): 324 active listings; Entire home 59.0% (191), Private room 40.4% (131), Shared 0.6% (2); property type House 58.6% (190), Cabin/Outdoor 15.4% (50), Hotel/Boutique 14.2% (46), Apartment/Condo 9.0% (29); entire-home bedrooms (186 with a count) 1BR 18.8%, 2BR 45.7%, 3BR 21.5%, 4BR 11.8%, 5+ 2.2%; active listings +43% YoY — [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri)
- Madikeri performance: revenue per listing ₹320,510 (-17.2% YoY; Karnataka avg ₹280,551); occupancy 21.9% ("Share of open nights booked"; Karnataka 31%, India 28%); ADR ₹5,841 (Karnataka ₹4,160, India ₹6,020); RevPAR ₹1,300; lead time 17 days; length of stay 2.8 nights; peak December, lowest February; top three months = 33% of annual revenue; no forward pacing shown on the page — [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri)
- Madikeri page caveats: revenue is gross bookings before costs; annual averages include part-year listings; bedroom figures cover only subsets (186 entire homes; 214 listings = 66%); neighbourhood text is AI-assisted — [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri)
- Karnataka markets linked from the Madikeri page (listing counts): Kodagu 54, Mysuru 371, Bengaluru 3,739, Mangalore 154, Chikkamagaluru 106, Udupi 105, Gokarna 100, Chikmagalur 67, Gandhipura 39, Thirumenahalli 38; full list = 37 Karnataka markets; Chikkamagaluru and Chikmagalur appear as separate markets — [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri); [AirROI Karnataka](https://airroi.com/airbnb-data/india/karnataka)
- Earlier AirROI snapshot (Jul 2025-Jun 2026) per search snippet: Chikmagalur 58 active listings, US$1,906 average annual revenue, 20.1% occupancy, US$59 ADR, US$13 RevPAR, peak months December, October, May; Madikeri US$3,006/yr, US$62 ADR, 20.7% occupancy — [AirROI Chikmagalur](https://airroi.com/airbnb-data/india/karnataka/chikmagalur); [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri)
- Terms: data are "ESTIMATES AND MODELS, NOT STATEMENTS OF FACT"; "WE DO NOT VERIFY THE DATA"; compiled from "publicly available third-party sources" and may be "incomplete, inaccurate, or outdated" (s.23) — [AirROI Terms](https://airroi.com/tos)

### Inferences
- Cost for a public tool is likely small: a town page needs a handful of market calls (summary, occupancy, ADR, revenue, active listings, seasonality, pacing); refreshed monthly (inside the 30-day cache cap) for ~40 Karnataka markets this is hundreds of calls a month, i.e. single-digit to low-double-digit US$ at $0.01-$0.50/call. Exact cost needs the per-endpoint price page.
- Coverage is Airbnb-centric (the page labels itself "Airbnb Market Data"); hotels show only where they list on Airbnb (Madikeri "Hotel/Boutique" 46 listings).
- HAIP would need its own place-name mapping (e.g. merge "Chikkamagaluru" and "Chikmagalur", map "Coorg" to Madikeri/Kodagu) because AirROI splits spellings into separate markets.

### Gaps
- Not confirmed whether AirROI has markets for Sakleshpur, Kabini, Hampi (Hosapete), Nandi Hills or Devanahalli; only the towns linked above were seen. A `/markets/search` call or the Karnataka index page would answer it.
- Per-endpoint prices (AirROI pricing page) not retrieved.
- Whether forward pacing is meaningful for small Indian towns (where 2.8-night stays with 17-day lead time dominate) is untested.

## AirDNA: API / Enterprise / MarketMinder data licence, India small-town coverage, price, terms

### Takeaway
AirDNA's Enterprise API has the right metrics (market + submarket occupancy, ADR, RevPAR, revenue, active listings, listing type/bedrooms, 12-60 months history, future pricing) and some Karnataka coverage (Chikkamagaluru District page), but the API is sales-only with quote pricing, and its terms limit data to internal use and charge for unapproved publication. Not usable for a public HAIP tool without a negotiated licence.

### Cited Findings
- Enterprise API v2.0.0 groups: Market Data (search by term/coordinates, markets by country, occupancy, average revenue, ADR, RevPAR, lead time, length of stay, active listings, future pricing), Submarket Data, STR Listing Data (by country/market/submarket/radius, comps, historical, future pricing), Rentalizer, Smart Rates; market scores 0-100 (investability, regulation, demand, revenue growth, seasonality); listing segmentation by type, bedrooms, accommodates, property type, amenities; history 12-60 months monthly — [AirDNA API spec](https://airdna.redoc.ly/)
- Auth = Bearer API key "obtained by contacting sales"; access limited by package; Airbnb and Vrbo are default channels, Booking.com "must be requested explicitly"; ~250 country codes in the enum; rate limits not stated — [AirDNA API spec](https://airdna.redoc.ly/)
- API pricing not published; sold as packages (Market Data, Property Valuations & Comps, Rentalizer Lead Gen, Smart Rates Data) through sales; a third-party review says API billing is per Order Form with a 10% renewal escalation on enterprise contracts (not verified against AirDNA documents) — [checkthat.ai (third party)](https://checkthat.ai/brands/airdna/pricing); [BNBCalc vs AirDNA (third party, competitor)](https://www.bnbcalc.com/bnbcalc-vs-airdna-api)
- Self-serve Market Research plans reported from US$34/month billed annually (third-party summary; AirDNA's own pricing page not retrieved) — [checkthat.ai (third party)](https://checkthat.ai/brands/airdna/pricing)
- API support contact api@airdna.co (per search result on the API spec) — [AirDNA API spec](https://airdna.redoc.ly/)
- India: AirDNA's free pages were summarised as covering "20 cities, towns and resort markets in India across 1 state", mostly Goa (search snippet; page returned 403 to fetch) — [AirDNA India](https://www.airdna.co/vacation-rental-data/app/in)
- Chikkamagaluru District (June 2026, search snippet): 1,426 active short-term rental listings, average US$2.5K/yr revenue, 22% occupancy, US$61 ADR (district scope, not the town) — [AirDNA Chikkamagaluru District](https://www.airdna.co/vacation-rental-data/app/in/default/chikkamagaluru-district/overview)
- Terms on publication and internal use: see the Deciding question section ($1,500 per unapproved revenue-generating use; internal business purposes; no AI training) — [AirDNA Content Usage](https://www.airdna.co/content-terms); [AirDNA terms](https://www.airdna.co/terms)

### Inferences
- The search snippet "20 markets across 1 state" and the existence of a Chikkamagaluru District page conflict; likely the free pages are a subset and the paid app covers more Indian markets at district level. Small-town coverage must be confirmed by AirDNA sales for each target town.
- AirDNA's district-level geography (1,426 listings for Chikkamagaluru District) differs from AirROI's town-level geography (58-106 listings), so the two cannot be mixed in one tool without explaining scope.

### Gaps
- "MarketMinder" as a current product name or licence: nothing found in this session; AirDNA's current naming appears to be Market Research / Enterprise API.
- Actual enterprise price, India market list, Enterprise Terms text and any redistribution licence: not retrieved (403 / sales only).

## PriceLabs: Market Dashboard and any API or data licence (India)

### Takeaway
PriceLabs sells cheap, radius-based Market Dashboards (US$9.99-39.99/month) built from scraped Airbnb + Vrbo data, with India coverage, but no public API for dashboard data and no published right to republish it. It also states its own reliability floor of ~300 listings, which most target towns do not reach.

### Cited Findings
- India market page (updated Sept 2025): ~165.6K active listings, ADR US$53, RevPAR US$12, 23% occupancy — [PriceLabs India market data](https://hello.pricelabs.co/market-data/india)
- Data source: Market Dashboards scrape Airbnb and VRBO; Booking.com/direct bookings are captured only indirectly via calendar blocks and assumed at the last Airbnb price — [PriceLabs Market Dashboard FAQ](https://help.pricelabs.co/portal/en/kb/articles/market-dashboard-faqs); [PriceLabs methodology](https://help.pricelabs.co/portal/en/kb/articles/market-dashboard-methodology-data-sources-and-processing)
- Pricing: US$9.99/month for 1,000 listings, US$19.99 for 5,000, US$39.99 for 10,000; dashboards cover a radius around an address; "at least 300 listings" recommended because smaller samples are "very noisy" — [PriceLabs Market Dashboard FAQ](https://help.pricelabs.co/portal/en/kb/articles/market-dashboard-faqs)
- Two years of history plus projections up to one year; accounts with listings get one free dashboard (search summary) — [PriceLabs Market Dashboards](https://help.pricelabs.co/portal/en/kb/articles/market-intel-dashboard)
- No public API for Market Dashboard data found; a Capterra feature list mentions "API" without saying it covers market data — [Capterra India review page](https://www.capterra.in/reviews/158348/pricelabs)

### Inferences
- PriceLabs is a research tool for HAIP's team (checking a town before a sales call), not a feed for a public tool.
- By PriceLabs' own 300-listing rule, Udupi (~105), Gokarna (~100), Chikmagalur (~67-106) and Kodagu (~54) per AirROI counts would be "noisy" markets.

### Gaps
- Export (CSV) options and any terms on sharing/publishing dashboard data: not found.
- Whether PriceLabs offers a data licence or partner API for market data: not found.

## Airbtics: API or data licence (Indian city pages)

### Takeaway
Airbtics has a self-serve pay-as-you-go API (US$1 starting credit; market metrics US$0.04-0.50 per call; Enterprise from US$500/month minimum) and publishes Indian market pages (e.g. Coorg), but its licence allows only "limited market figures" with attribution and a 60-minute cache for end-user display; resale/white-label needs separate written approval.

### Cited Findings
- Pay-as-you-go, "only pay for what you use", US$1 API credit once per account; Enterprise "start at a $500/month minimum commitment" — [Airbtics API pricing](https://airbtics.com/api-pricing)
- Per-call prices: `markets/search` $0.01, `markets/lookup` $0.01, `markets/summary` $0.05, `markets/submarkets` $0.05, `markets/metrics/all` $0.50 ($1.00 with a filter), `markets/metrics/occupancy`, `/average-daily-rate`, `/revenue`, `/active-listings` $0.04 each, `markets/metrics/future/pacing` $0.20; `report/summary` $0.10, `report/all` $0.50; `listings/metrics/all` $0.10 per 12 months — [Airbtics API pricing](https://airbtics.com/api-pricing)
- Market KPIs: occupancy, ADR, revenue, active listings; monthly history up to 36 months; forward pacing with same-time-last-year comparison; listing monthly history back to January 2021; data refreshes weekly (calendar snapshots Thursday mornings); claims "over 12 million active Airbnb listings worldwide" and a "97% correlation" with Airbnb-reported figures (vendor claim, unverified); no named seasonality endpoint; India not mentioned — [Airbtics API pricing](https://airbtics.com/api-pricing)
- Dashboard subscription US$295/month (search snippet) — [Airbtics pricing](https://airbtics.com/pricing/)
- Datarade lists Airbtics APIs/datasets "starting at $15,000" (undated; conflicts with the US$500/month enterprise minimum) — [Datarade Airbtics](https://datarade.ai/data-providers/airbtics)
- Coorg (search snippet): average annual revenue INR 362K for Feb 2024-Jan 2025, 243 active listings as of March 2025; regulations "lenient at the city level" with possible zoning rules — [Airbtics Coorg](https://airbtics.com/annual-airbnb-revenue-in-coorg-india)
- India 2025 market review reports average occupancy about 40% (search snippet) — [Airbtics India review 2025](https://airbtics.com/short-term-rental-market-report-2025-india)
- Licence terms: see Deciding question section — [Airbtics API terms](https://airbtics.com/api-terms/)

### Inferences
- Airbtics' India 40% average occupancy vs AirROI's India 28% and PriceLabs' 23% shows that vendor methodologies diverge widely for India.
- Airbtics' 60-minute end-user cache would force near-live API calls for a public page; cheap per call, but the "limited figures" + resale clauses point to needing the Enterprise/custom licence for a public HAIP tool.

### Gaps
- Airbtics market list for small Karnataka towns (Sakleshpur, Kabini, Hampi, Gokarna, Nandi Hills) not confirmed; my fetch of the Coorg URL returned a generic ranking page (data Sep 2025-Aug 2026) without Coorg figures.
- Rate limits not stated.

## Other sources: Key Data, Lighthouse, STR/CoStar, Transparent, Rabbu, Mashvisor, BnBCalc, Inside Airbnb

### Takeaway
None of these offers a ready, publicly displayable India small-town feed. BnBCalc has a cheap self-serve API and an Indian town page (Madikeri) but its page numbers are internally inconsistent; Mashvisor and Rabbu are US-only; Transparent and Key Data claim global coverage with India unconfirmed and quote-only pricing; Lighthouse and STR/CoStar are hotel-industry tools sold to subscribers/participants; Inside Airbnb is CC BY but has no Indian city.

### Cited Findings
- **BnBCalc** Madikeri page: active listings 729 in the summary but 752.2 in the title/structured data; +19% YoY, +77% over two years; revenue per listing ₹555K (summary) vs ₹845.5K (stat card); occupancy 17% / 28% / 18% in three places; ADR ₹8K vs ₹7,104; revenue by bedroom 1BR ₹291K, 2BR ₹521K, 3BR ₹578K, 4+BR ₹1.2M; 52% professionally managed; data "as of October 2026" (12 months to Sept 2026) but structured data says USD in places; sources Airbnb, VRBO and Booking.com; many charts paywalled — [BnBCalc Madikeri](https://www.bnbcalc.com/markets/in/madikeri)
- **BnBCalc** API: US$0/month plus US$0.20 per successfully created report and US$0.10 per completed AI step (EU: €0.17 / €0.085); self-serve keys; 100 requests/second per the page's structured data; Markets subscription US$79/month or US$399/year — [BnBCalc API pricing](https://www.bnbcalc.com/rest-api/pricing); [BnBCalc billing FAQ](https://www.bnbcalc.com/help/articles/api-billing); [BnBCalc Madikeri](https://www.bnbcalc.com/markets/in/madikeri)
- **Inside Airbnb**: city list visible from Albany to Munich contained no Indian city; country-level datasets (Argentina, Australia, Brazil, Canada, France, Germany, Greece, Italy, Mexico, Netherlands, Portugal, Spain, Sweden, UK, US) exclude India; files listings/calendar/reviews, quarterly, last ~12 months; CC BY 4.0 — [Inside Airbnb get the data](https://insideairbnb.com/get-the-data/)
- **Mashvisor**: Airbnb data covers all 50 US states, 400+ metro areas, 10,000+ zip codes, aimed at US investors — [Mashvisor Airbnb data](https://www.mashvisor.com/blog/airbnb-data)
- **Rabbu**: Datarade country coverage "United States of America" only; data from publicly available OTA websites — [Datarade Rabbu](https://datarade.ai/data-providers/rabbu/profile)
- **Transparent**: insights from "35 million Airbnb, & Vrbo listings worldwide", no country breakdown — [Cherre vendor page](https://cherre.com/vendors/transparent/)
- **Key Data**: API covers OTA data, direct market data and property-manager data; delivery API + flat files + S3 + dashboards; Datarade lists 250 countries and 65+ PMS integrations; pricing not public; India not broken out — [Key Data API feed](https://keydatadashboard.com/api-feed/); [Datarade Key Data](https://datarade.ai/data-providers/key-data-dashboard/profile)
- **Lighthouse** (formerly OTA Insight): Integration API is read-only for subscribed hotel customers and certified partners; Market Insight endpoint returns search-volume demand for the next 351 days for the subscribed market; separate Data-as-a-Service offer for DMOs, OTAs, bedbanks, tech companies, investors — [apis.io Lighthouse Market Insight API](https://apis.io/apis/lighthouse-travel/lighthouse-travel-market-insight-api/); [Hospitality Net: Lighthouse DaaS](https://www.hospitalitynet.org/news/4126926.html); [Hospitality Net: Integration API](https://www.hospitalitynet.org/news/4125983/lighthouse-unveils-developer-solutions-suite-with-new-integration-api-accelerating-innovation-in-hospitality-tech)
- **Lighthouse** India: an HSMAI Asia deck shows India demand heat maps for the next 120-180 days and city search data for Mumbai, New Delhi, Bangalore, Chennai — [HSMAI Asia deck](https://asia.hsmai.org/wp-content/uploads/sites/12/2025/02/03-data-to-dollars.pdf)
- **STR/CoStar**: over 2,000 properties in India provide daily/monthly data to STR (search snippet); operators get reports by participating, other stakeholders buy custom reports — [CoStar press release (STR India)](https://www.costar.com/fr-ca/produits/str-benchmark/ressources/communiques-de-presse/str-indias-hotel-industry-continues-regain-occupancy); a 2020 Horwath report cited 1,400+ participating Indian properties — [Hospitality Net](https://www.hospitalitynet.org/news/4097932/str-india-daily-hotel-occupancy-drops-to-11)
- **STR/CoStar** rules: a competitive set needs at least four participating properties excluding the subject, plus at least two unaffiliated companies — [CoStar Competitive Set Guidelines](https://www.costar.com/products/str-benchmark/resources/guidelines/competitive-set-guidelines); benchmarking terms (search snippet) say delivery can be delayed or cancelled if there are too few participants or too little market data — [CoStar Hotel Benchmarking Terms](https://costar.com/CoStarTerms-and-Conditions/HotelBenchmarking)
- Horwath HTL (CoStar data): Karnataka has 10.9% of India's branded hotel inventory and 10.5% of all-India rooms revenue (2024) — [Horwath HTL India Hotel Market Report 2024](https://horwathhtl.com/wp-content/uploads/2025/02/India-Hotel-Market-Report-2024.pdf)

### Inferences
- BnBCalc's page contradicts itself on almost every headline number; it is not safe to show to the public without its raw API output and a clear definition of each figure.
- STR's four-property confidentiality floor means hill towns with few branded/participating hotels (Madikeri, Sakleshpur, Kabini) probably have no publishable STR market; STR data is most likely limited to Bengaluru, Mysuru and maybe Mangaluru in Karnataka (not confirmed).
- Lighthouse demand data is forward search volume, not occupancy/ADR of a town's properties; useful as a "demand trend" signal only if licensed.

### Gaps
- Inside Airbnb: the page text beyond "Munich" was not read; "New Delhi" or "Pune" could appear after M. (Bangalore, Chennai, Goa, Mumbai would sort before Munich and were not seen.)
- Transparent, Key Data, Lighthouse, STR: no India town list, prices, or redistribution terms found.
- STR/CoStar list of tracked Indian markets and whether any Karnataka hill/coast town is a defined market: not found.

## Does any source cover hotels and resorts as well as short-term rentals in small Indian towns?

### Takeaway
No source found gives licensed, town-level occupancy and ADR for hotels AND homestays/villas in small Karnataka towns. STR rental tools (AirROI, AirDNA, Airbtics, BnBCalc, PriceLabs) see only what is listed on Airbnb/Vrbo (sometimes Booking.com), which includes some hotels/boutique stays; hotel tools (STR/CoStar, Lighthouse) cover participating or subscribed hotels, mostly in big markets.

### Cited Findings
- AirROI's Madikeri listing mix includes "Hotel/Boutique 14.2% (46)" of 324 Airbnb listings, i.e. hotels appear only when listed on Airbnb — [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri)
- AirDNA can include Booking.com but it is excluded by default and must be requested — [AirDNA API spec](https://airdna.redoc.ly/)
- BnBCalc says its Madikeri figures use Airbnb, VRBO and Booking.com — [BnBCalc Madikeri](https://www.bnbcalc.com/markets/in/madikeri)
- Airbtics lists `live/booking` (Booking.com) as "coming soon" — [Airbtics API pricing](https://airbtics.com/api-pricing)
- Key Data combines OTA, direct-market and property-manager data — [Key Data API feed](https://keydatadashboard.com/api-feed/)
- STR/CoStar hotel data comes from 2,000+ participating Indian properties and needs at least four participants per set — [CoStar press release](https://www.costar.com/fr-ca/produits/str-benchmark/ressources/communiques-de-presse/str-indias-hotel-industry-continues-regain-occupancy); [CoStar Competitive Set Guidelines](https://www.costar.com/products/str-benchmark/resources/guidelines/competitive-set-guidelines)

### Inferences
- For a public HAIP tool, the realistic scope is "short-term rentals listed online" (Airbnb-based), labelled as such; hotel/resort benchmarks for small towns would have to come from HAIP's own clients' anonymised data (with consent) or a negotiated STR/Lighthouse deal, and STR's minimum-participant rule may make small towns impossible.

### Gaps
- Whether AirDNA's Booking.com channel includes hotels or only vacation rentals listed on Booking.com: not stated.
- No source found for MakeMyTrip/Goibibo/Agoda supply in Indian towns.

## What do sources say about accuracy or coverage limits in India (small samples in hill towns)?

### Takeaway
Every vendor disclaims accuracy, and their Indian small-town numbers disagree by 2x or more on listing counts, occupancy and revenue for the same town, because of different geography (town vs district), channels, time windows and modelling. Small towns have 50-350 listings in the Airbnb-based sources, below PriceLabs' own 300-listing noise threshold in several cases.

### Cited Findings
- Madikeri listings: AirROI 324 (Nov 2025-Oct 2026) vs BnBCalc 729/752 (12 months to Sept 2026) vs Airbtics Coorg 243 (March 2025) — [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri); [BnBCalc Madikeri](https://www.bnbcalc.com/markets/in/madikeri); [Airbtics Coorg](https://airbtics.com/annual-airbnb-revenue-in-coorg-india)
- Madikeri revenue per listing: AirROI ₹320,510 vs BnBCalc ₹555K/₹845.5K vs Airbtics Coorg INR 362K; occupancy AirROI 21.9% vs BnBCalc 17%/28%/18% — same sources as above
- Chikmagalur listings: AirROI 58 (Jul 2025-Jun 2026 snapshot) / 67 "Chikmagalur" + 106 "Chikkamagaluru" (current links) vs AirDNA 1,426 for Chikkamagaluru District — [AirROI Chikmagalur](https://airroi.com/airbnb-data/india/karnataka/chikmagalur); [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri); [AirDNA Chikkamagaluru District](https://www.airdna.co/vacation-rental-data/app/in/default/chikkamagaluru-district/overview)
- India average occupancy: AirROI 28%, PriceLabs 23%, Airbtics ~40% — [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri); [PriceLabs India](https://hello.pricelabs.co/market-data/india); [Airbtics India review 2025](https://airbtics.com/short-term-rental-market-report-2025-india)
- PriceLabs recommends at least 300 listings; smaller samples "very noisy" — [PriceLabs Market Dashboard FAQ](https://help.pricelabs.co/portal/en/kb/articles/market-dashboard-faqs)
- AirROI: estimates, not verified, from public third-party sources, may be incomplete (s.23); Madikeri bedroom data covers only 66% of listings — [AirROI Terms](https://airroi.com/tos); [AirROI Madikeri](https://airroi.com/airbnb-data/india/karnataka/madikeri)
- Airbtics: "We do not guarantee ... complete coverage, error-free estimates"; "Historical metrics are estimates"; forward availability "should not be presented as confirmed guest reservations" — [Airbtics API terms](https://airbtics.com/api-terms/)
- PriceLabs assumes off-Airbnb bookings are at the last Airbnb price, so channel price differences are lost — [PriceLabs Market Dashboard FAQ](https://help.pricelabs.co/portal/en/kb/articles/market-dashboard-faqs)

### Inferences
- A public HAIP tool should show ranges and the sample size ("based on N listings on Airbnb, Nov 2025-Oct 2026"), never a single exact figure, and should hide or flag towns below a minimum listing count.
- Mixing vendors would produce visibly inconsistent numbers; pick one source per metric and state it.
- Many Indian homestays and resorts sell through phone/WhatsApp, MakeMyTrip or direct, so Airbnb-based data likely under-counts supply in these towns (not measured by any source found).

### Gaps
- No independent accuracy study of any vendor for India found.
- No vendor statement on minimum sample size per market other than PriceLabs' 300-listing guidance.

## Is scraping OTA sites allowed? Airbnb and Booking.com terms position

### Takeaway
Both Airbnb and Booking.com terms are reported to forbid automated collection (scraping/crawling) without written permission, and commercial reuse of their content; the data vendors themselves build their datasets from public OTA pages, but their own licences forbid re-scraping or recompiling their data. HAIP should not scrape; licensing from a vendor is the route.

### Cited Findings
- Booking.com terms (third-party trackers; official page not fully retrieved): automated access/collection needs advance written authorisation even without a commercial purpose; extracting, scraping or reproducing content for commercial purposes is prohibited — [Conduct Atlas: automated access](https://conductatlas.com/platform/bookingcom/bookingcom-terms-and-conditions/provision/CA-P-076605/automated-access-to-platform-prohibited-without-written-permission/); [Conduct Atlas: commercial use](https://conductatlas.com/platform/bookingcom/bookingcom-terms-and-conditions/prohibition-on-commercial-use-of-platform-content/); official terms at [Booking.com terms](https://www.booking.com/content/terms.html)
- Booking.com's documented route to inventory is its Demand API (partner programme) — [Booking.com developers (Portability API terms)](https://developers.booking.com/Bookingcom_Portability_API_Terms_of_Use_v3.pdf)
- Airbnb: Terms of Service are a binding agreement covering its websites/apps; Section 11 is "Airbnb Platform Rules"; API Terms let Airbnb limit or suspend API access at its sole discretion and say content accessed via the API is governed by the Terms of Service; I could not retrieve the exact anti-scraping sentence (page returned 503) — [Airbnb Terms](https://www.airbnb.com/terms); [Airbnb API Terms](https://www.airbnb.com/terms/api)
- Vendors' data provenance: PriceLabs says it scrapes Airbnb and VRBO; Rabbu uses publicly available OTA websites; AirROI says its data comes from "publicly available third-party sources" — [PriceLabs FAQ](https://help.pricelabs.co/portal/en/kb/articles/market-dashboard-faqs); [Datarade Rabbu](https://datarade.ai/data-providers/rabbu/profile); [AirROI Terms](https://airroi.com/tos)
- Airbtics s.12: "Public availability of source information does not itself guarantee unrestricted downstream use" (in a section on platform complaints) — [Airbtics API terms](https://airbtics.com/api-terms/)
- AirROI s.10 and AirDNA terms both bar scraping/data mining of their own services — [AirROI Terms](https://airroi.com/tos); [AirDNA terms](https://www.airdna.co/terms)

### Inferences
- Licensing from AirROI/Airbtics moves the contractual scraping risk off HAIP, but Airbtics' s.12 hints that a platform complaint could still affect downstream users; HAIP's public tool should not show listing-level data (names, photos, URLs) of Airbnb hosts, only aggregates.

### Gaps
- Exact current wording of Airbnb's anti-scraping clause not verified in this session (from prior knowledge, Airbnb's Terms s.11.1 says not to use "bots, crawlers, scrapers, or other automated means to access or collect data or other content from or otherwise interact with the Airbnb Platform", but this was NOT confirmed today and must be checked on airbnb.co.in/terms).
- Indian law on scraping (IT Act, contract enforceability of browse-wrap terms, DPDP Act for host names) not researched here; needs counsel.
