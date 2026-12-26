# Operating benchmarks for small leisure hospitality in India (Karnataka first)

Scope: boutique resorts, nature/wildlife retreats, homestays and small hotels (about 4 to 40 keys). Researched 14 Dec 2026.

How to read the tags on each finding:
- **Type**: MEASURED (reported performance data), SURVEY, FORECAST (a projection or feasibility study), MODELLED (scraped or estimated by a data vendor), OPINION (vendor blog, news claim with no named source).
- **Class**: what kind of property the number covers. Most audited Indian data covers branded/chain hotels (CoStar, Hotelivate, HVS). Nothing below is audited data for small independents in Karnataka; where a figure is branded-only it says so.
- **[page read]** = I read the source itself (for the big PDFs, the extracted text). **[search summary]** = the figure came from a search-engine summary of the page, and I could not open the page myself. Treat these as one notch weaker.

Context for the report writer: HAIP's current seed file `backend/app/data/roi_benchmarks/ka-2026-10-sample-v1.json` uses these SAMPLE values: ADR ₹3,000-14,000 by type and size; base occupancy hotel 0.62, urban retreat 0.55, rural retreat 0.48, farmhouse 0.40, event space 0.35; running costs 32-42% of revenue; OTA share 0.15-0.45; leisure-place ADR x1.2. The Inferences sections compare these with the sourced numbers.

## 1. ADR and occupancy, 2024-2026, by place and class

### Takeaway
Measured all-India data (branded/chain hotels only) puts 2025 occupancy at 63-68% and ADR at about ₹8,400-9,000. India's "key leisure markets" run lower: 56.4% occupancy at ₹9,539 ADR in CY2025. The midscale/economy tier is 56.7% at ₹4,049. Karnataka-specific measured data for small leisure properties does not exist in public sources. The closest figures are short-term-rental data (Coorg about 33% at about ₹3,250; Chikmagalur about 22% at about $61) and the state-run Jungle Lodges & Resorts (178,838 bed-nights, ₹128 cr turnover in FY2024-25).

### Cited Findings

**All-India headline (branded/chain samples)**
- CY2025, all India: occupancy 64% (+1.1 pts), ADR ₹8,624 (+8.6%), RevPAR ₹5,522 (+10.8%). The occupancy trend was 64% (2019), 61% (2023), 63% (2024), 64% (2025). MEASURED. Covers hotels reporting to CoStar, aggregator-operated hotels included, timeshare excluded. Horwath HTL India Market Report 2025, published Feb 2026 [page read] — [Horwath HTL](https://horwathhtl.com/wp-content/uploads/2026/02/HHTL-India-Market-Report-2025.pdf)
- CY2025, all India: occupancy 63-65%, ARR ₹8,500-8,700, RevPAR ₹5,400-5,600. The page does not define the sample. MEASURED/estimate. HVS ANAROCK India Hospitality Industry Overview 2025 [page read] — [HVS ANAROCK](https://www.hvs.com/article/10451/hvs-anarock-india-hospitality-industry-overview-2025/)
- FY2025-26, 2,168 branded hotels / 209,180 rooms: occupancy 68.1% ("broadly steady"), ADR ₹8,962 (+6.4%), RevPAR ₹6,099 (+6.2%). About one in four hotels saw RevPAR fall. MEASURED, branded only. Hotelivate-Savills 2026 Indian Hospitality Trends & Opportunities, Nov 2026 [page read] — [Hospitality Net](https://www.hospitalitynet.org/report/4135491/the-2026-indian-hospitality-trends-opportunities-report)
- FY2024-25, branded hotels: occupancy 68%, ADR ₹8,432 (about $102), RevPAR about $69. Tier 1 cities 75.2%. Tier 2 ADR about $84, Tier 3 about $85, with RevPAR about $57 and $48. MEASURED, branded, Hotelivate. Secondary report [search summary] — [Asian Hospitality](https://www.asianhospitality.com/india-hotel-occupancy-rate-2025/)
- November 2025: occupancy rebounded to 72-74%, ARR up 15-17% month on month and 10-12% year on year, led by metro and leisure markets. MEASURED, HVS ANAROCK Monitor [search summary] — [HVS ANAROCK Monitor Nov 2025](https://www.hospitalitynet.org/opinion/4130013.html)

**By market tier and segment, CY2025 (Horwath HTL / CoStar, MEASURED, chain-heavy sample)** — [Horwath HTL](https://horwathhtl.com/wp-content/uploads/2026/02/HHTL-India-Market-Report-2025.pdf)
- "Key Leisure Markets" (Rajasthan, Kerala, Goa, Himachal, Uttarakhand, Agra, Amritsar): occupancy 56.4% (+0.9 pts), ADR ₹9,539 (+3.5%), RevPAR ₹5,378. Leisure headwinds named: demand diverted to the Maha Kumbh, Op Sindoor, climate, IndiGo disruptions, and "demand dilution in Goa due to rate and cost competitiveness & visitor fatigue".
- "Others" (business towns, state capitals, smaller leisure and pilgrim markets outside the top 10): occupancy 59.8%, ADR ₹4,819, RevPAR ₹2,883.
- Top 10 markets: occupancy 69.8%, ADR ₹9,711.
- By segment, all India: Midscale-Economy 56.7% at ₹4,049 ADR; Upscale-Upper Midscale 65.9% at ₹6,942; Luxury-Upper Upscale 68.1% at ₹13,379.
- The report notes the midscale/economy demand is served by "consistent quality chain hotels rather than independent hotels". Independent hotels are not broken out.
- Bengaluru CY2025: occupancy 66.8% (chart reads 67%), ADR about ₹9.6k, RevPAR about ₹6.4k. Supply is up 4.7k rooms (+32%) since 2019, and the report says "weekends and holiday periods are a challenge" for the city. North Bengaluru: 66.5% at ₹12.5k.
- Goa CY2025: occupancy 65.3%, market-wide ADR ₹10.3k, luxury-upper upscale ADR ₹15.8k (-2.7%). Group business is 29% of Goa demand.
- Hill resorts (luxury and upper upscale, North India hills): occupancy "generally in the low to mid-50's". ADRs rose from ₹13.3k to about ₹20k. Upper-tier supply is only about 1.5k rooms, with 700-800 rooms of demand.

**Karnataka-specific**
- Jungle Lodges & Resorts (JLR), the Karnataka state-owned wildlife/nature resort company (19 lodges and resorts, 5 nature camps, 1 hotel; full-board packages with safaris). Bed-nights, turnover and profit after tax: FY2018-19 85,042 / ₹61.96 cr / ₹5.73 cr; FY2022-23 172,479 / ₹115.01 cr / ₹20.7 cr; FY2023-24 181,627 / ₹130.36 cr / ₹27.29 cr; FY2024-25 (provisional) 178,838 / ₹128.36 cr / ₹25.75 cr. MEASURED, from JLR's own Nov 2025 introduction deck [page read: extracted text] — [JLR deck, MCRHRDI](https://mcrhrdi.gov.in/2025/splfc2025/weeks/week6/JLR%20Intro%202025%20Nov%2019.pdf)
- Kabini River Lodge, Bandipur Safari Lodge and River Tern Lodge (Bhadra) together bring in nearly 55% of JLR revenue. News report [search summary; the page returned 403] — [Deccan Herald](https://www.deccanherald.com/india/karnataka/among-jungle-resorts-kabini-river-lodge-ensures-steady-cash-flow-3535050)
- Coorg short-term rentals (Airbnb-type), Feb 2024 to Jan 2025: median occupancy 33%, ADR ₹3,254. MODELLED (scraped listing data) [search summary] — [Airbtics](https://airbtics.com/annual-airbnb-revenue-in-coorg-india)
- Chikkamagaluru district short-term rentals, trailing 12 months (revenue page dates it June 2025 to June 2026): 22% average occupancy, $61 ADR, 1,426 active listings. MODELLED [search summary; the page returned 403] — [AirDNA](https://www.airdna.co/vacation-rental-data/app/in/default/chikkamagaluru-district/overview)
- Kodagu short-term rentals, June 2025 to June 2026: occupancy +12.0%, RevPAR -23.0% year on year. MODELLED [search summary] — [AirDNA Kodagu](https://www.airdna.co/vacation-rental-data/app/in/default/kodagu/seasonality)
- Coorg homestays average "Rs 5,500 per night" with breakfast and one plantation activity included. OPINION (travel blog, 2026) [search summary] — [Happyfares](https://happyfares.in/blog/coffee-tourism-india-coorg-chikmagalur-wayanad-2026/)
- Long-weekend demand around Bengaluru "doubled room rates in these areas by approximately ₹5,000 - ₹7,000 in peak weekend periods". It names Coorg, Chikmagalur, Sakleshpur, Kabini and Hampi. No source is named; the headline says "triple" while the body says "doubled". OPINION/news, 11 Sep 2026 [page read] — [Trade Brains](https://tradebrains.in/money/bengaluru-long-weekend-rush-hotel-homestay-rents-triple-in-these-5-nearby-destinations-are-property-prices-rising-too-12515718)

**Comparable coastal market (outside Karnataka)**
- Puri, Odisha (coastal leisure, Crowe Horwath HTL feasibility report, market study Dec 2021): the branded Mayfair resorts ran above 70% occupancy before Covid, with ADR about ₹8,500 in 2019-20 and about ₹11,000 after Covid. Other (independent) resorts "barely earned an aggregated ADR of Rs 4,500". Hotels under ₹2,500 ARR were left out of the competitive set. About 85% of demand is FIT/group leisure, 10% weddings, 2-3% corporate MICE. MEASURED estimates inside a FORECAST document [page read: extracted text] — [Invest Odisha feasibility report](https://investodisha.gov.in/goswift/Enclosure/1760720220823052311FeasibilityReport.pdf)

### Inferences
- In this research, Bengaluru is the only Karnataka market with measured hotel ADR and occupancy (branded only). Every other Karnataka figure is short-term-rental data, a state operator's totals, or opinion.
- Implied JLR revenue per bed-night, FY2024-25: ₹128.36 cr / 178,838 ≈ ₹7,180 per person-night. This is full board with safaris, and is per PERSON, not per room. At double occupancy that is about ₹14,000+ per occupied room-night all-inclusive. (Derived; the deck gives no room count, so occupancy cannot be calculated.)
- The Chikmagalur $61 ADR is about ₹5,400 at ₹88/$, the conversion rate HAIP uses (this conversion is my own). Short-term-rental occupancies (22-33%) are depressed by part-time and inactive listings. They should be read as a floor for homestays, not as a hotel benchmark.
- Calculator implications (inference, not sourced):
  - The seed's hotel base occupancy of 0.62 sits above branded midscale-economy (56.7%) and "Others" (59.8%). For a small independent it is probably optimistic; 0.50-0.58 is more defensible.
  - Rural retreat 0.48 and farmhouse 0.40 sit between branded leisure (56.4%) and short-term rentals (22-33%), which is plausible.
  - Leisure-market ADR in branded data (₹9,539) is about 2x the "Others" ADR (₹4,819). The seed's leisure multiplier of 1.2 is conservative for upscale product. For small independents it cannot be verified either way.
- A sensible occupancy range for established small independent leisure properties is about 40-60% annual (inference). Homestays sit at 25-45%; the low end comes from short-term-rental data.

### Gaps
- No reliable source found for ADR or occupancy specific to Mysuru, Hampi, Gokarna, Udupi, Murudeshwar, Sakleshpur or Kabini private resorts. No Karnataka Tourism Department occupancy statistics surfaced.
- No 2024-2026 data found for Lonavala, Munnar, Wayanad or Ooty (not searched in depth; Horwath reports Kerala only inside "Key Leisure Markets").
- JLR's room count, and so its occupancy, is not in the deck.
- The AirDNA pages for Karnataka could not be fetched (403), so their figures are search-summary only.

## 2. Seasonality by month and peak-to-trough ratio

### Takeaway
No measured month-by-month series for Karnataka leisure markets was found. The best structured evidence is a Horwath feasibility model for a coastal resort. It treats the July-September monsoon weekdays as "slack" (19% of the year, about 7% of demand), with stabilised occupancy of 99.5% in peak, 85% in high, 59% in shoulder and 26% in slack. Its slack ADR is about 54% below busy-period ADR. That puts peak-period RevPAR at roughly 10-12x slack-period RevPAR. Monsoon visitor drops of about 50% are reported for Kodagu. Long weekends and Diwali drive the spikes.

### Cited Findings
- Puri coastal resort model (FORECAST, branded upscale resort, Crowe Horwath HTL) [page read] — [Invest Odisha feasibility report](https://investodisha.gov.in/goswift/Enclosure/1760720220823052311FeasibilityReport.pdf)
  - The year is split into business periods: Peak 25 days (festival weekends, Dussehra, Diwali, Christmas-New Year, wedding dates); High 141 days; Shoulder 131 days; Slack 68 days ("weekdays during the monsoon period of July – Sep").
  - Stabilised occupancy (year 5) by period: Peak 99.5%, High 85.0%, Shoulder 59.2%, Slack 25.6%, overall 65.7%. Year 1: 75.0% / 60.0% / 25.0% / 10.0%, overall 39.2%.
  - Peak and High are over 44% of the year but carry 60-73% of demand (about 60% at stabilisation). Shoulder is about 37% of days and about 32% of demand. Slack is about 19% of days and about 7% of demand.
  - Year-5 ADR by period: Peak ₹16,719, High ₹11,253, Shoulder ₹7,271, Slack ₹5,181. That is +49% (peak), -35% (shoulder) and -54% (slack) against the busy period. Year 1: ₹12,063 / ₹8,799 / ₹5,704 / ₹4,331.
- Hill destinations "draw more in summer; and the discreet in winter". A quarter of Mumbai's year is "lost to monsoons". Kerala lost Middle-East custom "through the monsoons" in 2025, and "the hills lost business" to climate events. MEASURED/commentary, Horwath HTL 2025 [page read] — [Horwath HTL](https://horwathhtl.com/wp-content/uploads/2026/02/HHTL-India-Market-Report-2025.pdf)
- August 2025: long weekends lifted leisure travel even as monsoon rains dented occupancy. October 2025: the extended Diwali weekend significantly boosted leisure bookings. November 2025: occupancy 72-74%. HVS ANAROCK Monitor series [search summary; the month-to-edition attribution was not checked on the pages] — [HVS ANAROCK Monitor Sep 2025](https://www.hospitalitynet.org/opinion/4129138.html); [HVS ANAROCK Monitor Nov 2025](https://www.hospitalitynet.org/opinion/4130013.html)
- Kodagu: a tourism department official reported "a 50% drop in visitors this monsoon season". Spots such as Dubare and Abbey Falls were closed and night traffic was shut on the Madikeri-Mangaluru highway. Publication date unclear. News [search summary] — [Curly Tales](https://curlytales.com/karnatakas-kodagu-sees-a-significant-decline-in-tourists-this-monsoon-experts-identify-104-landslide-prone-areas-in-the-district)
- Kodagu, 2024: "June this year saw a strong influx of visitors", so the monsoon is not uniformly dead. News, Aug 2024 [search summary] — [News Karnataka](https://newskarnataka.com/kodagu/kodagu-tourism-industry-shows-signs-of-recovery-after-heavy-rainfall/13082024/)
- Bengaluru-getaway destinations (Coorg, Chikmagalur, Sakleshpur, Kabini, Hampi): rates up by about ₹5,000-7,000 on peak weekends and holidays. OPINION/news, Sep 2026 [page read] — [Trade Brains](https://tradebrains.in/money/bengaluru-long-weekend-rush-hotel-homestay-rents-triple-in-these-5-nearby-destinations-are-property-prices-rising-too-12515718)

### Inferences
- Peak-to-trough from the Puri model (derived): occupancy 99.5% vs 25.6% (about 3.9x), ADR ₹16,719 vs ₹5,181 (about 3.2x), so RevPAR about 12.5x between peak-period days and monsoon weekdays. Busy period vs slack RevPAR is about 7x (85% x ₹11,253 vs 25.6% x ₹5,181).
- Season shape for a calculator (inference, by market type):
  - Hill/coffee country (Coorg, Chikmagalur, Sakleshpur): peak Oct-Feb plus long weekends and summer holidays (Apr-May). Trough mid-June to mid-Sept, deepened by landslide closures in bad years.
  - Coast (Gokarna, Udupi, Murudeshwar): peak Oct-Mar. The monsoon (Jun-Sep) is the deepest trough.
  - Wildlife (Kabini, Bandipur): peak Oct-May. Safaris continue but demand falls in the monsoon (closure practice not verified).
  - Weekend getaways near Bengaluru: weekly swing (Fri-Sat full, weekdays thin) matters more than monthly swing.
- A month-level calculator could encode three bands (peak about 1.3-1.5x the annual average, shoulder about 1.0x, monsoon trough about 0.4-0.5x) as a FORECAST-style assumption. This is labelled as an assumption, not measured data.

### Gaps
- No measured monthly occupancy or ADR series for any Karnataka market (AirDNA seasonality pages blocked; no Karnataka Tourism monthly arrivals by district found).
- No verified data on whether Kabini/Bandipur resorts close in the monsoon.
- No weekday/weekend split for Bengaluru-getaway properties.

## 3. Channel mix and OTA commissions (India, 2025-2026)

### Takeaway
There is no reliable India-specific share of room revenue through OTAs for small independents. Global independent-hotel data says 63% of bookings come via OTAs (2025). India market models put OTAs at 42-59% of online or overall accommodation. In India, MakeMyTrip/Goibibo is the top channel, then Agoda, then Booking.com. Commission levels are not published. Credible ranges are about 15-18% for Booking.com, 15-20% for Agoda, 15.5% for Airbnb host-only, and 18-40% (often quoted 22%+) for MMT/Goibibo with independents. 18% GST is charged on the commission. For rooms at or under ₹7,500, that GST can no longer be recovered as input credit, so a 18% commission costs about 21%.

### Cited Findings
- Global, independent hotels: OTAs had 63.4% of bookings in 2025, up from 61.3% in 2024. OTA cancellation rate 21.8% vs 10.6% for direct. MEASURED (90 million bookings, 180 countries; India not broken out). Cloudbeds 2026 State of Independent Hotels [search summary] — [Cloudbeds](https://www.cloudbeds.com/articles/2026-hotels-report-reveal/)
- India: OTAs hold 42.51% of the India hospitality market (2025). Third-party portals are 58.66% of the online accommodation market. MODELLED estimates that measure different things [search summary] — [Mordor Intelligence, hospitality](https://www.mordorintelligence.com/market-analysis/hospitality-and-tourism/india); [Mordor Intelligence, online accommodation](https://www.mordorintelligence.com/industry-reports/india-online-accommodation-market)
- India 2025 channel ranking across Staah channel-manager clients (thousands of properties, Jan-Dec 2025): GoMMT #1, Agoda #2, Booking.com #3, direct (Staah SwiftBook) #5, Cleartrip up two places. No percentages published. MEASURED ranking [page read] — [Indian Television / Staah](https://indiantelevision.com/mam/staah-names-india-s-top-hotel-booking-channels-of-2025-260102/)
- The Competition Commission of India found MakeMyTrip-Goibibo held 63% of the domestic online hotel market (2017 data). It penalised parity clauses (order Oct 2022) [search summary] — [PIB, CCI](https://pib.gov.in/PressReleasePage.aspx?PRID=1869330)
- MMT/Goibibo commission: Ahmedabad hoteliers said commissions had risen from 15-18% to 40-45% (2018 allegation). After a boycott, the portals assured "maximum 22 per cent for city-based hotels" (local, 2018). OPINION/claims, 2018 [search summary] — [Zee Business](https://www.zeebiz.com/india/news-ahmedabad-hoteliers-boycott-makemytrip-goibibo-on-heavy-commission-discounts-74290); [Business Standard](https://www.business-standard.com/article/companies/over-270-hotels-withdraw-week-long-boycott-against-makemytrip-goibibo-118120701028_1.html)
- 2026 compiled ranges (vendor blog, updated Aug 2026, secondary sources; it notes MMT and Booking.com do not publish rates) [page read] — [Mehman](https://mehman.io/blog/ota-commission-rates-india). OPINION/secondary:
  - MMT/Goibibo 15-40%: standalone independents 22-40%, chains 15-25%; FHRAI alleged 18-40%.
  - Booking.com 10-25%, average about 15%; Indian independents commonly 15-18%+. Visibility programmes add 2-5%. Payments by Booking.com fee 1.1-3.1%. A Genius 10% discount on a 15% commission comes to about 23.5% effective.
  - Agoda 15-20%, up to 30% reported.
  - Airbnb about 15-16% host-only; split fee about 3% host-side.
  - OYO: franchise/revenue share, historically 20%+.
- Other vendor pages give Booking.com 15-18% and Agoda 15-22%. They agree that 18% GST is charged on commission, so 18% becomes about 21.2% all-in when it cannot be credited. OPINION [search summary] — [MyHomestay.ai](https://myhomestay.ai/blog/ota-commission-guide-india); [Jhattse](https://blog.jhattse.com/hotel-ota-commission-rates-india-2026/)
- Airbnb: from 27 Oct 2025 hosts using a PMS/channel manager moved to a single 15.5% host-only fee. Single-fee hosts without software moved from 15% to 15.5% on 1 Dec 2025. The split fee (about 3% host) remains for some non-software hosts. Sources conflict on when it ends (Hostfully says 13 Apr 2026 for software hosts still on split; Hospitable says 15 Sep 2026 for non-EU). Airbnb adds GST on its fee [search summary] — [Hostfully](https://www.hostfully.com/blog/airbnb-host-fees/); [Hospitable](https://help.hospitable.com/en/articles/4703232-airbnb-service-fees-split-fee-vs-host-only-fee); [Airbnb help](https://www.airbnb.com/help/article/1857)
- Withholding: OTAs collect GST TCS at 0.5% of net value (cut from 1% on 10 Jul 2024) and income-tax TDS u/s 194-O at 0.1% (cut from 1% on 1 Oct 2024). Both are creditable, not costs [search summary + page read] — [Online Hotelier](https://www.onlinehotelier.com/guides/compliance/tds-tcs.html); [Mehman](https://mehman.io/blog/ota-commission-rates-india)

### Inferences
- Since 22 Sep 2025, rooms at or under ₹7,500 carry 5% GST WITHOUT input tax credit (see question 6). The 18% GST on the OTA's commission invoice therefore becomes a real cost for that inventory: an 18% commission costs about 21.2% of room revenue, and 22% about 26%. Above ₹7,500 (18% with ITC) it is recoverable. Hotels with both tariff bands credit proportionately. This is my reading of the rate rule; confirm with a tax adviser.
- Effective blended OTA cost for a small Karnataka independent, as a calculator range (inference): about 18-25% of OTA room revenue including non-creditable GST. Use about 21% as the likely case.
- The seed's OTA share of 0.30-0.45 is below the global independent figure (63%) and within India's modelled 42-59%. For a new property with no repeat guests or brand, 0.50-0.65 in year 1 is more realistic (inference).

### Gaps
- No primary MMT/Goibibo or Booking.com India rate card (neither publishes one). No FHRAI 2025-26 statement with figures was found.
- No India-specific OTA share of room revenue for independent leisure properties. Staah's report gives a ranking only.

## 4. Operating cost structure, GOP and EBITDA margins

### Takeaway
Branded Indian hotels earn GOP margins of about 45-47% (2024) and listed hotel companies about 33-38% EBITDA. A Horwath model for a new 115-key branded resort runs from 25% GOP / 21% EBITDA in year 1 to 46% GOP / 40% EBITDA by year 5. Its undistributed costs are about 25% of revenue at stabilisation: admin 5.4%, marketing 6.8%, maintenance 5.6%, energy 6.4%. Food cost is 21-26% of F&B revenue. State-run JLR earned a 20% PAT margin in FY2024-25. No reliable cost breakdown exists for small independent leisure properties or homestays.

### Cited Findings
- Indian hotel sector GOP 46.4% in 2024 (+0.8 pts on 2023). MEASURED/survey, branded. HVS ANAROCK India Hospitality Industry Overview 2024 [search summary] — [HVS ANAROCK 2024](https://www.hvs.com/Print/HVS-ANAROCK-India-Hospitality-Industry-Overview-2024?id=10158)
- CY2024 GOP: 47% luxury, 45% all segments. Employee cost plus power and fuel are "nearly 22% of total revenue" for luxury hotels (2023 data, HVS ANAROCK survey). SURVEY, branded. Reproduced in The Leela's industry report, May 2025 [search summary; the PDF was too large to fetch] — [The Leela industry report](https://www.theleela.com/prod/content/assets/2025-05/Industry%20Report%20(Update)%20-%2009May2025.pdf?VersionId=5Q4MxYyh.N5k.D.0YSmeQb4ITqh1m0lL)
- Listed Indian hotel companies (from listed companies' investor reports): total revenue ₹215 bn (FY24), ₹272 bn (FY25), ₹113 bn (H1 FY25), ₹138 bn (H1 FY26); EBITDA ₹81 bn, ₹103 bn, ₹37 bn, ₹47 bn. That is about 38%, 38%, 33% and 34% EBITDA (my arithmetic from the chart values). MEASURED, large listed chains [page read] — [Horwath HTL](https://horwathhtl.com/wp-content/uploads/2026/02/HHTL-India-Market-Report-2025.pdf)
- FHRAI/Hotelivate survey of 475 hotels, 2017-18: GOP comparable with 2016-17, EBITDA lower "on account of higher management fees and other fixed charges". SURVEY, older (2018) [search summary] — [Hospitality Net](https://www.hospitalitynet.org/news/4092051/india-hotel-survey-reveals-key-findings-regarding-performance-opportunities-profitability)
- Mahindra Holidays & Resorts (Club Mahindra, timeshare-led leisure resorts), FY25: resort occupancy 84% on an expanded base; consolidated EBITDA ₹708 cr at a 24.3% margin (includes the Finnish subsidiary). The Q4 FY25 margin is reported elsewhere as 26.3%. MEASURED, listed [search summary] — [AlphaStreet transcript](https://alphastreet.com/india/mahindra-holidays-resorts-india-limited-mhril-q4-2025-earnings-call-transcript); [Devdiscourse](https://www.devdiscourse.com/article/business/3359140-mahindra-holidays-reports-revenue-dip-but-growth-in-resort-revenue-and-inventory-expansion)
- JLR (Karnataka, state-owned nature resorts), FY2024-25 provisional: turnover ₹128.36 cr, PAT ₹25.75 cr (about 20.1% PAT margin, my arithmetic). FY2023-24: ₹130.36 cr and ₹27.29 cr (about 20.9%). About 90% of resort staff are local. MEASURED [page read] — [JLR deck](https://mcrhrdi.gov.in/2025/splfc2025/weeks/week6/JLR%20Intro%202025%20Nov%2019.pdf)
- Puri 115-key upscale resort model. FORECAST, branded, Crowe Horwath HTL [page read] — [Invest Odisha feasibility report](https://investodisha.gov.in/goswift/Enclosure/1760720220823052311FeasibilityReport.pdf)
  - Departmental costs:
    - Rooms expense ₹850 per occupied room (Y1) to ₹985 (Y5); 20.8% to 16.3% of rooms revenue.
    - F&B department expense 53.5% (Y1) to 42.1% (Y5) of F&B revenue. Outlet food cost is 26% to 24% of outlet revenue, banquet food cost 23% to 21%, other outlet expenses 11% to 10%.
    - Minor departments (spa, laundry) 70.7% to 50.2% of their revenue.
  - Payroll: 127 staff (Y1) to 138 (Y5) for 115 keys, about 1.1-1.2 per key. Average ₹3.24 lakh per person per year (Y1) to ₹3.89 lakh (Y5). Total ₹44.4 mn to ₹75.3 mn, which is about 24% of revenue in Y1 and about 14% in Y5 (my arithmetic).
  - Undistributed costs, % of total revenue, Y1 to Y5:
    - Admin & general 9.6% to 5.4%
    - IT/communication 2.1% to 1.1%
    - Marketing 11.3% to 6.8%
    - Property operation & maintenance 4.4% to 5.6%
    - Energy 11.4% to 6.4% (heat, light and power ₹2.4 lakh per available room in Y1)
    - Total 38.8% to 25.3%
  - GOP 25% (Y1), 36%, 42%, 45%, 46% (Y5).
  - Management fees 3% to 6% (2% base plus 4-8% of adjusted GOP); property tax and insurance 1-2%.
  - EBITDA 21% (Y1), 31%, 36%, 39%, 40% (Y5). Replacement reserve 2% rising to 4% of revenue, giving 36% EBITDA after reserve at stabilisation.
- In most hotel operations, 60-70% of revenue goes on operating expenses. OPINION, generic, not India-specific [search summary] — [Axis Rooms](https://www.axisrooms.com/blog/hotel-business-profit-margin-india/)

### Inferences
- Branded stabilised operating costs (before management fees) are about 53-55% of total revenue (100% minus 45-47% GOP). In year 1 they are about 75% (the Puri model).
- A small independent saves the 3-6% management fee but loses scale on payroll, energy and marketing. A reasonable calculator range for total operating costs (everything above EBITDA, including OTA commission if it is not netted from revenue) is about 55-70% of revenue at stabilisation, likely about 60%. That gives an EBITDA margin of about 30-45% (inference). JLR's 20% PAT (after tax and depreciation) fits this.
- The seed's running costs of 32-42% look low IF they cover all operating costs. They are plausible only if they exclude F&B cost of sales, OTA commission and payroll, which should be checked against how the engine uses the figure.
- An indicative small-resort split, as a calculator default (inference, scaled from the branded model; label "estimate"):
  - payroll 18-25%
  - F&B cost of sales 25-35% of F&B revenue
  - energy 6-10%
  - repairs and maintenance 4-6%
  - sales and marketing (excluding OTA commission) 3-7%
  - admin/IT/insurance 5-8%

### Gaps
- No published GOP or cost breakdown for independent properties of 4-40 keys or homestays in India. No FHRAI 2023-24 or 2024-25 payroll/energy ratios were retrieved (the FHRAI survey PDFs were not reachable).
- Sterling Holiday Resorts' FY25 margins were not found.

## 5. F&B and other revenue as a share of total revenue

### Takeaway
In the only India resort model found (branded, coastal, with banquets), F&B is about 41-43% of total revenue and minor departments (spa, laundry) about 3-4%. Rooms are about 53-56%, and total RevPAR is about 1.9x rooms RevPAR at stabilisation. Full-board wildlife lodges (JLR) earn about ₹7,200 per person-night all-inclusive. No measured F&B share or experience revenue for small Karnataka properties was found.

### Cited Findings
- Puri model revenue mix (FORECAST, branded upscale resort with 4 F&B outlets and banquets) [page read] — [Invest Odisha feasibility report](https://investodisha.gov.in/goswift/Enclosure/1760720220823052311FeasibilityReport.pdf)
  - Y1 (9 months): rooms ₹101.7 mn, F&B ₹74.8 mn, minor departments ₹5.2 mn, total ₹181.7 mn. That is 56.0% / 41.2% / 2.9% (my arithmetic).
  - Y5: rooms ₹278.1 mn, F&B ₹224.0 mn, minor departments ₹22.1 mn, total ₹524.2 mn. That is 53.1% / 42.7% / 4.2%.
  - Total RevPAR ₹12,487 vs rooms RevPAR ₹6,626 at Y5.
  - Assumptions: room rates exclude breakfast and taxes (breakfast ₹300 per guest is booked as F&B). Beverage = 20% of outlet food revenue and 10% of banquet food revenue. Banquet "other" revenue = 8% of banquet F&B. Spa = 3.5% of guest-nights in year 1, rising to 7% in year 5.
  - Weddings are a planned 10% of demand, and wedding groups pay "premium room rates".
- Group business (often weddings/MICE) is 29% of demand in Goa and 33% in Jaipur, with a large rate advantage for groups in those leisure markets. MEASURED, CY2025, branded [page read] — [Horwath HTL](https://horwathhtl.com/wp-content/uploads/2026/02/HHTL-India-Market-Report-2025.pdf)
- JLR packages are full board with guided safaris and nature activities. FY2024-25 turnover ₹128.36 cr over 178,838 bed-nights (about ₹7,180 per person-night, derived). MEASURED [page read] — [JLR deck](https://mcrhrdi.gov.in/2025/splfc2025/weeks/week6/JLR%20Intro%202025%20Nov%2019.pdf)
- Coorg homestay rate of about ₹5,500 "with breakfast and one plantation activity included" (bundled pricing typical of homestays). OPINION [search summary] — [Happyfares](https://happyfares.in/blog/coffee-tourism-india-coorg-chikmagalur-wayanad-2026/)

### Inferences
- For a calculator (inference, by property type):
  - Small resort with a restaurant and no banquet hall: F&B about 20-35% of total revenue. The Puri 41-43% includes banquets and four outlets.
  - Homestay or B&B with breakfast-only or meal plans: about 10-20%.
  - Wildlife/nature lodge on full board: rooms and F&B are bundled, so F&B and activities are better modelled inside a package rate.
  - Experiences (plantation walks, safaris, spa, cooking classes) as a separate line: about 2-8% of revenue (Puri minor departments 3-4%; spa uptake 3.5-7% of guests).
- The seed's per-occupied-room-night F&B approach (`fnb_per_occupied_room_night`) can be checked against these shares. If ADR is ₹5,000, F&B at 25-35% of total revenue implies about ₹1,700-2,700 F&B per occupied room-night.

### Gaps
- No measured F&B share of revenue for small independent Karnataka resorts or homestays.
- No source on how much experiences or activities add for small leisure properties in India.

## 6. GST on room tariffs in India as of 2026

### Takeaway
Since 22 September 2025 (56th GST Council, Notification 15/2025-Central Tax (Rate), 17 Sep 2025), hotel accommodation priced at ₹7,500 or less per unit per day is taxed at 5% WITHOUT input tax credit (it was 12% with ITC). Above ₹7,500 it stays at 18% WITH ITC, and a hotel cannot choose 18% for rooms at or under ₹7,500. The old exemption for rooms under ₹1,000 ended in July 2022. Restaurant GST depends on room tariffs: a "specified premises" (any room above ₹7,500 supplied in the previous year, or opted in) pays 18% with ITC, otherwise 5% without ITC. The test uses the actual value charged, effective 1 April 2025.

### Cited Findings
- The GST Council's 56th meeting (3 Sep 2025) cut hotel accommodation at or under ₹7,500 per unit per day from 12% with ITC to 5% without ITC, effective 22 Sep 2025. Rooms above ₹7,500 stay at 18% with ITC. Finance Ministry FAQ: hotels cannot opt for 18% with ITC for rooms at or under ₹7,500. Tax news [search summary] — [CA Club India](https://www.caclubindia.com/news/finance-ministry-clarifies-hotels-up-to-rs-7500-tariff-to-pay-5-percent-gst-without-itc-25462.asp); [Deccan Herald](https://www.deccanherald.com/business/gst-bonanza-hotel-rooms-up-to-rs-7500-tariff-to-become-cheaper-drive-tourism-3711814); [Upstox](https://upstox.com/news/business-news/tax/which-hotel-rooms-fall-under-the-new-5-gst-slab-how-much-would-you-save/article-180877)
- Instrument: Notification 15/2025-Central Tax (Rate), dated 17 Sep 2025, effective 22 Sep 2025 [search summary] — [Taxscan](https://www.taxscan.in/gst/gst-on-the-hospitality-industry-in-india-everything-you-need-to-know-about-gst-20-2)
- Rooms at or under ₹1,000: the exemption was withdrawn from 18 Jul 2022 (Notification 04/2022-CT(R)); they now fall in the 5%-without-ITC band [search summary] — [Taxguru](https://taxguru.in/?p=1001266)
- Restaurant services: from 1 Apr 2025 (Notification 05/2025-CT(R)), a "specified premises" is one where accommodation above ₹7,500 per unit per day was supplied in the preceding financial year, or one the supplier opts into. Restaurant service there is 18% with ITC; elsewhere 5% without ITC. The test is linked to the actual value of supply, not the declared tariff [search summary] — [Taxmann](https://www.taxmann.com/post/blog/cbic-amends-the-definition-of-specified-premises-to-link-it-with-actual-value-of-supply-of-hotels/); [GST Council notification](https://gstcouncil.gov.in/sites/default/files/2025-01/ctr05-2025.pdf); [LookupTax](https://lookuptax.com/tax-changes/india/gst-specified-premises-hotels-2025)
- Hotels with rooms in both bands claim ITC only in proportion to turnover from the 18% units [search summary] — [Masters India](https://www.mastersindia.co/blog/gst-changes-hotel-industry-itc/)
- Indian feasibility practice quotes room rates "exclusive of any breakfast charge and taxes" [page read] — [Invest Odisha feasibility report](https://investodisha.gov.in/goswift/Enclosure/1760720220823052311FeasibilityReport.pdf)

### Inferences
- For a calculator: model ADR net of GST and add GST on top for the guest-facing price. Use 5% when the per-unit-per-day value is at or under ₹7,500, else 18%. Note that the 5% band carries no input credit, which raises effective costs (OTA commission GST, capex and opex GST on inputs are not recoverable). HAIP's existing `website_pricing` rule (5% at or under ₹7,500, else 18%) matches the current law as reported.
- Whether the ₹7,500 test applies per room per night after discounts is answered by the "actual value of supply" wording for the restaurant test. I did not read the accommodation notification itself.

### Gaps
- The primary CBIC notification text (15/2025-CT(Rate)) was not read directly; all rates above come from tax-news coverage that agrees with itself.
- No source found on whether Indian small properties typically display GST-inclusive or GST-exclusive prices to guests (OTAs commonly show "+ taxes", but I found no citable source).

## 7. Ramp-up: years to stabilised occupancy

### Takeaway
The one Indian resort feasibility found (Horwath, branded 115-key coastal resort) ramps occupancy 39% (year 1, 9 months), 50%, 58%, 64%, 66% (year 5, stabilised). Year 1 is about 60% of stabilised, year 2 about 76% and year 3 about 89%. ADR rises 4-7% a year. Measured branded data shows hotels open since before 2020-21 outperform the average (71.9% vs 68% occupancy). No ramp-up data for small independents was found.

### Cited Findings
- Puri resort model: occupancy 39.2% (FY2026, nine months), 49.8%, 58.4%, 63.7%, 65.7% (FY2030). ADR ₹8,224, ₹8,540 (+3.8%), ₹8,989 (+5.3%), ₹9,463 (+5.3%), ₹10,091 (+6.6%). Rooms RevPAR ₹3,227 to ₹6,626. Year-1 GOP 25% vs 46% at stabilisation. FORECAST, branded upscale, new supply in an under-supplied market [page read] — [Invest Odisha feasibility report](https://investodisha.gov.in/goswift/Enclosure/1760720220823052311FeasibilityReport.pdf)
- Hotels operating since before 2020-21: occupancy 71.9% vs the 68% average, ADR ₹8,701 vs ₹8,432, a 9.2% RevPAR premium. MEASURED, FY2024-25, branded, Hotelivate [search summary] — [Asian Hospitality](https://www.asianhospitality.com/india-hotel-occupancy-rate-2025/)
- Mahindra Holidays: occupancy "remained stable at 84%... on a much larger operating inventory, given... the time it takes to ramp-up operations at new properties". MEASURED/qualitative, listed [search summary] — [IIFL, Mahindra Holidays MD&A](https://www.indiainfoline.com/company/mahindra-holidays-resorts-india-ltd/management-discussions)
- JLR bed-nights grew from 85,042 (FY2018-19) to 181,627 (FY2023-24) as the network and demand grew; this is not a single-property ramp. MEASURED [page read] — [JLR deck](https://mcrhrdi.gov.in/2025/splfc2025/weeks/week6/JLR%20Intro%202025%20Nov%2019.pdf)

### Inferences
- Calculator default (inference): year 1 at 60-70% of stabilised occupancy, year 2 at 80-90%, year 3 at 90-100%, stabilised from year 3-4. Small properties with OTA listings from day one and strong weekend demand from Bengaluru may ramp faster (at the upper end) than a 115-key resort that must build group and wedding business. This is a judgement, not data.
- ADR ramp: hold year-1 ADR about 5-10% below the stabilised rate, then grow 4-6% a year (the Puri model's 3.8-6.6%; the branded all-India ADR grew 6.4-8.6% in 2025).

### Gaps
- No published ramp-up curve for small independent resorts or homestays in India or Karnataka.
- Only one feasibility study (coastal, branded, about 2022) was examined; HVS/Hotelivate resort feasibility studies with ramp tables were not publicly reachable.
