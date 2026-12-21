# Hosting & Publishing RoadAhead Regional Datasets

Phase 2A generates static, gzip-compressed OpenStreetMap regional packs (`ab.json.gz`–`yt.json.gz`), `manifest.json`, and `ODbL-LICENSE.txt` into `pipelines/output/`.

Across all **13 Canadian provinces and territories** (`103,536` total records), the complete compressed archive set totals **8.53 MB (`8,947,922` bytes)** (`~8.55 MB` including `manifest.json` and `ODbL-LICENSE.txt`), with the largest single file (`on.json.gz`) at **3.05 MB (`3,201,741` bytes)**.

RoadAhead's browser client reads these files via `RegionalDatasetRepository` (`src/services/datasets/regionalDatasetRepository.ts`) without any backend database or paid APIs.

## Chosen Hosting Method (Same-Origin Static Assets)

Because the complete 13-region collection is only `8.55 MB`, RoadAhead publishes the verified archives directly in `public/datasets/` (bundled verbatim to `dist/datasets/` on build) and serves them at `/datasets`:

- **Cost:** $0 (bundled with static app hosting)
- **Browser compatibility & CORS:** Same-origin `GET /datasets/*.json.gz` (plus `Access-Control-Allow-Origin: *` in `vite.config.ts`), avoiding cross-origin preflight/redirect failures
- **Raw compressed bytes & SHA-256 integrity:** `vite.config.ts` (`serve-raw-dataset-archives`) serves `/datasets/*.json.gz` with `Content-Type: application/gzip` and no `Content-Encoding: gzip`, preventing transparent browser decompression before SHA-256 verification and `DecompressionStream('gzip')`

## Free Hosting Options & Documented Limits Assessment

| Option | Documented Free Limits | Direct Browser CORS + Raw `.json.gz` Assessment |
|---|---|---|
| **Same-origin app static directory (`public/datasets/` -> `dist/datasets/`)** | Fits easily at `8.55 MB` total (`3.05 MB` max file) | **Recommended & Active.** Zero CORS issues, raw `application/gzip` bytes preserved via `vite.config.ts` |
| **GitHub Pages** | `1 GB` hard published site limit, `100 MB` file limit, `100 GB/month` soft bandwidth limit | Fits easily (`8.55 MB` < 1% of 1 GB limit); public sites send `Access-Control-Allow-Origin: *` |
| **Cloudflare R2 (Free Tier)** | `10 GB` storage/month, `10M` Class B reads/month, **$0 egress** | **Best external CDN option** if scaling past static repo limits; supports custom CORS policies and explicit `Content-Type: application/gzip` |
| **GitHub Releases** | `2 GB` max file size | **Not suitable for direct browser `fetch()` cross-origin:** `github.com/.../releases/download/` issues `302` redirects to `objects.githubusercontent.com` without `Access-Control-Allow-Origin` headers (requires a CORS-adding Worker/proxy) |
| **GitHub Actions Artifacts** | Max `90` day retention | **Not suitable for browser downloads:** requires GitHub authentication and expires automatically |

## Configuring an External Repository URL

`RegionalDatasetRepository` resolves its base URL in this order:
1. Explicit constructor option: `new RegionalDatasetRepository({ baseUrl })`
2. Runtime Vite environment variable: `VITE_REGIONAL_DATASET_BASE_URL` (for example in `.env`)
3. Default static asset path: `/datasets` (serves files placed in `public/datasets/`)

If your datasets are hosted on an external origin (such as Cloudflare R2 or GitHub Pages), set:

```bash
VITE_REGIONAL_DATASET_BASE_URL="https://datasets.example.org/roadahead"
```

External origins must allow browser `fetch` requests (`Access-Control-Allow-Origin: *`) and serve `.json.gz` as raw binary bytes (`Content-Type: application/gzip` or `application/octet-stream`, without `Content-Encoding: gzip`).

## Publishing Real Generated Assets

1. Generate and validate packs with `npm run pipeline:build -- --regions=<CODE|all>` (or `.github/workflows/generate-regional-datasets.yml`).
2. Copy only actually generated and validated `.json.gz` archives alongside `manifest.json` and `ODbL-LICENSE.txt` to `public/datasets/` or your CORS-enabled static origin.
3. Ensure `manifest.json` `downloadUrl` entries use relative paths (`./ab.json.gz`) or full HTTPS URLs pointing to a CORS-enabled origin.
4. Keep `ODbL-LICENSE.txt` published beside the archives to satisfy OpenStreetMap ODbL 1.0 attribution and licensing requirements.
