# RoadAhead — Real-World Data Source Inventory & Integration Plan

**Last reviewed:** December 18, 2026  
**Cost principle:** Zero or minimal recurring costs first; never assume an API is free without verifying terms, caching rules, and attribution requirements.  
**Legal rule:** Do **not** merge data with incompatible licensing (proprietary/non-redistributable APIs, restricted scraping) into RoadAhead's `ODbL-1.0` OpenStreetMap regional datasets. Keep external overlays strictly separated by provider and license.

---

## 1. Existing Baseline (Live Today in RoadAhead)

RoadAhead currently ships **13 verified regional OpenStreetMap packs** (`public/datasets/*.json.gz`, total `9,029,145` bytes / `8.7 MB` gzipped) generated from Geofabrik Canada extracts:

- **Services:** `96,277` locations across `fuel`, `ev_charging`, `restaurant`, `hotel`, `rest_area`, `washroom`, and `truck_stop`
- **Highway exits:** `6,748` `motorway_junction` nodes (`4,683` unambiguously linked to parent highway refs via `osm_way_relation`)
- **Snapshot dates:** `2026-12-18` (12 provinces/territories), `2026-12-01` (`YT`)
- **License:** `ODbL-1.0` (`© OpenStreetMap contributors`)
- **Live fallbacks:** OSRM (routing), Nominatim (search/reverse geocoding), Overpass API (live area fallback only; never overloaded)

---

## 2. Source Inventory by Category (A–K)

### A. Fuel station locations
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in OSM Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **OpenStreetMap / Geofabrik** (`amenity=fuel`) | Canada-wide (all 13 regions) | Snapshot (scheduled rebuilds) + live Overpass fallback | No key for Geofabrik PBF | Free; respect Geofabrik & Overpass fair use | `ODbL-1.0`, `© OpenStreetMap contributors` | **Yes** (primary source today) | **High** — already live |
| **Foursquare Open Source Places (FSQ OS Places)** | Global incl. Canada | Monthly GeoParquet refresh | Public S3 / Hugging Face | Free (open dataset) | **Apache 2.0** (attribution + license notice required) | **Separate overlay** (do not mix without ODbL legal review; safe as separate pack/layer) | **Medium-High** — strong supplement for missing rural stations |
| **NRCan Alternative Fuelling Stations Locator** | Canada-wide (alternative fuels + some retail context) | Periodic / ongoing | Bulk CSV/GeoJSON via Open Canada | Free | **Open Government Licence – Canada** | **Separate overlay** (keep attribution separate from OSM packs) | **Medium** — best paired with EV/alt-fuel |

### B. Individual station fuel prices *(Separate Data Problem)*
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **Statistics Canada Table 18-10-0001** | Major Canadian cities (city average only) | Monthly | Open Canada / StatCan Web Data Service (no key) | Free | **Open Government Licence – Canada** | **No** (store as separate regional average JSON, clearly labelled *Monthly city average*) | **Medium** — honest baseline for regional context only |
| **Canada Energy Regulator / NRCan Gasoline Report** | National & provincial summaries | Weekly / periodic | CSV / portal downloads | Free | **Open Government Licence – Canada** | **Separate overlay** (averages only) | **Medium** — context only, never station-level |
| **NSUARB (NS), IRAC (PE), NBEUB (NB) regulated price boards** | Atlantic regulated provinces only (zone min/max) | Weekly (`NS`, `NB`) / bi-weekly (`PE`) | Public web notices / tables (no modern REST API) | Free public notices; check automated access policy | Provincial public information notices | **No** (zone max/min caps only, never individual station claims) | **Low-Medium** — useful as regulated cap reference |
| **Commercial Canadian fuel APIs (e.g., Cardog, GlobalPetrolPrices, Kalibrate)** | Canada (varies by provider) | Daily / weekly | API key required | **Paid / subscription or tiered commercial** (verify current contract before adopting) | Commercial license; redistribution & caching restricted | **No** (never bundle into open OSM packs) | **Defer** — requires budget approval |
| **GasBuddy (scraping / unofficial endpoints)** | Canada-wide crowdsourced | Live | No official public free API | Restricted by ToS | **Proprietary / prohibited redistribution** | **No** | **Not suitable** — legal/ToS risk |

> **Policy:** RoadAhead **never invents station-level fuel prices**. Regional/city averages are only displayed when clearly labelled as averages with source and timestamp. The `FuelPriceObservation` schema supports a future licensed station-level provider without altering OSM records.

### C. Restaurant locations
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in OSM Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **OpenStreetMap / Geofabrik** (`amenity=restaurant,fast_food,cafe`) | Canada-wide (65,653 records currently indexed) | Snapshot + live Overpass | No key | Free | `ODbL-1.0` | **Yes** (primary source today) | **High** — already live |
| **Foursquare Open Source Places (FSQ OS Places)** | Canada-wide | Monthly | Public GeoParquet | Free | **Apache 2.0** | **Separate overlay** | **Medium-High** — good deduped supplement |
| **Provincial/Municipal restaurant inspection open data** | Major cities/regions only (patchy) | Periodic | City open portals | Free | Municipal Open Government Licences | **Separate overlay** | **Low** — fragmented coverage |

### D. Restaurant ratings and reviews *(Separate Data Problem)*
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **Google Places API (New)** | Very high across Canada | Live | API key + billing account | Per-SKU caps (approx. 1,000–10,000 free calls/mo by tier; Pro/Enterprise ~$32–$40+/1k calls after caps) | Google Maps Platform ToS — **strictly prohibits caching/storing content** except Place IDs | **No** (prohibited) | **Defer** — cost & caching restrictions conflict with offline-first design |
| **Yelp Fusion / Places API** | High in urban Canada, lower rural | Live | API key | No permanent free production tier (short trial only; paid plans ~$8–$15+/1k calls) | Yelp Terms — limits redistribution & offline storage; attribution required | **No** | **Defer** — recurring cost & offline limits |
| **Foursquare Places API (Pro/Premium)** | High in urban Canada | Live | API key | 500 free Pro calls/mo; ~$15/1k Pro calls after | Commercial API terms (more flexible caching than Google, attribution required; **OS dataset excludes ratings/tips**) | **No** (keep separate, live opt-in only) | **Defer** — requires budget approval |
| **OpenStreetMap / FSQ OS Places** | Canada-wide | Snapshot / monthly | Free | Free | `ODbL-1.0` / `Apache 2.0` | N/A — **neither contains consumer ratings or reviews** | **Not applicable for ratings** |

> **Policy:** RoadAhead **never fabricates ratings or reviews**. The `RestaurantRatingOverlay` interface keeps any future licensed rating feed completely separate from OSM location records, with source attribution, timestamp, and cache expiry rules.

### E. Public washrooms
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in OSM Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **OpenStreetMap / Geofabrik** (`amenity=toilets`, plus `toilets=yes` on stops) | Canada-wide (14,786 standalone records currently indexed) | Snapshot + live Overpass | No key | Free | `ODbL-1.0` | **Yes** (primary source today) | **High** — already live |
| **Provincial 511 Rest Area feeds (e.g., 511 Alberta)** | Selected provinces | Frequent / periodic | Free API key where required | Free, rate-limited (e.g., ~10 req/60s) | Provincial Open Government Licences | **Separate overlay** | **Medium** — adds official highway washroom status |

### F. Rest areas and service centres
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in OSM Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **OpenStreetMap / Geofabrik** (`highway=rest_area,services`) | Canada-wide (1,280 records currently indexed) | Snapshot + live Overpass | No key | Free | `ODbL-1.0` | **Yes** (primary source today) | **High** — already live |
| **511 Alberta / Ontario 511 / DriveBC** | Province-specific | Frequent / live | Free key (`ON`, `AB`) or no key (`BC`) | Free; rate limits (~10 req/60s on ON/AB) | OGL-Ontario / OGL-Alberta / OGL-BC | **Separate overlay** | **High** for ON, AB, BC highway corridors |

### G. EV charging stations
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in OSM Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **OpenStreetMap / Geofabrik** (`amenity=charging_station`) | Canada-wide (3,941 records currently indexed) | Snapshot + live Overpass | No key | Free | `ODbL-1.0` | **Yes** (primary source today) | **High** — already live |
| **Natural Resources Canada (NRCan) EV Locator** | Canada-wide | Periodic / ongoing | Bulk download via Open Canada (no key) | Free | **Open Government Licence – Canada** | **Separate overlay** (official Canadian dataset) | **High** — top P1 addition (official connector & network data) |
| **NREL / AFDC API (`country=CA`)** | Canada & US (synced with NRCan) | Live / frequent | Free instant API key | Free (standard limit ~1,000 req/hr) | U.S. Public Domain / Open Government | **Separate overlay** | **High** — great scheduled-sync or live complement |
| **Open Charge Map (OCM)** | Canada-wide crowdsourced | Frequent | Free API key (`X-API-Key`) | Free fair-use tier; mirror DB for heavy production load | Open Data / OCM Attribution Terms | **Separate overlay** | **Medium** — useful fallback; avoid hammering public API |

### H. Beaches and parks
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in OSM Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **OpenStreetMap / Geofabrik** (`natural=beach`, `leisure=park,nature_reserve`, `boundary=national_park`) | Canada-wide | Snapshot rebuild | No key | Free | `ODbL-1.0` | **Yes** — native to existing Geofabrik pipeline | **High** — zero-cost expansion in next pipeline build |
| **Parks Canada Open Data (Geo.ca / Open Canada)** | National Parks, Historic Sites, Marine Conservation Areas | Periodic | Public Esri REST / GeoJSON downloads (no key) | Free | **Open Government Licence – Canada** | **Separate overlay** | **High** — authoritative boundaries, trails, and visitor sites |
| **Provincial Park portals (BC Parks, Ontario Parks, Alberta Parks)** | Province-specific | Periodic | Public open portals | Free | Provincial OGLs | **Separate overlay** | **Medium** — strong regional enrichment |

### I. Tourist attractions and viewpoints
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in OSM Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **OpenStreetMap / Geofabrik** (`tourism=viewpoint,attraction,picnic_site,information`) | Canada-wide | Snapshot rebuild | No key | Free | `ODbL-1.0` | **Yes** — native to existing pipeline | **High** — zero-cost, immediate highway value |
| **Parks Canada Interest Points** | Federal heritage & park corridors | Periodic | GeoJSON / REST via Open Canada | Free | **Open Government Licence – Canada** | **Separate overlay** | **High** — official visitor viewpoints & markers |

### J. Road conditions, closures and construction
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in OSM Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **DriveBC / Open511 (`BC`)** | British Columbia | Live / frequent | Public JSON/XML (no key needed for basic Open511 feeds) | Free; poll via server cache, not per-client | **Open Government Licence – BC** | **No** (live overlay only; never cache in static packs) | **High** — cleanest open standard in Canada |
| **Ontario 511 (`ON`)** | Ontario | Live / frequent | Free developer key | Free; throttled (~10 calls/60s) — **must proxy & cache server-side** | **Open Government Licence – Ontario** (511 logo trademark excluded) | **No** (live overlay only) | **High** — essential for 401/400/17 corridors |
| **511 Alberta (`AB`)** | Alberta | Live / frequent | Free developer key | Free; throttled (~10 calls/60s) — proxy & cache server-side | **Open Government Licence – Alberta** | **No** (live overlay only) | **High** — covers Trans-Canada & QEII |
| **Québec 511 / Données Québec (`QC`)** | Quebec | Live / frequent | Open data / portal terms vary by feed | Free (verify feed endpoints before wiring) | Gouvernement du Québec open license | **No** (live overlay only) | **Medium-High** |
| **MB 511, SK Highway Hotline, NB 511, NS 511, Yukon 511** | Remaining provinces/territories | Live / frequent | Varies per province (public maps; check official feed access per jurisdiction) | Free public services | Provincial terms | **No** (live overlay only) | **Medium** — phased integration after BC/ON/AB |

### K. Hotels and accommodation
| Source | Coverage | Freshness | Access / Key | Pricing & Limits | License & Attribution | Store in OSM Regional Packs? | Production Suitability |
|---|---|---|---|---|---|---|---|
| **OpenStreetMap / Geofabrik** (`tourism=hotel,motel`, optional `tourism=camp_site,caravan_site`) | Canada-wide (7,096 hotel/motel records currently indexed) | Snapshot + live Overpass | No key | Free | `ODbL-1.0` | **Yes** (primary source today) | **High** — already live |
| **Foursquare Open Source Places (FSQ OS Places)** | Canada-wide | Monthly | Public GeoParquet | Free | **Apache 2.0** | **Separate overlay** | **Medium** — supplements missing rural motels |

---

## 3. Prioritized Next-Milestone Implementation Plan (Zero-Cost First)

1. **P0 — Expand Existing OSM Regional Packs (Zero new cost, zero new API keys):**
   - Add `natural=beach`, `leisure=park`, `tourism=viewpoint`, `tourism=attraction`, `tourism=picnic_site`, and `tourism=camp_site` to `pipelines/src/buildRegionalDatasets.ts` and `normalizeOsm.ts`.
   - Extend `ServiceCategory` cleanly with `attraction` / `park` / `beach` / `viewpoint` (or grouped `scenic_stop` / `park_beach` / `attraction` filter tabs).
   - Rebuild all 13 `ODbL-1.0` packs via the existing pipeline.
2. **P1 — Official EV & Parks Overlays (Zero cost, Open Government Licence – Canada):**
   - Build scheduled static pack generator for **NRCan Electric Charging & Alternative Fuelling Stations** (separate `ev-official-*.json.gz` overlay so `ODbL-1.0` and `OGL-Canada` stay legally clean).
   - Build optional **Parks Canada Interest Points** overlay along highway corridors.
3. **P2 — Provincial 511 Live Road Conditions & Closures (Zero license cost, server-cached proxy):**
   - Start with **DriveBC (Open511, no key)**, then add **Ontario 511** and **511 Alberta** (free developer keys stored strictly server-side in `process.env`, cached 2–5 minutes to respect the 10 req/60s rate limit).
   - Display as live `RoadConditionEvent` banners/markers along the active route — never stored in static offline packs, always showing `As of <timestamp>` and provincial attribution.
4. **P3 — Fuel Price Context & Licensed Provider Readiness:**
   - Optionally ingest **Statistics Canada Table 18-10-0001** monthly city regular unleaded averages strictly labelled *"Monthly city average (not station price)"* with source date.
   - Keep station-level fuel prices and restaurant ratings **deferred** behind the `FuelPriceObservation` and `RestaurantRatingOverlay` provider contracts until budget & legal approval exist for a commercial feed.

---

## 4. Legal & Licensing Guardrails
- Keep `ODbL-1.0` OpenStreetMap packs **strictly isolated** from `OGL-Canada`, provincial OGLs, `Apache 2.0`, and any future commercial feeds.
- Every record displayed in RoadAhead must identify its provider, verification label (`Verified`, `Official source`, `OpenStreetMap`, `Cached`, `User reported`, `Estimated`, or `Unverified`), and last-updated timestamp.
- Never cache or redistribute Google Places content (except Place IDs), Yelp review content, or scraped GasBuddy prices.
- Never present stale snapshots or monthly regional averages as real-time station data.
