# RoadAhead Dataset Quality Review

> **Important Scope Notice (Workspace Data Availability)**
>
> The **260,858-location Phase 6 Dataset Audit v2 bundle** is **not present in this workspace**. Only the untouched Phase 5D baseline (`public/datasets/`, generated `2026-12-19`, containing **96,277 locations + 6,748 exits = 103,025 records** across 7 core categories + `motorway_junction`) and the raw code exist here. `pipelines/output/` is not present and no Audit v2 JSON report file exists in this workspace.
>
> - **Fully verified on all 6,748 exits:** The exit count (`6,748`), exits with `highwayRef` (`4,683`), and exits without `highwayRef` (`2,065`) match Audit v2 **exactly**, so Section 3 is 100% complete and verified against live data.
> - **Partially verified (baseline only):** Boundary warnings (17 present in `public/datasets/` vs. 30 reported in Audit v2), possible duplicates (baseline `public/datasets/` checked vs. 95 reported in Audit v2), and `washroom` attribute coverage (15,284 records across all 13 regions).
> - **Blocked pending Phase 6 bundle upload:** The remaining 13 of 30 boundary warnings, the exact 95 possible duplicate pairs from the 260,858-location dataset, and the regional counts/attributes for the 9 new Phase 6 categories (`drinking_water`, `shower`, `picnic_site`, `beach`, `park`, `viewpoint`, `attraction`, `campsite`, `playground`).
>
> Companion machine-readable output: [`DATASET_QUALITY_REVIEW.json`](./DATASET_QUALITY_REVIEW.json).
> No datasets, extraction code, or normalization logic were modified.

---

## 1. Boundary Warnings Investigation

Authoritative rule verified against `src/data/regionBoundsValidation.ts`:
- `REGION_BOUNDS_TOLERANCE_DEG = 0.25` (flat on both latitude and longitude).
- All 13 region boxes match identically between `REGION_BY_CODE` and `REGIONAL_SOURCE_BY_CODE`.

### Audit v2 vs. Workspace Status
- **Audit v2 reported:** `30` approximate bounding-box warnings.
- **Inspectable in current workspace (`public/datasets/`):** **`17`** records outside the strict rectangular box (`0° < offset ≤ 0.25°`).
- **Result:** **17 / 17 pass** `checkCoordinateWithinRegionBounds` at `0.25°` tolerance. **0** fail the authoritative rule.
- **Not inspectable yet:** The remaining **13** warnings come from the newly added Phase 6 outdoor/facility records (not present in `public/datasets/`).

### All 17 Inspectable Baseline Warnings

| Region | ID | Name | Category | Coordinates (lat, lng) | Offset (°) | `0.25°` Rule | Polygon Check | Classification |
| --- | --- | --- | --- | --- | ---: | :---: | --- | --- |
| AB | `osm-node-13302983005` | TDC Cardlock | `fuel` | `60.000582, -111.880740` | `0.00058` | PASS | `AB, NT` | Border straddle / rounding |
| AB | `osm-node-2129769207` | Public Washroom | `washroom` | `60.001590, -116.980909` | `0.00159` | PASS | `AB, NT` | Border straddle / rounding |
| AB | `osm-way-1133522639` | Highway Rest Area | `rest_area` | `55.481164, -120.002738` | `0.00274` | PASS | `BC` | Neighbouring border buffer (~300 m into BC) |
| AB | `osm-way-255497892` | Anna's Restaurant | `restaurant` | `60.001427, -111.881608` | `0.00143` | PASS | `AB, NT` | Border straddle / rounding |
| BC | `osm-node-12392104803` | FLO | `ev_charging` | `60.004555, -131.188381` | `0.00456` | PASS | `YT` | Neighbouring border buffer (~500 m into YT) |
| BC | `osm-node-13062612151` | Public Washroom | `washroom` | `60.002182, -133.795505` | `0.00218` | PASS | `YT` | Neighbouring border buffer (~240 m into YT) |
| BC | `osm-node-13073356184` | Public Washroom | `washroom` | `60.005600, -128.552719` | `0.00560` | PASS | `YT` | Neighbouring border buffer (~620 m into YT) |
| BC | `osm-node-3099920914` | Public Washroom | `washroom` | `60.005657, -128.552825` | `0.00566` | PASS | `YT` | Neighbouring border buffer (~630 m into YT) |
| BC | `osm-way-1005991138` | Highway Motel | `hotel` | `60.003038, -127.922236` | `0.00304` | PASS | `YT` | Neighbouring border buffer (~340 m into YT) |
| BC | `osm-way-1421774440` | BC Border Rest Area | `rest_area` | `60.001842, -133.795254` | `0.00184` | PASS | `BC, YT` | Border straddle / rounding |
| BC | `osm-way-1515700714` | Contact Creek Services | `rest_area` | `60.006023, -127.773689` | `0.00602` | PASS | `YT` | Neighbouring border buffer (~670 m into YT) |
| BC | `osm-way-305370635` | Watson Lake Rest Area | `rest_area` | `60.005089, -128.551372` | `0.00509` | PASS | `YT` | Neighbouring border buffer (~565 m into YT) |
| BC | `osm-way-314207070` | Highway Rest Area | `rest_area` | `60.001421, -122.934292` | `0.00142` | PASS | `BC, NT` | Border straddle / rounding |
| MB | `exit-node-77305396` | Motorway Junction | `motorway_junction` | `48.974268, -97.256704` | `0.01573` | PASS | `[]` | Near US/MB border (simplified polygon gap) |
| YT | `osm-node-10975531244` | Public Washroom | `washroom` | `59.998651, -129.053991` | `0.00135` | PASS | `BC, YT` | Border straddle / rounding |
| YT | `osm-way-1282709271` | Border Rest Area | `rest_area` | `59.998357, -129.054095` | `0.00164` | PASS | `BC, YT` | Border straddle / rounding |
| YT | `osm-way-457089574` | Border City Lodge | `hotel` | `62.664257, -141.057984` | `0.05798` | PASS | `YT` | Border-area Alaska Hwy stop (6.4 km W of 141°W) |

**No records were removed.** The Alaska Highway dips across `60°N` between BC and YT, so Geofabrik's buffered extracts include these immediate cross-border stops intentionally.

---

## 2. Possible Duplicates Investigation

- **Audit v2 reported:** `95` possible duplicate locations across `260,858` records.
- **Workspace limitation:** Those exact `95` pairs from the Phase 6 bundle cannot be inspected until the Audit v2 `.json.gz` bundle is placed in this workspace.
- **Baseline evidence (`public/datasets/`, 96,277 locations):** Audited exact same-coordinate groups (`lat/lng` rounded to 5 decimals) and non-EV same-category/same-name proximity pairs (`≤ 60 m`) without modifying any data.

### Exact Same-Coordinate Groups in Baseline (`39` groups total)

| Classification | Count | Interpretation | Verified Examples |
| --- | ---: | --- | --- |
| Different businesses / facilities at same coordinate | `22` | Legitimate co-located OSM features (malls, food courts, strip plazas) | `AB` `53.52255, -113.62633`: *Sushi Shop-Tokyo Express* & *Sushi Shop-Edo Japan*; `BC` `49.13825, -122.84506`: *Tahini's* & *Burger King*; `AB` `53.56795, -113.28812`: *Edo Japan* & *Opa!* |
| Legitimate co-located different categories | `1` | Distinct service types at different indoor levels | `QC` `45.44180, -75.73248`: *East Side Mario's* (`restaurant`, `level=1`) & *Public Washroom* (`washroom`, `level=0`) |
| Exact same coordinate & generic/identical name (distinct OSM IDs) | `14` | Mix of multi-floor indoor washrooms (different `level`/`ref` — **legitimate**) and unmerged duplicate OSM nodes (same tags or `drinking_water=no` vs bare node — **true OSM duplicates**) | **Legitimate multi-level:** `ON` `48.42063, -89.26098` (`RC 2002B` lvl 2 vs `RC 3002B` lvl 3); `ON` `45.34842, -75.75560` (lvl 0 vs lvl 1 `T225B`); `PE` `46.25556, -63.13799` (ref `247` vs `315`).<br>**Likely OSM dupes:** `BC` `54.38317, -128.53183` (5 pairs of `osm-node-4343833*` + `osm-node-5196222*` washrooms); `NB` `45.94669, -66.63728` (2 bare EV nodes); `QC` `45.33436, -72.64893` (2 identical 50-bay *Circuit électrique* nodes) |
| Possible duplicate name variants | `2` | Genuine duplicate OSM restaurant nodes with minor suffix difference | `BC` `49.15906, -123.94985`: *Gateway to India* vs *Gateway to India Restaurant*; `BC` `50.68022, -120.27172`: *Amsterdam* vs *Amsterdam Restaurant* |

### Additional Proximity Check (`≤ 60 m`, Non-EV, Non-Generic Identical Names)
Found `388` pairs in baseline (`hotel`: 202, `restaurant`: 96, `fuel`: 61, `washroom`: 24, `truck_stop`: 4, `rest_area`: 1) — mostly distinct hotel buildings/wings mapped as separate ways (e.g., `AB` `Highway Motel` ways 28–48 m apart), mall washrooms, and opposing-side stations. None are normalization errors; conservative deduplication deliberately avoids merging unnamed or structurally distinct OSM elements.

**No deduplication was applied automatically.**

---

## 3. Missing `highwayRef` Investigation (Complete — All 6,748 Exits Verified)

Matches Audit v2 **exactly**:
- **Total exits:** `6,748`
- **With `highwayRef` (`osm_way_relation`):** **`4,683` (`69.4%`)**
- **Without `highwayRef` (`none`):** **`2,065` (`30.6%`)**

### Exclusive Breakdown of the `2,065` Exits Without `highwayRef`

| Category | Count | % of Missing | Explanation |
| --- | ---: | ---: | --- |
| Explicitly unnumbered (`noref=yes` only) | **`1,158`** | `56.1%` | Legitimately unnumbered in OSM (`exitRef` absent on all `noref=yes` exits). |
| Unnumbered **and** concurrent routes (`noref=yes` + `roadahead:candidate_highway_refs`) | **`110`** | `5.3%` | Both unnumbered and sitting on multi-route highways. |
| Ambiguous concurrent highway routes (`roadahead:candidate_highway_refs` only) | **`380`** | `18.4%` | Multiple parent highway refs attached in OSM; pipeline intentionally avoids guessing. |
| Insufficient source info (no `noref=yes`, no candidate refs) | **`417`** | `20.2%` | Missing parent way/route ref evidence in OPL extraction. |
| **Total** | **`2,065`** | **`100.0%`** | |

- **Total with `noref=yes`:** **`1,268`** (`61.4%` of missing; **`0`** carry an `exitRef`).
- **Total with `roadahead:candidate_highway_refs`:** **`490`** (`23.7%` of missing).
- **Total missing exits carrying `exitRef` (`osmTags.ref`):** **`487`**.
- **Total missing exits carrying `highway:name`:** **`716`**.
- **Total missing exits carrying `destination`/`destination:ref`:** **`93`**.

### Breakdown of the `417` Insufficient-Evidence Exits
- `highway:name` + `exitRef`: **`40`** (e.g., `AB` `exit-node-6418805778`, *Glenmore Trail SW*, `ref=24`)
- `highway:name` only: **`16`** (e.g., *Sarcee Trail SW*, *Airport Trail NE*, *Bow Bottom Trail SE*, *Grant McConachie Way*)
- `exitRef` only (no `highway:name`): **`90`**
- `destination`/`destination:ref` only: **`22`**
- Bare `highway=motorway_junction` nodes: **`249`**

### Top Ambiguous Multi-Route Candidate Pairs (Not Guessed)
`11;16` (`26`), `403;QEW` (`22`), `20;55` (`20`), `132;20` (`17`), `175;73` (`17`), `1;97` (`15`), `40;73` (`15`), `10;55` (`15`), `132;15` (`14`), `115;35` (`13`).

### Regional Breakdown (All 13 Provinces & Territories)

| Region | Total Exits | With `highwayRef` | Missing | `noref=yes` Only | Candidate Only | Both | Insufficient | Has `exitRef` | Has `highway:name` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AB | 1,076 | 585 | 491 | 378 | 9 | 9 | 95 | 38 | 128 |
| BC | 647 | 488 | 159 | 84 | 40 | 17 | 18 | 49 | 59 |
| MB | 147 | 70 | 77 | 19 | 9 | 5 | 44 | 12 | 12 |
| NB | 467 | 416 | 51 | 11 | 22 | 1 | 17 | 23 | 19 |
| NL | 174 | 168 | 6 | 1 | 0 | 0 | 5 | 0 | 0 |
| NS | 411 | 335 | 76 | 31 | 27 | 1 | 17 | 32 | 27 |
| NT | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| NU | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| ON | 1,782 | 1,289 | 493 | 278 | 68 | 38 | 109 | 112 | 212 |
| PE | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| QC | 1,816 | 1,207 | 609 | 300 | 196 | 11 | 102 | 216 | 199 |
| SK | 223 | 121 | 102 | 56 | 8 | 28 | 10 | 4 | 59 |
| YT | 1 | 0 | 1 | 0 | 1 | 0 | 0 | 1 | 1 |
| **Total** | **6,748** | **4,683** | **2,065** | **1,158** | **380** | **110** | **417** | **487** | **716** |

**No exit numbers or highway references were invented.**

---

## 4. Phase 6 Category Coverage

| Category | Status in Current Workspace | Total | Notes |
| --- | --- | ---: | --- |
| Public toilets / washrooms (`washroom`) | **Verified (baseline `public/datasets/`)** | **15,284** | Present in baseline; full attribute & regional breakdown below. |
| Drinking water (`drinking_water`) | Pending Phase 6 bundle | *N/A* | Not in `public/datasets/` baseline; requires Audit v2 artifact. |
| Public showers (`shower`) | Pending Phase 6 bundle | *N/A* | Not in `public/datasets/` baseline; requires Audit v2 artifact. |
| Picnic facilities & sites (`picnic_site`) | Pending Phase 6 bundle | *N/A* | Not in `public/datasets/` baseline; requires Audit v2 artifact. |
| Beaches (`beach`) | Pending Phase 6 bundle | *N/A* | Not in `public/datasets/` baseline; requires Audit v2 artifact. |
| Parks (`park`) | Pending Phase 6 bundle | *N/A* | Not in `public/datasets/` baseline; requires Audit v2 artifact. |
| Viewpoints (`viewpoint`) | Pending Phase 6 bundle | *N/A* | Not in `public/datasets/` baseline; requires Audit v2 artifact. |
| Tourist attractions (`attraction`) | Pending Phase 6 bundle | *N/A* | Not in `public/datasets/` baseline; requires Audit v2 artifact. |
| Campsites (`campsite`) | Pending Phase 6 bundle | *N/A* | Not in `public/datasets/` baseline; requires Audit v2 artifact. |
| Playgrounds (`playground`) | Pending Phase 6 bundle | *N/A* | Not in `public/datasets/` baseline; requires Audit v2 artifact. |

*(Baseline non-Phase-6 categories present in `public/datasets/`: `restaurant`: 56,049, `fuel`: 12,370, `hotel`: 6,949, `ev_charging`: 4,138, `rest_area`: 1,280, `truck_stop`: 207.)*

### `washroom` Regional Breakdown & Attribute Coverage (15,284 Baseline Records)

| Region | Total | OSM `name` | Generic Name | `access` | `opening_hours` | `wheelchair` | `fee` | `sourceAttribution` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AB | 1,493 | 75 | 1,418 | 373 | 50 | 282 | 162 | 1,493 |
| BC | 4,682 | 140 | 4,542 | 1,577 | 174 | 1,329 | 600 | 4,682 |
| MB | 366 | 34 | 332 | 104 | 8 | 110 | 33 | 366 |
| NB | 319 | 4 | 315 | 64 | 2 | 49 | 23 | 319 |
| NL | 109 | 9 | 100 | 19 | 2 | 12 | 12 | 109 |
| NS | 363 | 58 | 305 | 77 | 13 | 88 | 27 | 363 |
| NT | 59 | 0 | 59 | 5 | 0 | 0 | 2 | 59 |
| NU | 17 | 0 | 17 | 0 | 0 | 4 | 0 | 17 |
| ON | 4,080 | 113 | 3,967 | 1,162 | 326 | 817 | 779 | 4,080 |
| PE | 86 | 4 | 82 | 17 | 1 | 13 | 10 | 86 |
| QC | 3,184 | 74 | 3,110 | 471 | 66 | 490 | 276 | 3,184 |
| SK | 364 | 10 | 354 | 91 | 2 | 36 | 17 | 364 |
| YT | 162 | 0 | 162 | 20 | 1 | 15 | 5 | 162 |
| **Total** | **15,284** | **521 (3.4%)** | **14,763 (96.6%)** | **3,980 (26.0%)** | **645 (4.2%)** | **3,245 (21.2%)** | **1,946 (12.7%)** | **15,284 (100%)** |

---

## 5. Findings Classification

### Confirmed Problems
1. **Audit v2 Phase 6 bundle missing from workspace:** Cannot inspect 13 of 30 boundary warnings, the exact 95 duplicate pairs, or the 9 new Phase 6 category counts/attributes until the GitHub Actions artifact bundle is provided in this workspace.
2. **Baseline name-variant duplicates at identical coordinates:** Two BC restaurant node pairs (*Gateway to India* / *Gateway to India Restaurant* and *Amsterdam* / *Amsterdam Restaurant*) plus a few identical-coordinate washroom/EV pairs with distinct OSM node IDs exist in baseline data.
3. **Cross-border duplicate risk at query time:** Border-buffer records within `0.25°` (e.g., BC/YT along the Alaska Hwy, AB/NT at `60°N`) appear inside the adjacent extract.

### Acceptable OSM Limitations
1. **`1,268 / 2,065` (`61.4%`) missing-`highwayRef` exits** are explicitly tagged `noref=yes` in OSM (zero carry `exitRef`).
2. **`490 / 2,065` (`23.7%`) missing-`highwayRef` exits** sit on concurrent/multi-route highways (e.g., `11;16`, `403;QEW`, `20;55`) and are intentionally left unassigned rather than guessing.
3. **All 17 baseline boundary warnings** pass the authoritative `0.25°` tolerance (`max 0.05798°`).
4. **Co-located distinct facilities** (multi-level indoor washrooms with different `level`/`ref` tags, food-court vendors, and *East Side Mario's* above a level-0 washroom) are legitimate OSM features, not normalization bugs.
5. **Washroom attribute sparsity** (3.4% OSM-named, 4.2% `opening_hours`, 12.7% `fee`, 21.2% `wheelchair`, 26.0% `access`) reflects actual OpenStreetMap tagging coverage.

### Items Requiring Future Improvement
1. Place the GitHub Actions `roadahead-regional-osm-datasets` artifact (`260,858` locations) into a non-committed folder to complete inspection of the 30 boundary warnings, 95 duplicate pairs, and 9 new Phase 6 category breakdowns.
2. Add cross-region deduplication at route-query time when adjacent provinces are loaded together (e.g., `BC`+`YT`, `AB`+`NT`).
3. Consider conservative spatial/way matching for the `417` insufficient-evidence exits (especially the `40` with both `highway:name` + `exitRef` and `90` with `exitRef` only) without guessing ambiguous multi-route junctions.
4. Refine deduplication to handle trailing name-suffix variants (e.g., `Restaurant`/`Cafe`) at identical coordinates while checking indoor `level`/`ref` tags before merging washrooms.
