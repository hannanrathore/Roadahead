# RoadAhead

RoadAhead helps people travelling across Canada discover worthwhile places to stop along their journey. While standard turn-by-turn navigation focuses on reaching a destination, RoadAhead focuses on what is along the way — supporting **16 stop categories** (fuel, EV charging, restaurants, hotels, rest areas, washrooms, truck stops, drinking water, public showers, picnic facilities, viewpoints, beaches, parks/reserves, tourist attractions, campsites/RV parks, and playgrounds) plus highway exits across all 10 provinces and 3 territories.

RoadAhead is built as an offline-capable Progressive Web App (PWA). Core features work in **guest mode without creating an account or configuring Firebase**. Some features — including new (uncached) route calculations, place search, live Overpass queries, unvisited map tiles, initial dataset downloads, and optional Google sign-in — require an internet connection.

## Current Capabilities

- **Route Planning & Stop Discovery:** Plan driving corridors across Canada using OSRM routing and Nominatim search/reverse geocoding, then browse and filter stops along the route with corridor-width filtering and exit-relevance context. The app UI and live Overpass provider support all **16 stop categories**: `fuel`, `ev_charging`, `restaurant`, `hotel`, `rest_area`, `washroom`, `truck_stop`, `drinking_water`, `shower`, `picnic_site`, `beach`, `park`, `viewpoint`, `attraction`, `campsite`, and `playground`.
- **Interactive Map & Explore Views:** Explore places and highway exits on an interactive Leaflet map backed by OpenStreetMap tiles, with a Canada overview, region selector, search, and live geolocation (when granted and inside Canada).
- **Live Journey Mode (In-Browser):** Track progress along an active route with upcoming-stop visual banners, optional Web Speech voice alerts, pause/resume/end controls, and off-route detection while the app is open in the foreground.
- **Bundled Regional Datasets (13 Regions):** Ships **13 verified Canadian regional OpenStreetMap packs** (`public/datasets/*.json.gz`, **9,029,145 bytes / 8.61 MiB / 9.03 MB** gzipped; snapshot dates `2026-12-18` for 12 regions and `2026-12-01` for `YT`). Packs are SHA-256 verified, decompressed in the browser, and stored locally in IndexedDB.
  - **Currently bundled service records (`96,277` total across 7 categories):** `restaurant` (`56,049`), `washroom` (`15,284`), `fuel` (`12,370`), `hotel` (`6,949`), `ev_charging` (`4,138`), `rest_area` (`1,280`), and `truck_stop` (`207`).
  - **Currently bundled highway exits (`6,748` total):** `motorway_junction` nodes (`4,683` with `highwayRef`, `2,065` without) — **`103,025` total records combined**.
  - **Not yet in the bundled packs (`0` records in `public/datasets/`):** `drinking_water`, `shower`, `picnic_site`, `beach`, `park`, `viewpoint`, `attraction`, `campsite`, and `playground`. The build pipeline (`pipelines/src/buildRegionalDatasets.ts`) and live Overpass provider support these 9 categories, so they currently depend on live Overpass fallback or a future dataset rebuild.
- **Offline vs. Online Scope:**
  - *Available offline (once loaded/cached):* Installed app shell, downloaded regional packs in IndexedDB, saved stops/routes, previously cached routes, and previously visited OpenStreetMap map tiles.
  - *Requires internet:* Calculating new uncached routes (OSRM), place search/reverse geocoding (Nominatim), live Overpass area fallbacks (including the 9 outdoor/facility categories not yet in bundled packs), unvisited map tiles, downloading regional packs, and optional Google sign-in / profile sync.
- **Saved Stops & Routes (Local):** Save favourite stops and routes, plus cache previously calculated routes and user preferences in local browser storage (`localStorage` / IndexedDB).
- **Optional Google Sign-In & Profile Sync:** When Firebase client configuration is provided, travellers can optionally sign in with Google to sync a minimal private profile (`uid`, `displayName`, `email`, `photoURL`, `createdAt`, `updatedAt`) in Cloud Firestore under strict owner-only security rules (`firestore.rules`). Saved stops, routes, settings, and downloaded regional packs remain stored locally on the device.
- **PWA Support:** Installable on supported mobile and desktop browsers with service-worker app-shell caching via `vite-plugin-pwa`.

> **Not currently included:** Traveller reviews and ratings, photos, friends/followers, collaborative multi-origin trip planning, live provincial 511 road closures/construction feeds, and station-level fuel prices are **not** implemented in this version. See [`docs/DATA_SOURCE_INVENTORY.md`](./docs/DATA_SOURCE_INVENTORY.md) for data-source research and licensing constraints.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Leaflet, Lucide icons, Motion
- **Offline & PWA:** `vite-plugin-pwa` (Workbox), IndexedDB, `localStorage`, browser `DecompressionStream('gzip')` and Web Crypto SHA-256 verification
- **Mapping & Routing Services:** OpenStreetMap tiles, OSRM (routing), Nominatim (search/reverse geocoding), Overpass API (live area fallback), Geofabrik regional Canada extracts (dataset builds)
- **Optional Auth & Profile Storage:** Firebase Authentication (Google sign-in) and Cloud Firestore (`firebase` v13)
- **Data Pipeline & Quality Checks:** TypeScript/TSX scripts under `pipelines/` and `scripts/`, `osmium-tool` (for rebuilding PBF extracts), Node.js built-in test runner (`node --test`), and `@firebase/rules-unit-testing`
- **Package Manager / Runtime:** Bun (`bun.lock`) and Node.js 22 (matching CI in `.github/workflows/validate-code.yml`)

## Project Structure

```text
.
├── docs/                   # Beta testing checklists, bug template, and data source inventory
├── pipelines/              # Geofabrik OSM extraction, normalization, validation, and hosting docs
├── public/datasets/        # Bundled 13-region ODbL-1.0 OSM packs, manifest.json, ODbL-LICENSE.txt
├── scripts/                # Verification, audit, and overlap-review scripts
├── src/
│   ├── components/         # Views, map, navigation, route, service, and settings UI
│   ├── contexts/           # Non-blocking guest-first AuthContext
│   ├── data/               # Canadian region metadata and boundary definitions
│   ├── hooks/              # Geolocation, online status, and PWA install hooks
│   ├── services/           # Routing, geocoding, Overpass, datasets, Firebase, profile sync
│   └── types/              # Shared TypeScript interfaces
├── tests/                  # Unit tests and Firestore Emulator security rules tests
├── .env.example            # Environment variable template (no secrets)
├── firebase-blueprint.json # UserProfile Firestore schema reference
├── firebase.json           # Firestore rules and emulator config
└── firestore.rules         # Owner-only Firestore security rules
```

## Local Development

### Prerequisites

- **Node.js 22+**
- **Bun** (recommended, matches `bun.lock` and CI) — or `npm`
- **Optional:** `osmium-tool` (only needed to rebuild regional `.json.gz` packs locally)
- **Optional:** Firebase CLI and Java (only needed to run Firestore Emulator rules tests via `test:rules`)

### 1. Install Dependencies

```bash
bun install --frozen-lockfile
```

### 2. Configure Environment (Optional)

Copy `.env.example` to `.env` if you want to customize dataset hosting or enable optional Google sign-in:

```bash
cp .env.example .env
```

**Guest mode works with no Firebase configuration.** Leaving the `VITE_FIREBASE_*` values blank keeps Google sign-in disabled while keeping map, routing, saved-stop, and downloaded regional pack features active (network-dependent features still require internet access).

| Variable | Purpose |
| --- | --- |
| `VITE_REGIONAL_DATASET_BASE_URL` | Optional public, CORS-enabled base URL serving `manifest.json` and `<region>.json.gz` packs. Defaults to `/datasets` when unset. |
| `VITE_FIREBASE_API_KEY` | Optional Firebase web client API key (public app identifier, never a service account key). |
| `VITE_FIREBASE_AUTH_DOMAIN` | Optional Firebase Auth domain. |
| `VITE_FIREBASE_PROJECT_ID` | Optional Firebase project ID (example template sets `roadaheadfirstversion`). |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Optional Firebase messaging sender ID. |
| `VITE_FIREBASE_APP_ID` | Optional Firebase web app ID. |
| `VITE_FIREBASE_DATABASE_ID` | Optional Firestore database ID. Defaults to `(default)`. |
| `GEMINI_API_KEY` / `APP_URL` | Runtime placeholder variables in `.env.example` from the hosting template; not required for RoadAhead's client features. |

> Never commit `.env` files, private keys, or Firebase service-account JSON credentials. Only public client web identifiers belong in `VITE_FIREBASE_*`.

### 3. Run the Dev Server

```bash
bun run dev
```

Vite runs on port `3000` (`vite --port=3000 --host=0.0.0.0`).

## Scripts & Verification

All commands below match `package.json`:

| Command | Description |
| --- | --- |
| `bun run dev` | Start the Vite development server on port `3000`. |
| `bun run build` | Build the production bundle into `dist/`. |
| `bun run preview` | Preview the production build locally. |
| `bun run lint` | Run application TypeScript type-checking (`tsc --noEmit`). |
| `bun run test` | Run automated unit tests (`node --import tsx --test tests/*.test.ts`). |
| `bun run test:rules` | Run Firestore Emulator security rules tests (`tests/rules/firestore.rules.test.ts`). |
| `bun run pipeline:typecheck` | Type-check dataset pipeline scripts (`tsconfig.pipeline.json`). |
| `bun run pipeline:validate-sources` | Validate upstream Geofabrik Canada extract URLs. |
| `bun run pipeline:build` | Rebuild regional OSM dataset packs (requires `osmium-tool`). |
| `bun run clean` | Remove build outputs (`dist` and `server.js`). |

To verify the bundled regional archives and manifest checksums locally:

```bash
bunx tsx scripts/verifyStagedDatasets.ts --dir=public/datasets --expected-regions=all
```

For dataset hosting details and raw gzip/CORS requirements, see [`pipelines/HOSTING.md`](./pipelines/HOSTING.md).

## GitHub Actions Workflows

- **`validate-code.yml`:** Runs type-checking, unit tests, production build, bundled dataset verification, and Python GIS verification tests on pushes/PRs to `main` and manual dispatch.
- **`security-history-scan.yml`:** Runs a read-only full-history secret scan (pinned Gitleaks `v8.30.1` with SHA-256 verification and `--redact=100`) plus historical credential-filename checks without uploading raw reports as artifacts.
- **`generate-regional-datasets.yml`:** Rebuilds the 13 regional OSM packs from Geofabrik extracts as workflow artifacts (and runs artifact-only on a weekly schedule; release publishing requires explicit manual confirmation flags).

## Data Sources, Attribution & Licensing

### Regional Datasets (`ODbL 1.0`)

The bundled regional archives (`public/datasets/*.json.gz`) and `public/datasets/manifest.json` are derived databases built from OpenStreetMap data and licensed under the **Open Database License (ODbL) 1.0**.

- **License:** [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/)
- **Attribution:** `© OpenStreetMap contributors`
- **Included License Notices:** [`public/datasets/ODbL-LICENSE.txt`](./public/datasets/ODbL-LICENSE.txt) and [`pipelines/LICENSE-OSM-ODbL.md`](./pipelines/LICENSE-OSM-ODbL.md)

### Third-Party Services & Sources

- **OpenStreetMap:** Map tiles, geographic features, and highway exit data — `© OpenStreetMap contributors` ([openstreetmap.org/copyright](https://www.openstreetmap.org/copyright), ODbL 1.0).
- **Geofabrik:** Public regional Canada `.osm.pbf` extracts used by the dataset build pipeline ([download.geofabrik.de/north-america/canada.html](https://download.geofabrik.de/north-america/canada.html)).
- **OSRM:** Driving route geometry and step calculations (`router.project-osrm.org`).
- **Nominatim:** Place search and reverse geocoding (`nominatim.openstreetmap.org`).
- **Overpass API:** Live area stop fallback queries when not using an installed regional pack.
- **Data Integrity Policy:** Missing OpenStreetMap attributes are kept as `null` or explicitly marked unavailable — RoadAhead does not fabricate ratings, fuel prices, exit numbers, or amenity details.

### Source Code License

The OpenStreetMap-derived regional datasets in `public/datasets/` are explicitly licensed under **ODbL 1.0**. No separate root-level software license file has been added for the RoadAhead application source code yet.

## Additional Documentation

- [`docs/DATA_SOURCE_INVENTORY.md`](./docs/DATA_SOURCE_INVENTORY.md) — Current baseline and evaluated free/official Canadian data sources with licensing guardrails
- [`docs/BETA_TESTING_CHECKLIST.md`](./docs/BETA_TESTING_CHECKLIST.md) — Mobile/PWA beta testing checklist
- [`docs/BETA_BUG_REPORTING.md`](./docs/BETA_BUG_REPORTING.md) — Bug-reporting template and triage notes
- [`pipelines/HOSTING.md`](./pipelines/HOSTING.md) — Static hosting, raw gzip headers, and CORS guidance
