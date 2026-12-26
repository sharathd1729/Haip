# Place, attractions and demand data sources for a public "plan a property" tool (India, Karnataka first)

Research date: 14-15 December 2026. Nothing below was obtained by creating an account or submitting a form. Two pieces of evidence come from direct read-only API calls made during this research (an OpenStreetMap Overpass count query and Wikipedia Pageviews API calls); they are marked "own query" with the exact method so the report writer can reproduce them. Everything not confirmed from a primary page is marked as such.

## 1. Google Places API (New): what it gives, SKUs and prices, fields, caching/display rules, and counting properties in a radius

### Takeaway
Places API (New) gives names, types, location, rating, rating count and price level for lodging and attractions around a typed town or map point, but Nearby Search returns at most 20 results with no paging and Text Search at most 60, so a "how many hotels/homestays here" count needs tiling (many calls) or Google's separate Places Aggregate API. India-billed accounts pay about 70% less than the global list and get 7x larger free caps (Nearby Search Pro: 35,000 free calls a month, then $9.60 per 1,000). Place IDs may be stored forever, coordinates for 30 days, other content only as the Service Specific Terms allow, and every display needs Google Maps attribution (plus author credit for any reviews/photos).

### Cited Findings
**Global list prices (per 1,000 calls, first paid tier) and free monthly caps** — [Google Maps Platform pricing](https://developers.google.com/maps/billing-and-pricing/pricing):
- Nearby Search Pro: 5,000 free / $32.00. Nearby Search Enterprise: 1,000 free / $35.00. Nearby Search Enterprise + Atmosphere: 1,000 free / $40.00.
- Text Search Essentials (IDs Only): unlimited free (no paid price listed). Text Search Pro: 5,000 free / $32.00. Text Search Enterprise: 1,000 free / $35.00. Text Search Enterprise + Atmosphere: 1,000 free / $40.00.
- Place Details Essentials: 10,000 free / $5.00. Place Details Pro: 5,000 free / $17.00. Place Details Enterprise: 1,000 free / $20.00. Place Details Essentials (IDs Only): unlimited free.
- The global pricing page links to a separate India price list and gives no India figures itself — [Google Maps Platform pricing](https://developers.google.com/maps/billing-and-pricing/pricing).

**India pricing (prices in USD, billed per billable event, volume tiers across all projects on the billing account)** — [Google Maps Platform India pricing](https://developers.google.com/maps/billing-and-pricing/pricing-india):
| SKU (India) | Free per month | Per 1,000 (above cap to 5M) | Per 1,000 (above 5M) |
|---|---|---|---|
| Nearby Search Pro | 35,000 | $9.60 | $2.40 |
| Nearby Search Enterprise | 7,000 | $10.50 | $2.63 |
| Nearby Search Enterprise + Atmosphere | 7,000 | $12.00 | $3.40 |
| Text Search Essentials (IDs Only) | Unlimited | no charge listed | no charge listed |
| Text Search Pro | 35,000 | $9.60 | $2.40 |
| Text Search Enterprise | 7,000 | $10.50 | $2.63 |
| Place Details Essentials | 70,000 | $1.50 | $0.38 |
| Place Details Pro | 35,000 | $5.10 | $1.28 |
| Place Details Enterprise | 7,000 | $6.00 | $1.51 |
| Dynamic Maps (India) | 70,000 | $2.10 | $0.53 |
- Further discounts are at Google's discretion (example given: 10,000,000+ monthly billable events) and must be in a signed order form — [India pricing](https://developers.google.com/maps/billing-and-pricing/pricing-india).
- Google lowered prices for eligible India-based customers by "up to 70%" for most Core Services SKUs from 1 August 2024; India pricing applies to customers with billing and primary usage in India, subject to Google's eligibility monitoring; new India-based customers are charged and pay in INR — [Google Maps Platform India pricing and billing FAQ](https://developers.google.com/maps/billing-and-pricing/india) (via search summary of that page; the FAQ itself was not opened in full).

**Fields and which SKU they trigger (Nearby Search)** — [Nearby Search (New) docs](https://developers.google.com/maps/documentation/places/web-service/nearby-search):
- Pro: `displayName`, `types`, `primaryType`, `location`.
- Enterprise: `rating`, `userRatingCount`, `priceLevel`, `priceRange`. So any request asking for rating, review count or price level is billed at the Enterprise SKU.
- `maxResultCount` is 1-20 (default 20); the page documents no next-page token. Max radius 50,000 m. `rankPreference` = `POPULARITY` (default) or `DISTANCE`. `includedTypes` takes Table A types, up to 50 per restriction.

**Text Search (New) paging and filters** — [Text Search (New) docs](https://developers.google.com/maps/documentation/places/web-service/text-search):
- `pageSize` 1-20 with `nextPageToken`/`pageToken`; "a maximum of 60 results across all pages".
- `includedType` (only one type), `strictTypeFiltering` (does NOT apply to hotel or geopolitical queries), `locationBias` (circle up to 50,000 m or rectangle; results may fall outside) or `locationRestriction` (rectangle only, categorical queries only; nothing outside returned). Billing is tied to the field mask; the page does not say whether each page is billed separately.

**Relevant place types (Table A, usable as filters)** — [Place types](https://developers.google.com/maps/documentation/places/web-service/place-types):
- Lodging: `bed_and_breakfast`, `campground`, `camping_cabin`, `cottage`, `extended_stay_hotel`, `farmstay`, `guest_house`, `hostel`, `hotel`, `inn`, `lodging`, `motel`, `private_guest_room`, `resort_hotel`, `rv_park` (plus Japan-specific inn types).
- Attractions: `tourist_attraction`, `national_park`, `hiking_area`, `historical_landmark`, `historical_place`, `observation_deck`, `park`, `state_park`, `wildlife_park`, `wildlife_refuge`, `zoo`, `amusement_park`, `water_park`, `botanical_garden`, `garden`, `museum`, `monument`, `castle`, `cultural_landmark`, `visitor_center`; natural features `beach`, `island`, `lake`, `mountain_peak`, `nature_preserve`, `river`, `scenic_spot`, `woods`; places of worship `hindu_temple`, `buddhist_temple`. There is no `waterfall` or `viewpoint` type.

**Storage, caching and display rules** — [Places API policies](https://developers.google.com/maps/documentation/places/web-service/policies):
- Place IDs are exempt from caching limits: "You can therefore store place ID values indefinitely."
- Latitude/longitude may be cached "up to 30 consecutive calendar days", then deleted.
- Other content: "Cache or store Google Maps Content only as expressly permitted under the Google Maps Platform Service Specific Terms." Scraping is prohibited (do not "copy and save business names, addresses, or user reviews"). Google recommends storing the place ID and fetching fresh details when a user interacts.
- Attribution must use the Google Maps logo "whenever possible", else the text "Google Maps" (unmodified, not localised/wrapped, set font rules); none extra is needed when shown on a Google Map with attribution visible. Google content must be visually distinguished from other content.
- Reviews/photos: "You must always credit the author" (avatar, name, profile link); users must be able to open each item on Google Maps via `googleMapsUri`; show a notice on how reviews are ordered/filtered. Where Google provides third-party attribution, "Google Maps" alone is not enough.
- The policies page does not itself state that Places results must be shown on a Google map.

**Places Aggregate API (a counting product)** — only billing information was found:
- Each request = one billable event, billed in the Pro pricing category; no daily cap but a 1,200 queries-per-minute limit — [Places Aggregate API usage and billing](https://developers.google.com/maps/documentation/places-aggregate/usage-and-billing) (via search summary).
- A (partly garbled) India price snippet shows Places Aggregate API (India): 35,000 free events, then $3.00 per 1,000 to 5M, $0.75 above 5M — [India pricing](https://developers.google.com/maps/billing-and-pricing/pricing-india) (via search snippet; NOT confirmed on the live page).

### Inferences
- **Counting around the 20/60 cap**: Nearby Search (New) cannot page, so it cannot count more than 20 lodgings per call. Options: (a) Text Search Essentials (IDs Only) is unlimited free in both price lists, so a count could be built by tiling the area into small `locationRestriction` rectangles, running one query per lodging type, splitting any tile that returns the 60-result maximum, and de-duplicating by place ID (IDs may be stored indefinitely). This gives counts by type at zero API cost but no rating/price level. Caveat: `strictTypeFiltering` does not apply to hotel queries, so hotel counts may include non-hotels. (b) Nearby Search Enterprise per tile for rating/price level, at $10.50 per 1,000 calls (India) after 7,000 free a month. (c) The Places Aggregate API appears designed for counts and is cheap at India rates, but its features and India coverage are unconfirmed.
- Cost sketch for a public page (India rates): one lookup = for example 6 Nearby Search Enterprise calls (lodging types + attractions) ≈ $0.063 above the free tier; 7,000 free Enterprise calls ≈ 1,100 lookups a month free. This is arithmetic on the cited prices, not a quote.
- The free caps in the India list are exactly 7x the global caps (35,000/7,000/70,000 vs 5,000/1,000/10,000), consistent with the "up to 70% lower" claim.
- The per-SKU free caps (10k/5k/1k structure) match the change Google made in March 2025, when the $200 monthly credit was replaced by free usage per SKU. That date comes from background knowledge; the fetched pricing page did not state it.
- `userRatingCount` is the best available popularity signal for attractions from Google (Enterprise SKU), and `priceLevel` gives an inexpensive-to-very-expensive band for lodging, though for many small Indian homestays it is likely empty (not verified).

### Gaps
- The Google Maps Platform Terms of Service and Service Specific Terms were not opened. Two rules to confirm with legal review before launch (from background knowledge, NOT verified here): (1) a ban on showing Google Maps Content on or near a non-Google map (HAIP's ops map uses MapLibre + OSM tiles, so Places results there would likely conflict); (2) a ban on creating content or databases derived from Google Maps Content, which bears on storing and publishing counts. Whether a live count shown with "Google Maps" attribution is allowed was not confirmed.
- Whether each Text Search page counts as a separate billable request: not stated.
- Places Aggregate API: launch stage, India coverage, filters (type, rating, price level, business status) and display terms not confirmed (the overview page could not be fetched; session limit reached).
- Google Places coverage quality in Karnataka small towns was not measured (no API key; no account was created by design).

## 2. OpenStreetMap via the Overpass API: tags, licence, usage policy, and real coverage in Karnataka towns

### Takeaway
OSM is free to use (ODbL, credit "© OpenStreetMap contributors"), but the public Overpass servers are not meant to be a product's backend (about 10,000 requests and 1 GB a day per user, and the main server was at capacity during this research), so HAIP would need its own Overpass instance or a cached India extract. Coverage is thin where it matters most: an own query found only 16 lodging features within 10 km of Chikkamagaluru town and 46 near Madikeri, against roughly 3,500 homestays reported in Kodagu district, so OSM badly undercounts homestays in coffee country; it is better in backpacker towns (Gokarna 192, Hampi 85).

### Cited Findings
**Public Overpass usage policy** — [Overpass API documentation, "commons"](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html):
- Users are "expected to send a maximum of about 10000 requests per day" and keep downloads "below about 1 GB per day".
- Slots per user, requests wait up to 15 s for a slot, rate-limited requests get HTTP 429; default max run time 180 s, memory 512 MiB.
- Listed as problematic: "Setting up an app for more than just OSM mappers and relying on the public instances as backend"; in that case "only running your own instance sustainably serves your mission."
- Own observation (14-15 Dec 2026): `overpass-api.de` answered "502 ... This Overpass API server is currently at capacity ... For automated or high-volume use, run a local Overpass API instance" on the first and second attempts; mirrors `overpass.private.coffee` and `overpass.kumi.systems` returned runtime errors ("open64: 2 No such file or directory ... osm3s_osm_base"). A later retry on `overpass-api.de` succeeded — [own query against overpass-api.de](https://overpass-api.de/api/interpreter).

**Nominatim (for turning a typed town into a point)** — [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/):
- Absolute maximum 1 request per second per application (all users combined); results must be cached; autocomplete is forbidden; periodic/automated requests count as bulk and are discouraged; for larger needs use a commercial provider or run your own Nominatim; reselling results prohibited.

**Licence and attribution** — [OSMF Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines):
- Credit must name OpenStreetMap and make clear the data is under the ODbL; "© OpenStreetMap contributors" linked to openstreetmap.org/copyright is accepted. On interactive maps, attribution goes in a corner (may collapse after interaction or five seconds, but must stay findable).
- Attribution is required when a Produced Work is used publicly; a publicly used Derivative Database must be offered under ODbL; a Produced Work that extracts or recreates substantial parts of OSM is treated as a Derivative Database. The guidelines do not specifically address counts or statistics on web pages; general rule: attribution must reach anyone exposed to the work, near it or where users expect it.
- The OSM data returned by Overpass itself states "The data is made available under ODbL" — [own query response](https://overpass-api.de/api/interpreter).

**Coverage measured (own query, OSM data timestamp 2026-12-14T21:46:02Z)** — [own Overpass query](https://overpass-api.de/api/interpreter). Query: `nwr(around:10000,LAT,LNG)["tourism"~"^(hotel|guest_house|hostel|chalet|apartment|motel|camp_site)$"]; out count;` using approximate town-centre coordinates:
| Place (10 km radius) | Lodging features (nodes + ways) |
|---|---|
| Madikeri (12.4244, 75.7382) | 46 (41 nodes, 5 ways) |
| Gokarna (14.5479, 74.3188) | 192 (172 nodes, 20 ways) |
| Hampi (15.3350, 76.4600) | 85 (72 nodes, 13 ways) |
| Chikkamagaluru (13.3161, 75.7720) | 16 (12 nodes, 4 ways) |
- Attractions near Madikeri (`tourism` = attraction|viewpoint|museum, 10 km): 7 features (5 nodes, 2 ways) — [own Overpass query](https://overpass-api.de/api/interpreter).

**Ground truth to compare against (homestay counts)**:
- Kodagu: "around 3,500 homestays", 2,269 registered, per the Kodagu Deputy Director of Tourism (report date not shown in the snippet) — [Deccan Herald via search](https://www.deccanherald.com/india/karnataka/tourists-prefer-tent-stays-and-homestays-in-kodagu-1036459.html). Older reports conflict: 288 registered of 1,000+ operating; industry 2,000-3,000 vs department 1,200-1,400 — [Deccan Herald, illegal homestays in Kodagu](https://deccanherald.com/india/karnataka/tracking-illegal-homestays-an-uphill-task-in-kodagu-533002.html).
- Chikkamagaluru: "only 215 homestays are registered", with a survey counting more than 500 (older report) — [Deccan Herald](https://www.deccanherald.com/only-215-homestays-are-709001.html).
- Karnataka: about 10,000 homestays, fewer than 4,000 registered (report date not confirmed) — [Construction World](https://constructionworld.in/latest-construction-news/real-estate-news/only-40-of-homestays-are-registered-in-karnataka/60535).
- Karnataka Tourism publishes an official homestay list — [karnatakatourism.org official homestay list](https://karnatakatourism.org/kn/blogs/official-karnataka-homestay-list) (format and completeness not checked).

### Inferences
- OSM captures a small fraction of lodging in Kodagu/Chikkamagaluru (tens of features vs hundreds to thousands of homestays district-wide; the 10 km radius is not the whole district, but the gap is still large). A public count from OSM alone would understate supply and mislead investors.
- Gokarna and Hampi have far denser OSM lodging data, plausibly because foreign backpackers and mappers are active there (inference, not verified).
- Only 7 attraction-type features within 10 km of Madikeri suggests attractions (Abbey Falls, Raja's Seat, the fort, temples) are often tagged with other keys (`natural=waterfall`, `historic=*`, `amenity=place_of_worship`, `leisure=park`) or missing; a real query must widen the tag set.
- OSM has no popularity or price field; it can give "what is there and of what type" (`tourism=hotel` vs `guest_house` vs `chalet`), not demand or price level.
- For production, the defensible path is a self-hosted Overpass (or a periodically refreshed India/Karnataka extract from Geofabrik in PostGIS), with "© OpenStreetMap contributors" shown next to any number or list. Showing a count is very likely a Produced Work needing attribution, not a share-alike trigger, but that is an inference from the guideline text, not a stated rule.

### Gaps
- Sakleshpur, Mysuru, Kabini, Udupi and Nandi Hills were in the query but the server failed before it ran; no OSM counts for them.
- No independent count of hotels/resorts (as opposed to homestays) per town was found to benchmark OSM against.
- The OSMF "Produced Work" guideline and the ODbL text were not opened.

## 3. Official tourism statistics: Karnataka district arrivals and Ministry of Tourism state data

### Takeaway
The Ministry of Tourism publishes state-level domestic and foreign tourist visits (latest full detail: India Tourism Data Compendium 2025 covering 2024; provisional 2025 totals on its beta dashboard), in PDF and a "State Wise Report" download, but no district level. Karnataka district figures exist only as numbers quoted by district tourism officials in the press (no downloadable district table was found on karnatakatourism.org), and they are site footfall counts inflated by temple visits, not overnight tourists.

### Cited Findings
**National / state (Ministry of Tourism)**:
- India Tourism Data Compendium 2025 (PDF, published September 2025) is the state-wise source for 2024 — [Compendium 2025 PDF](https://tourism.gov.in/sites/default/files/2025-09/India%20Tourism%20Data%20Compendium%202025_1.pdf).
- 2024 domestic tourist visits: 2,948.19 million (2023: 2,508.82 million); Uttar Pradesh 646.8 million (+35.17%), Tamil Nadu 306.8 million (+7.28%), Karnataka 304.6 million (+7.20%) — [Deccan Herald summary of the Compendium](https://www.deccanherald.com/amp/story/india%2Findias-go-to-holiday-destinations-top-10-most-visited-states-in-2024-25-by-domestic-tourists-3818090) (secondary; figures not read from the PDF directly).
- Ministry documents conflict on 2023: a March 2026 PIB release gives 2.51 billion domestic visits; a late-2025 Parliament answer cites 1.62 billion — [PIB release](https://pib.gov.in/PressReleasePage.aspx?PRID=2240657); [Lok Sabha answer](https://tourism.gov.in/sites/default/files/2025-12/usq.1373%20for%2008.12.2025.pdf) (via search summary).
- Foreign Tourist Arrivals 2024: 9.95 million per PIB (another Parliament answer says 9.2 million; the Compendium's ~20.94 million counts foreign tourist VISITS, not arrivals) — [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2240657) (via search summary).
- Ministry Annual Report 2025-26 lists 4,132.8 million domestic tourist visits (provisional) — [Annual Report 2025-26 PDF](https://tourism.gov.in/sites/default/files/2026-02/Ministry%20of%20Tourism%20Annual%20Report_2025-26_english_0.pdf) (via search summary).
- Ministry data dashboard (labelled Beta): domestic visits 4,287 million (+45.55% YoY) and foreign tourist visits 25.27 million (+21.36%); domestic series 2017-2025, inbound 2015-2025, monthly FTAs Jan-Aug 2026; state-wise domestic/foreign visits and accommodation counts as charts; download = a "State Wise Report" link (format not stated); no API and no district level mentioned; contact tourism.mrd@nic.in — [data.tourism.gov.in dashboard](https://data.tourism.gov.in/dashboard).
- A March 2026 Lok Sabha answer carries a state-wise annexure for 2016-2025 — [Lok Sabha answer, 16 Mar 2026](https://tourism.gov.in/sites/default/files/2026-03/usq.3886%20for%2016.03.2026.pdf) (via search summary; not opened).

**Karnataka state**:
- Karnataka Tourism says domestic visitors rose from 8.6 million in 2002 to 284.1 million in 2023 — [Karnataka Tourism timeline page](https://karnatakatourism.org/en/karnataka-timeline).
- 4.85 lakh foreigners visited the state's tourist destinations in 2024; Koppal district (Hampi side) is an exception with a big rise in foreign arrivals over six years — [Deccan Herald](https://www.deccanherald.com/india/karnataka/karnataka-foreign-tourist-footfall-yet-to-reach-pre-covid-levels-koppal-bucks-trend-3447315) (via search summary).

**Karnataka districts (press-reported official figures)**:
- Kodagu: 45.72 lakh visitors in 2024, up from 43.99 lakh in 2023 per the tourism department — [Travel And Tour World](https://www.travelandtourworld.com/news/article/indias-kodagu-draws-45-72-lakh-visitors-in-2024-cementing-its-reputation-as-one-of-the-countrys-premier-travel-destinations/); the original Kodagu Express report ([link](https://www.kodaguexpress.com/post/kodagu-coorg-draws-record-45-72-lakh-tourists-in-2024-up-from-43-99-lakh-in-2023)) now returns 404; another report gives 2023 as 43.69 lakh (search summary).
- Udupi: 5.78 crore tourists in 2024, including 77,312 foreign visitors — [Deccan Herald](https://www.deccanherald.com/india/karnataka/mangaluru/tourist-footfall-rises-in-dakshina-kannada-udupi-as-temples-beaches-draw-crowds-3882930) (search snippet; the page returned 403 to the fetcher).
- Dakshina Kannada: 6,53,39,542 domestic and 6,115 foreign tourists in 2025 per Tourism Department figures — [NewsKarnataka, Feb 2026](https://newskarnataka.com/mangaluru/tourist-footfall-rises-steadily-in-dakshina-kannada-and-udupi/02022026/) (search snippet).
- Indiastat publishes district tourism tables for Karnataka districts (e.g. Mysore domestic tourists), behind a paid subscription — [indiastatdistricts Mysore](https://www.indiastatdistricts.com/karnataka/mysore/tourism/domestictourists) (only titles seen).
- Kerala, by contrast, publishes annual district-wise tourist statistics PDFs (2024 and 2025 editions) — [Kerala Tourism statistics 2024](https://www.keralatourism.org/tourismstatistics/tourists_statistics_202420250926131606.pdf).

### Inferences
- Karnataka's 2023 figure on its own site (284.1 million) and the Compendium's 2024 figure (304.6 million, +7.20%) agree: 304.6 / 1.072 ≈ 284.1. So the state series is internally consistent.
- District "tourist" numbers are visit counts at sites, dominated by temples: Udupi's 5.78 crore and Dakshina Kannada's 6.5 crore are many times their populations. They suit a "crowd at the destination, growing x% a year" line but not "overnight guests" or room demand. Kodagu's 45.72 lakh (+3.9% on 43.99 lakh) is the cleanest leisure-destination figure found.
- For a public tool, the safe pattern is: state totals and YoY from the Ministry (cited, by year), plus a district figure only where an official is quoted, labelled "visits counted at tourist sites, as reported".

### Gaps
- No 2024 or 2025 district figures found for Chikkamagaluru (Chikmagalur/Sakleshpur side falls under Hassan for Sakleshpur), Mysuru, Hassan, Vijayanagara (Hampi), Uttara Kannada (Gokarna) or Chikkaballapur (Nandi Hills).
- No district-wise table found on karnatakatourism.org; whether the department publishes one (PDF/Excel) is unconfirmed.
- The Compendium 2025 PDF and the "State Wise Report" format were not opened; Karnataka's foreign visit figure for 2024 from the Compendium was not read.
- Licence terms for reusing Ministry data on a public page were not checked (government publications; Open Government Data licence applies only to data.gov.in datasets — background, not verified).

## 4. Search demand signals: Google Trends API, Google Ads Keyword Planner, Wikipedia pageviews

### Takeaway
Google Trends now has an official API but it is still an application-only alpha (announced July 2025; page still says alpha in December 2026), with no published pricing or public-display terms. Keyword Planner volumes via the Google Ads API need an Ads account and developer token. Wikipedia pageviews are free (CC0), easy and work today, but they fell sharply for every Karnataka place tested in 2023-2025, which looks like a Wikipedia-wide traffic drop rather than falling demand, so they suit "which attraction is more popular" more than "is demand growing".

### Cited Findings
**Google Trends API (alpha)**:
- Announced 24 July 2025; access opened "on a rolling basis to a limited number of developers"; rolling 5-year window (1,800 days); consistently scaled values (unlike the website's 0-100 per request) so separate requests can be combined; geographic breakdowns by ISO 3166-2 regions/sub-regions — [Google Search Central blog](https://developers.google.com/search/blog/2025/07/trends-api).
- Early-access page (fetched Dec 2026) still says "now accepting applications for alpha testers"; prioritises developers with a clear use case who can start soon and give feedback; daily/weekly/monthly/yearly aggregation; countries and sub-regions ("sometimes more!"); no pricing, quotas or display terms stated — [Google Trends API early access](https://developers.google.com/search/apis/trends).
- The API will not include Trending Now — [Search Engine Journal](https://www.searchenginejournal.com/google-trends-api-alpha-launching-breaking-news/551935/) (via search summary).
- No commercial pricing or GA timeline announced — [PPC Land](https://ppc.land/google-opens-alpha-testing-for-new-trends-api-targeting-developers-and-journalists/) (secondary, unconfirmed).

**Google Ads Keyword Planner via the Google Ads API** — [GenerateKeywordHistoricalMetrics docs](https://developers.google.com/google-ads/api/docs/keyword-planning/generate-historical-metrics):
- Returns average monthly searches (last 12 months or a chosen range), approximate monthly volumes for up to the past 4 years, competition level and index (0-100), top-of-page bid ranges (20th/80th percentile), average CPC (legacy). Up to 10 geo target constants per request, max 10,000 keywords per request. Close variants are merged.
- The page does not state developer-token access level, spend requirements, rounding for low-spend accounts or rate limits.
- Internal note: HAIP's own CLAUDE.md already lists a Keyword Planner research feed (Google Ads API, "unverified") with optional env `GOOGLE_ADS_DEVELOPER_TOKEN/CLIENT_ID/CLIENT_SECRET/REFRESH_TOKEN/CUSTOMER_ID` in the Marketing Studio research sources — [project CLAUDE.md](file:///Users/sharatchandra/Desktop/Niva/Haip-master/CLAUDE.md).

**Wikipedia Pageviews API**:
- Data from the Analytics API is CC0 1.0; a User-Agent header is required; "no fixed limit" but clients that endanger stability may be blocked; bulk dumps available — [Wikimedia Analytics API access policy](https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/documentation/access-policy.html) (via search summary). Specific req/s figures quoted by third parties (25 or 100 req/s) conflict and are unverified — [Phabricator T219857](https://phabricator.wikimedia.org/T219857) (via search summary).
- Own query (endpoint `wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/<Article>/monthly/20230101/20251231`, summed by year; responses carried `cache-control: max-age=14400`) — [Wikimedia Pageviews API](https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/Madikeri/monthly/20230101/20251231):
| English Wikipedia article | 2023 | 2024 | 2025 |
|---|---|---|---|
| Madikeri | 72,048 | 68,558 | 55,381 |
| Chikmagalur | 256,371 | 136,733 | 77,461 |
| Sakleshpur | 82,839 | 48,295 | 30,695 |
| Hampi | 636,473 | 452,235 | 225,905 |
| Gokarna | 987 | 1,104 | 987 |
| Kabini | 1,860 | 1,710 | 1,303 |

### Inferences
- The Wikipedia declines (Hampi -64%, Chikmagalur -70% over 2023-2025) are far steeper than the official visitor trend (Karnataka +7.2% in 2024; Kodagu +3.9%). They most likely reflect fewer human visits to Wikipedia overall (AI answers, changed bot filtering) — not confirmed. So pageviews should be shown as relative popularity between attractions in the same period, never as tourism growth.
- "Gokarna" and "Kabini" returned tiny counts, likely because they are disambiguation pages or redirects; the right titles (e.g. "Gokarna, Karnataka", "Kabini River") must be resolved via Wikidata/search first (inference; not checked).
- For a YoY "demand is growing" line, Google Trends API (if access is granted) or Keyword Planner monthly volumes are the right tools; neither is available without applying/an Ads account.

### Gaps
- Google Trends API: whether HAIP could get alpha access, quotas, pricing, city-level or district-level geo for India, and whether results may be shown publicly — all unknown. Unofficial scraping of the Trends website (e.g. pytrends) is not an official route (background knowledge; ToS not checked).
- Keyword Planner: minimum spend/access level for unrounded volumes via API, whether India city/district geo targets exist (the geotargets list was not opened), and Google Ads API terms on showing Keyword Planner data to the public — not confirmed.
- Wikimedia's current global API rate-limit page was not opened.

## 5. India platforms with place-level tourism demand (OTA trend reports, state dashboards)

### Takeaway
No India platform offers place-level demand data as a feed or API. OTA "trend reports" (MakeMyTrip, others) are press releases with occasional named destinations (Coorg appears in MakeMyTrip's top-20 domestic list for year-end 2024), and the only official dashboard (data.tourism.gov.in) stops at state level.

### Cited Findings
- MakeMyTrip's year-end 2024 report put Coorg in its top 20 domestic destinations, with Munnar, Ooty and Coorg named among southern hill stations — [Business Standard, Dec 2024](https://www.business-standard.com/industry/news/year-end-travel-trends-india-goa-uae-solo-premium-report-124121700689_1.html) (via search summary).
- MakeMyTrip's first India Travel Trends Report (April 2024) — [Skift](https://skift.com/2024/04/22/how-indians-are-traveling-now-takeaways-from-makemytrips-first-trend-report); an older edition listed Mysore, Coorg and Mangalore among the most-searched destinations for Bangalore travellers (via search summary).
- A claimed 480% year-on-year booking rise for Coorg in summer 2025 and "rising curiosity" for Chikmagalur appear only in a travel blog summarising a report — [GetBoat blog](https://blog.getboat.com/news/indian-travel-trends-2025) (secondary; unverified against MakeMyTrip).
- MakeMyTrip's 2025 year-end coverage focused on leisure (75.3%) vs pilgrimage (24.8%) travel; no Coorg/Chikmagalur figures seen — [search summary of 2025 coverage](https://curlytales.com/thailand-beats-uae-to-become-most-booked-international-destination-in-reveals-report).
- Ministry of Tourism dashboard: state-level only, beta, "State Wise Report" download — [data.tourism.gov.in](https://data.tourism.gov.in/dashboard).
- Kerala publishes district-wise annual statistics PDFs; no Karnataka equivalent was found — [Kerala Tourism statistics 2025](https://www.keralatourism.org/tourismstatistics/tourists_statistics_202520260507114657.pdf).

### Inferences
- OTA report figures can be quoted (with source and date) as colour on a place page, but they are irregular, unsourced at place level, and often percentages without a base; not a basis for computed numbers.
- The practical demand stack for a public page today: Ministry state totals + YoY (official), district site-footfall where an official is quoted, Google `userRatingCount` (or Wikipedia pageviews) for attraction popularity, and HAIP's own first-party signals (enquiry volume by destination from its tenants) once aggregated and anonymised.

### Gaps
- No Booking.com, Airbnb, Agoda or Goibibo India place-level trend data was found in this session (not searched individually; session limit reached).
- No Karnataka state tourism dashboard with district or monthly arrivals was found.
- MakeMyTrip primary press releases were not opened; the Coorg 480% figure remains unverified.
