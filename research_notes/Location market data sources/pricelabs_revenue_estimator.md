# PriceLabs Revenue Estimator: API and website widget (read 15 Dec 2026)

Pages the owner sent, read in the built-in browser: hello.pricelabs.co/revenue-estimator-pro, help.pricelabs.co "Market Dashboard vs Revenue Estimator Pro", hello.pricelabs.co/ai-for-revenue-management. Followed from them: help article "Add Revenue Estimator Widget to Your Website" and developers.pricelabs.co/revenue-estimator-api/api-reference/overview (FAQ Q1-Q17).

## Takeaway
PriceLabs sells a Revenue Estimator **API and website widget made for showing estimates to a website's visitors**. Its own FAQ allows storing results and showing them again, with your own branding, as long as "Powered by PriceLabs" stays visible; only reselling raw data is banned. This corrects the earlier note (str_hotel_market_data_apis.md) that PriceLabs has "no market-data API and no right to republish": that is true of the Market Dashboard, not of the Revenue Estimator API.

## What the API gives (Version 2)
- Input: bedrooms + address (or lat/lng) + currency; optional `filters` JSON (pool, hot tub, bathrooms, ratings, review count, max guests).
- Output: revenue, ADR and occupancy for that bedroom count, by month, at the 25th, 50th, 75th and 90th percentile. Annual = sum of monthly medians; range = sum of 25th and 75th.
- Method: about 350 nearby Airbnb listings with the same bedroom count (or ±1); a month counts listings active > 75% of it and bookable > 50% (owner blocks < 50%). Last 365 days.
- From 15 Sep 2026 estimates include Airbnb's commission (host-only fee). Cleaning fees and taxes excluded.
- No listings nearby = zero values (still billed). About 6-8 s per call for 350 listings. 1,000 requests an hour.
- Data source: Airbnb and Vrbo only. No hotels or resorts. No listing count, type mix or year-on-year in this API (those are in the Market Dashboard, which has no API).

## Price and access
- Trial: 20 free calls. Plan 1: US$75 a month minimum, 100 searches, then US$0.75 each. Plan 2: US$249, 500 searches, then US$0.50. Unused searches expire monthly. Only successful responses are billed. Custom annual plan on request.
- Access: a PriceLabs account, then email support@pricelabs.co asking to enable API access with the website domain and plan. Widget: same email to allowlist the domain, then a div + their script tag (their look, not ours).
- Revenue Estimator Pro (staff tool, PDFs) is separate: US$10/45/125 a month for 2/15/50 estimates.

## Licence (FAQ, verbatim points)
- Q16: "You can store the output of the Revenue Estimator API and reuse it. Only the direct reselling of raw data is prohibited."
- Q17: own branding allowed; "A 'Powered by PriceLabs' attribution is mandatory and must remain visible."
- Not read: PriceLabs' full API terms of service. Read them before launch.

## Not confirmed
- Coverage and accuracy in Karnataka towns (Madikeri, Chikmagalur, Sakleshpur, Kabini, Hampi). PriceLabs says markets under ~300 listings are noisy (earlier note). Test with the 20 free calls before paying.
- Whether the response says how many listings it used (needed to hide thin towns).

## Athena page (AI for revenue management)
PriceLabs' AI analyst inside its own product, free in beta: agents such as Underperforming Listings Scanner, Fast-Filling Dates Alert, Neighborhood Intel, Revenue Potential Analyzer, Low Booking Diagnosis; every change waits for Accept/Review/Reject. Not a data source for HAIP. Relevant as a pattern: "Low Booking Diagnosis" ≈ our "My property is open" tab; "Revenue Potential Analyzer" ≈ our planning tab; the accept-before-change rule matches HAIP's AI Executive.
