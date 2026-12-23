# RoadAhead — Phase 6 Dataset Quality Investigation (Run `50920911899`)

> **Data Availability Blocker (No Baseline Substitution Applied)**
>
> The Phase 6 GitHub Actions artifact **`roadahead-regional-osm-datasets`** from run **`50920911899`** is **not present in this workspace** (`audit-input/`, `audit-reports/`, `pipelines/output/`, and `pipelines/.cache/` do not exist). This container also has no `.git` directory, no `gh` CLI, and no repository identifier or GitHub token to download the artifact.
>
> Per your strict safeguards:
> - The older Phase 5D baseline in `public/datasets/` (`generatedAt: 2026-12-19T02:00:44.348Z`, 7 core categories, 17 boundary warnings) was **not** substituted for run `50920911899`.
> - No record IDs, coordinates, highway references, counts, or classifications from run `50920911899` were invented or guessed.
> - **Section 4 (Category Audit Mapping & UI Exposure)** is **100% verified directly from source code**.
> - **Sections 1–3 (37 boundary warnings, 95 possible duplicate candidates, 2,065 missing-`highwayRef` exits)** and **artifact-level counts** are marked **`blocked_missing_phase6_artifact`** until `.github/workflows/audit-regional-datasets.yml` is run against run `50920911899`.

- **Target Source Run ID:** `50920911899`
- **Target Artifact Name:** `roadahead-regional-osm-datasets`
- **Artifact Digest:** _unavailable in workspace (obtained automatically by `.github/workflows/audit-regional-datasets.yml` via `gh api`)_
- **Mode:** Investigation only — no datasets, `public/datasets/`, extraction/normalization code, or releases were modified, and no workflow was triggered.
- **Companion JSON:** [`DATASET_QUALITY_INVESTIGATION.json`](./DATASET_QUALITY_INVESTIGATION.json)

---

## 1. Boundary Warnings Investigation (37 Reported: MB 2, NS 17, QC 7, SK 6, YT 5)

- **Status:** **`blocked_missing_phase6_artifact`** (`0 / 37` records inspectable in this workspace).
- **Authoritative Validator Verified in Code (`src/data/regionBoundsValidation.ts`):**
  - Tolerance: **`REGION_BOUNDS_TOLERANCE_DEG = 0.25`** (flat degree tolerance on both latitude and longitude).
  - Shared identically across `src/data/canadianRegions.ts`, `pipelines/config/regions.ts`, `pipelines/src/normalizeOsm.ts`, `pipelines/src/validatePack.ts`, and `src/services/datasets/regionalDatasetManager.ts`.
  - Relevant region boxes:
    - **MB:** `south 48.99, west -102.01, north 60.0, east -88.98`
    - **NS:** `south 43.38, west -66.39, north 47.04, east -59.68`
    - **QC:** `south 44.99, west -79.77, north 62.58, east -57.1`
    - **SK:** `south 48.99, west -110.01, north 60.0, east -101.36`
    - **YT:** `south 60.0, west -141.0, north 69.65, east -123.8`
- **What code rules guarantee:** Because `normalizeOsm.ts` (lines 1252–1269) rejects coordinates beyond `0.25°` and `validatePack.ts` (lines 233–247, 283–297) emits warnings only when `0° < maxOffsetDeg <= 0.25°`, **approximate bounding-box warnings are not confirmed errors**. Every record-level classification (legitimate border/coastal record vs neighbouring-region buffer vs uncertain) requires inspecting the actual 37 records in run `50920911899`.

| Region | Reported Warnings in `50920911899` | Inspected Here | Record Details |
| --- | ---: | ---: | --- |
| MB | 2 | 0 | Blocked — requires artifact `50920911899` |
| NS | 17 | 0 | Blocked — requires artifact `50920911899` |
| QC | 7 | 0 | Blocked — requires artifact `50920911899` |
| SK | 6 | 0 | Blocked — requires artifact `50920911899` |
| YT | 5 | 0 | Blocked — requires artifact `50920911899` |
| **Total** | **37** | **0** | **Blocked pending artifact audit run** |

---

## 2. Possible Duplicate Candidates Investigation (95 Reported)

- **Status:** **`blocked_missing_phase6_artifact`** (`0 / 95` candidates inspectable in this workspace).
- **Unit Clarification (`groups` vs `pairs` vs `individual records`):** **Unverified.** Neither the run `50920911899` artifact nor the external Audit v2 script that emitted `95` is present in this repo, so we cannot confirm whether `95` counts groups, pairs, or individual records.
  - Our workspace audit script (`scripts/auditArtifactDataset.ts`) explicitly reports **group counts**, **same-category group counts**, **per-group `memberCount`**, **detection source**, **OSM IDs/element types/levels/directions/addresses**, and **`deduplicateConservativeLocations` merge counts**.
- **Verified Deduplication Safeguards (`src/services/stopDeduplication.ts`):**
  - Preserves generic/unnamed OSM records (`isGenericServiceName`).
  - Preserves opposite/conflicting directions and conflicting street addresses.
  - Preserves distinct same-type EV charger pedestals (`ev_charging`) and distinct outdoor points (`drinking_water`, `shower`, `playground`, `viewpoint`, `picnic_site` with `subcategory === 'picnic_table'`).
  - **No records were deleted or merged.**

---

## 3. Missing `highwayRef` Exits Investigation (2,065 Reported)

- **Status:** **`blocked_missing_phase6_artifact`** (`0 / 2,065` run `50920911899` exits inspectable in this workspace).
- **Note on excluded baseline:** The older local `public/datasets/` baseline also contains `6,748` total exits (`4,683` with `highwayRef`, `2,065` missing), but per your safeguards, baseline exit IDs and tag breakdowns were **not** reused as run `50920911899` findings.
- **Verified Extraction Logic (`pipelines/src/normalizeOsm.ts`, lines 1078–1129 & 1282–1325):**
  - Exit number field is **`exitRef`** (populated from `osmTags.ref || osmTags['junction:ref']`).
  - Explicit `highwayRef` uses `osmTags['highway:ref'] || osmTags.highway_ref || osmTags['addr:street']`.
  - Way/relation lookup assigns `highwayRef` (`exitHighwaySource: 'osm_way_relation'`) **only** when attached `highway=motorway,trunk` ways and `type=route,route=road` relations resolve to exactly **one** normalized reference (after dropping secondary banners like `TCH`, `RTC`, `Yellowhead` when a numbered ref exists).
  - Ambiguous junctions intentionally keep `highwayRef: null` and store `roadahead:candidate_highway_refs` so references are never guessed.
  - Exact per-exit classification (`noref=yes`, `roadahead:candidate_highway_refs`, `highway:name`, `exitRef`, `destination`, other OSM tags, insufficient info) will be emitted in `DATASET_QUALITY_REVIEW.json` (`exitHighwayRefAudit.missingRefExits`) when the audit workflow runs on `50920911899`.

---

## 4. Category Audit Mapping Investigation (100% Verified from Source Code)

### Confirmed Root Cause of Zero Counts for `toilets`, `showers`, and `camp_site`

This is **purely an audit/reporting key mismatch**, **not** a data normalization or app bug:
- **`toilets`**, **`showers`**, and **`camp_site`** are **raw OpenStreetMap tag values**, not RoadAhead's canonical `ServiceCategory` keys.
- RoadAhead normalizes them in `pipelines/src/normalizeOsm.ts` (`classifyOsmTags`, lines 328–427) to **`washroom`**, **`shower`**, and **`campsite`**, and uses those canonical keys consistently across validation, storage, routing intelligence, icons, filters, and labels.
- `scripts/auditArtifactDataset.ts` (already in this repo) **already queries the canonical `ServiceCategory` keys**.

### Verified End-to-End Category Mapping

| Review Category | Canonical `ServiceCategory` | Wrong Raw Key in External Audit | OSM Source Tags (`normalizeOsm.ts`) | Osmium Filter Scope (`buildRegionalDatasets.ts`) | `subcategory` Values | Offline Pack & Map UI | Live Overpass Fallback (`overpassPoiService.ts`) | `LandingPage` Stats & `SettingsView` Alerts | `50920911899` Count Before / After Mapping Fix |
| --- | --- | --- | --- | --- | --- | :---: | :---: | :---: | --- |
| Toilets / washrooms | `washroom` | `toilets` | `amenity=toilets` | `nw` | `public_toilets` | Yes | Yes | Yes | _blocked — needs artifact `50920911899`_ |
| Drinking water | `drinking_water` | — | `amenity=drinking_water`, `man_made=water_tap` (excl. non-potable) | `nw` | `drinking_water`, `water_tap` | Yes | **No** | No | _blocked — needs artifact `50920911899`_ |
| Showers | `shower` | `showers` | `amenity=shower` | `nw` | `public_shower` | Yes | **No** | No | _blocked — needs artifact `50920911899`_ |
| Beaches | `beach` | — | `natural=beach` (excl. unnamed `raised_beach` fixme), `leisure=beach_resort` | `nwr` (`natural=beach`), `nw` (`beach_resort`) | `beach`, `beach_resort` | Yes | **No** | No | _blocked — needs artifact `50920911899`_ |
| Parks | `park` | — | `leisure=park`, `leisure=nature_reserve`, `boundary=national_park` | `nwr` | `park`, `nature_reserve`, `national_park` | Yes | **No** | No | _blocked — needs artifact `50920911899`_ |
| Viewpoints | `viewpoint` | — | `tourism=viewpoint` | `nw` | `viewpoint` | Yes | **No** | No | _blocked — needs artifact `50920911899`_ |
| Picnic sites | `picnic_site` | — | `tourism=picnic_site`, `amenity=shelter` + `shelter_type=picnic_shelter`, `leisure=picnic_table` | `nw` | `picnic_site`, `picnic_shelter`, `picnic_table` | Yes | **No** | No | _blocked — needs artifact `50920911899`_ |
| Attractions | `attraction` | — | `tourism=attraction` | `nw` | `attraction` | Yes | **No** | No | _blocked — needs artifact `50920911899`_ |
| Campsites | `campsite` | `camp_site` | `tourism=camp_site`, `tourism=caravan_site` | `nw` | `camp_site`, `caravan_site` | Yes | **No** | No | _blocked — needs artifact `50920911899`_ |
| Playgrounds _(also Phase 6)_ | `playground` | — | `leisure=playground` | `nw` | `playground` | Yes | **No** | No | _blocked — needs artifact `50920911899`_ |

> **Impact of fixing the external audit mapping:** Zero dataset records change. Updating an audit script from `toilets`/`showers`/`camp_site` → `washroom`/`shower`/`campsite` only replaces false `0` outputs with the actual counts already stored under `recordsByCategory` in run `50920911899`.

### Verified UI & Pipeline Exposure Check

- **Offline packs & core UI (OK):** All 16 canonical `ServiceCategory` values are consistently defined and wired across:
  - `src/types/roadahead.ts`
  - `pipelines/src/normalizeOsm.ts` and `pipelines/src/validatePack.ts`
  - `src/services/datasets/regionalDatasetManager.ts`
  - `src/services/locationService.ts` (`CATEGORY_LABELS`)
  - `src/components/common/CategoryIcon.tsx` (`CATEGORY_META`)
  - `src/components/services/CategoryFilterBar.tsx` (shows core 7 + any Phase 6 category with records or currently selected)
  - `src/components/views/MapExploreView.tsx` (`OUTDOOR_AND_FACILITY_CATEGORIES`)
  - `src/services/routeIntelligence.ts` (matches `washroom`, `drinking_water`, `shower`, `picnic_site`, `campsite`)
- **Additional code findings (separate from the audit key mismatch):**
  1. **Live Overpass fallback gap (`src/services/providers/overpassPoiService.ts`):** `classifyElementCategory()` (lines 191–214) and Overpass queries (lines 1468, 1533, 1544) only cover the 7 core categories and omit all 9 Phase 6 categories, even though `defaultCategoryName()` defines labels for all 16.
  2. **Minor Osmium filter omission (`pipelines/src/buildRegionalDatasets.ts`, line 258):** `cafe` is missing from `nw/amenity=...` even though `normalizeOsm.ts` (line 359) classifies `tags.amenity === 'cafe'` as `restaurant`. (Not one of the 9 new Phase 6 categories.)
  3. **Relation geometry scope (`pipelines/src/buildRegionalDatasets.ts`, lines 258–262):** `nw/` is used for `camp_site`, `caravan_site`, `picnic_site`, `viewpoint`, `attraction`, `toilets`, `shower`, `drinking_water`, `playground`, and `beach_resort`, so multipolygon relations for those tags are not extracted.
  4. **Intentional core-only surfaces (`LandingPage.tsx`, `SettingsView.tsx`):** Landing page stats and live journey alert toggles currently cover only the 7 core categories.

---

## 5. Confirmed Findings vs. Recommended Corrections vs. Unresolved Questions

### Confirmed Findings (Verified Directly in Workspace Code)
1. Reporting `0` for `toilets`, `showers`, and `camp_site` is an **audit key mismatch** against raw OSM tags; RoadAhead canonically stores and displays them as `washroom`, `shower`, and `campsite`.
2. `scripts/auditArtifactDataset.ts` and the offline UI already use all 16 canonical `ServiceCategory` values properly.
3. `src/services/providers/overpassPoiService.ts` omits the 9 Phase 6 categories during live Overpass fallback.
4. `pipelines/src/buildRegionalDatasets.ts` line 258 omits `cafe` from the amenity Osmium filter (and uses `nw/` rather than `nwr/` for several Phase 6 tags).
5. `src/data/regionBoundsValidation.ts` enforces one authoritative `0.25°` flat tolerance shared by pipeline and frontend.

### Recommended Corrections (Not Yet Implemented)
1. **Unblock Sections 1–3 first:** Sync `.github/workflows/audit-regional-datasets.yml` and `scripts/auditArtifactDataset.ts` to GitHub, run **Audit Regional OSM Dataset Artifact** on `source_run_id = 50920911899`, and download `roadahead-dataset-quality-review-50920911899`.
2. **Keep canonical categories unchanged:** Update any external audit script to read `washroom`, `shower`, and `campsite` (with documented OSM tag origins) instead of renaming RoadAhead's data model.
3. **Optional future improvements (after reviewing the real artifact report):** Decide whether to extend `overpassPoiService.ts` to the 9 Phase 6 categories and whether to include `cafe` (and/or `nwr/` relations for `camp_site`, `picnic_site`, etc.) in a future pipeline run.

### Unresolved Questions (Require Artifact `50920911899`)
1. Exact GitHub artifact digest, manifest SHA-256, and per-region checksums for run `50920911899`.
2. Record IDs, coordinates, offsets, tags, and classification of all **37** boundary warnings (MB: 2, NS: 17, QC: 7, SK: 6, YT: 5).
3. Whether **95** represents groups, pairs, or individual records, plus full tags and classification for every candidate.
4. Exact breakdown of the **2,065** missing-`highwayRef` exits across `noref=yes`, `roadahead:candidate_highway_refs`, `highway:name`, `exitRef`, `destination`, and bare junctions, and whether any refs are safely recoverable.
5. Exact run `50920911899` counts for all 10 Phase 6 categories before vs. after fixing the external audit key mapping.
