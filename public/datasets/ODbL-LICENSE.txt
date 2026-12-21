# RoadAhead Regional OpenStreetMap Datasets — License & Attribution

Generated regional dataset archives (`ab.json.gz` through `yt.json.gz`) and `manifest.json` are **derived databases** built from OpenStreetMap regional extracts (such as Geofabrik's public Canada extracts).

## OpenStreetMap License (ODbL 1.0)
- **License:** Open Database License (ODbL) v1.0
- **License URL:** https://opendatacommons.org/licenses/odbl/1-0/
- **Attribution:** `© OpenStreetMap contributors`
- **Source Extracts:** Geofabrik GmbH public OpenStreetMap extracts (`https://download.geofabrik.de/north-america/canada.html`)

## Derived Database Notice
1. Every generated regional `.json.gz` file and `manifest.json` entry includes `license: "ODbL-1.0"` and `attribution: "© OpenStreetMap contributors"`.
2. Any future proprietary, commercial, or third-party non-ODbL data must be stored and distributed separately from these derived OpenStreetMap regional databases.
3. Missing fields in OpenStreetMap tags are preserved as `null` or `"unavailable"` and are never fabricated.
