#!/usr/bin/env python3
"""
Read-only spatial evidence collector for RoadAhead's 806 overlapping OSM records.

- Fetches and validates Statistics Canada 2021 Census boundaries via ArcGIS REST
  (Cartographic PR - lpr_000b21s_e primary; Digital PR - lpr_000a21s_e fallback).
  Verifies CRS (EPSG:3347), all 13 PRUID codes, polygon validity (repairing via
  shapely.make_valid if needed and logging every repair), and license metadata.
- Recovers full OSM geometry + version/timestamp for `way` and `relation` records:
    1) Primary: Exact archived Geofabrik dated .osm.pbf snapshots (processed one
       region at a time via `osmium getid -r` and immediately deleted).
    2) Fallback: Polite batched Overpass API (`out meta geom;`) with endpoint
       rotation, retry/backoff, explicit User-Agent, and post-snapshot edit flags.
- Computes authoritative EPSG:3347 measurements with GEOS (Shapely):
    - Nodes: point-in-polygon + exact distance (meters) to authoritative shared
      interprovincial boundary lines.
    - Ways: LineString length (meters) or Polygon area (m^2) split by province.
    - Relations: member completeness + multipolygon/linear/collection distribution
      split by province.

Zero modifications to repository datasets, source files, or live OSM data.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from pyproj import Transformer
    from shapely.geometry import (
        GeometryCollection,
        LineString,
        MultiLineString,
        MultiPolygon,
        Point,
        Polygon,
        shape,
    )
    from shapely.ops import linemerge, polygonize, transform, unary_union
    from shapely.strtree import STRtree
    from shapely.validation import explain_validity, make_valid
except ImportError as exc:
    print(f"FAIL: Missing required Python GIS dependency ({exc}). Install shapely and pyproj.", file=sys.stderr)
    sys.exit(1)

USER_AGENT = "RoadAhead-Authoritative-Overlap-Audit/1.0 (read-only research)"
OGL_CANADA_LICENCE = "Open Government Licence – Canada (https://open.canada.ca/en/open-government-licence-canada)"

STATCAN_LAYERS = {
    "cartographic_2021": {
        "base_url": "https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/0",
        "expected_name": "PR - lpr_000b21s_e",
    },
    "digital_2021": {
        "base_url": "https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Digital_boundary_files/MapServer/0",
        "expected_name": "PR - lpr_000a21s_e",
    },
}

PRUID_TO_CODE = {
    "10": "NL",
    "11": "PE",
    "12": "NS",
    "13": "NB",
    "24": "QC",
    "35": "ON",
    "46": "MB",
    "47": "SK",
    "48": "AB",
    "59": "BC",
    "60": "YT",
    "61": "NT",
    "62": "NU",
}
CODE_TO_PRUID = {v: k for k, v in PRUID_TO_CODE.items()}

GEOFABRIK_SLUGS = {
    "AB": "alberta",
    "BC": "british-columbia",
    "MB": "manitoba",
    "NB": "new-brunswick",
    "NL": "newfoundland-and-labrador",
    "NT": "northwest-territories",
    "NS": "nova-scotia",
    "NU": "nunavut",
    "ON": "ontario",
    "PE": "prince-edward-island",
    "QC": "quebec",
    "SK": "saskatchewan",
    "YT": "yukon",
}

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

LINEAR_HIGHWAY_OR_ROUTE_TAGS = {
    "highway",
    "waterway",
    "railway",
    "route",
    "barrier",
    "power",
}
AREA_FORCE_TAGS = {"amenity", "building", "landuse", "leisure", "natural", "tourism", "historic", "boundary", "shop", "place"}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def http_get_bytes(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict[str, str]]:
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": accept,
                "Accept-Encoding": "gzip",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                encoding = (resp.headers.get("Content-Encoding") or "").lower()
                if "gzip" in encoding:
                    raw = gzip.decompress(raw)
                headers = {k.lower(): v for k, v in resp.headers.items()}
                headers["final_url"] = resp.geturl()
                return raw, headers
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = exc
            if isinstance(exc, urllib.error.HTTPError) and exc.code == 404:
                raise
            if attempt < retries:
                sleep_s = min(30, 3 * (2 ** (attempt - 1)))
                print(f"  retry {attempt}/{retries} for {url} after error: {exc} (wait {sleep_s}s)", file=sys.stderr)
                time.sleep(sleep_s)
    assert last_err is not None
    raise last_err


def http_head_info(url: str, timeout: int = 20) -> dict[str, Any]:
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return {
                "ok": True,
                "status": resp.status,
                "finalUrl": resp.geturl(),
                "lastModified": resp.headers.get("Last-Modified"),
                "contentLength": int(resp.headers["Content-Length"]) if resp.headers.get("Content-Length", "").isdigit() else None,
            }
    except urllib.error.HTTPError as exc:
        return {"ok": False, "status": exc.code, "finalUrl": exc.geturl(), "error": f"HTTP {exc.code}"}
    except Exception as exc:
        return {"ok": False, "status": None, "finalUrl": url, "error": str(exc)}


EXPECTED_STATCAN_CRS = "EPSG:3347"
MAX_ARCGIS_PAGINATION_PAGES = 200


def parse_statcan_native_crs(service_meta: dict[str, Any]) -> str | None:
    sr = (
        ((service_meta.get("extent") or {}).get("spatialReference"))
        or service_meta.get("spatialReference")
        or {}
    )
    wkid = sr.get("latestWkid") or sr.get("wkid")
    return f"EPSG:{wkid}" if wkid else None


def assert_statcan_native_crs(
    service_meta: dict[str, Any],
    expected_crs: str = EXPECTED_STATCAN_CRS,
) -> str:
    native_crs = parse_statcan_native_crs(service_meta)
    if native_crs != expected_crs:
        raise RuntimeError(
            f"Unexpected StatCan native CRS: expected {expected_crs}, got {native_crs or 'missing'}"
        )
    return native_crs


def extract_exceeded_transfer_limit(fc: dict[str, Any]) -> bool:
    top_level = fc.get("exceededTransferLimit")
    props_level = (fc.get("properties") or {}).get("exceededTransferLimit") if isinstance(fc.get("properties"), dict) else None
    return top_level is True or props_level is True


def get_arcgis_oid_field(service_meta: dict[str, Any]) -> str | None:
    oid_field = service_meta.get("objectIdField")
    if isinstance(oid_field, str) and oid_field.strip():
        return oid_field.strip()
    for field in service_meta.get("fields") or []:
        if isinstance(field, dict) and field.get("type") == "esriFieldTypeOID":
            name = field.get("name")
            if isinstance(name, str) and name.strip():
                return name.strip()
    return None


def get_arcgis_supports_order_by(service_meta: dict[str, Any]) -> bool:
    adv_caps = service_meta.get("advancedQueryCapabilities")
    return bool(isinstance(adv_caps, dict) and adv_caps.get("supportsOrderBy") is True)


def extract_feature_pruid(feat: dict[str, Any]) -> str | None:
    props = feat.get("properties")
    if not isinstance(props, dict):
        return None
    raw = props.get("PRUID")
    if raw is None:
        for k, v in props.items():
            if isinstance(k, str) and k.lower() == "pruid":
                raw = v
                break
    if raw is None or isinstance(raw, bool):
        return None
    val = str(raw).strip()
    return val if val else None


def extract_feature_object_id(feat: dict[str, Any], oid_field: str | None) -> str | None:
    props = feat.get("properties")
    raw: Any = None
    if isinstance(props, dict):
        if oid_field and oid_field in props:
            raw = props[oid_field]
        else:
            target = (oid_field or "OBJECTID").lower()
            for k, v in props.items():
                if isinstance(k, str) and k.lower() == target:
                    raw = v
                    break
            if raw is None:
                for k, v in props.items():
                    if isinstance(k, str) and k.lower() == "objectid":
                        raw = v
                        break
    if raw is None:
        raw = feat.get("id")
    if raw is None or isinstance(raw, bool):
        return None
    val = str(raw).strip()
    return val if val else None


def validate_and_dedupe_statcan_features(
    features: list[Any],
    *,
    expected_pruid: str,
    code: str,
    oid_field: str | None,
    seen_by_oid: dict[str, str],
    require_oid: bool,
) -> tuple[list[dict[str, Any]], int]:
    """Validate every feature's PRUID and deduplicate across pages using OBJECTID."""
    new_features: list[dict[str, Any]] = []
    deduped_count = 0

    for idx, feat in enumerate(features):
        if not isinstance(feat, dict):
            raise RuntimeError(f"{code} (PRUID={expected_pruid}): feature at index {idx} is not a JSON object")

        feat_pruid = extract_feature_pruid(feat)
        if feat_pruid != expected_pruid:
            raise RuntimeError(
                f"{code} (PRUID={expected_pruid}): feature PRUID mismatch (got {feat_pruid!r})"
            )

        feat_oid = extract_feature_object_id(feat, oid_field)
        if feat_oid is None:
            if require_oid:
                raise RuntimeError(
                    f"{code} (PRUID={expected_pruid}): feature missing OBJECTID during paginated retrieval"
                )
            new_features.append(feat)
            continue

        geom_sig = json.dumps(feat.get("geometry"), sort_keys=True)
        if feat_oid in seen_by_oid:
            if seen_by_oid[feat_oid] != geom_sig:
                raise RuntimeError(
                    f"{code} (PRUID={expected_pruid}): conflicting geometry for duplicate OBJECTID={feat_oid}"
                )
            deduped_count += 1
            continue

        seen_by_oid[feat_oid] = geom_sig
        new_features.append(feat)

    return new_features, deduped_count


def fetch_statcan_region_geojson(
    *,
    base_url: str,
    pruid: str,
    code: str,
    max_allowable_offset: float,
    max_record_count: int | None,
    supports_pagination: bool,
    oid_field: str | None,
    cache_file: Path,
    supports_order_by: bool = False,
    http_get_fn: Any = http_get_bytes,
    max_pages: int = MAX_ARCGIS_PAGINATION_PAGES,
) -> tuple[dict[str, Any], int, int, bool]:
    """Fetch (or read from cache) a complete ArcGIS REST GeoJSON FeatureCollection for one PRUID.

    Returns (feature_collection, total_bytes, pages_fetched, exceeded_limit_observed).
    Raises RuntimeError if pagination cannot be completed, PRUIDs mismatch, or exceededTransferLimit remains unresolved.
    """
    if cache_file.exists() and cache_file.stat().st_size > 100:
        raw = cache_file.read_bytes()
        fc = json.loads(raw.decode("utf-8"))
        if not isinstance(fc, dict):
            raise RuntimeError(f"{code} (PRUID={pruid}): cached GeoJSON is not an object")
        if fc.get("error"):
            raise RuntimeError(str(fc["error"]))
        if extract_exceeded_transfer_limit(fc):
            raise RuntimeError(
                f"{code} (PRUID={pruid}): cached GeoJSON has exceededTransferLimit=true (incomplete)"
            )
        cached_features = fc.get("features")
        if not isinstance(cached_features, list):
            raise RuntimeError(f"{code} (PRUID={pruid}): cached GeoJSON missing features array")
        cached_pages = int(fc.get("paginationPages") or 1)
        seen_cached: dict[str, str] = {}
        deduped_cached, _ = validate_and_dedupe_statcan_features(
            cached_features,
            expected_pruid=pruid,
            code=code,
            oid_field=oid_field,
            seen_by_oid=seen_cached,
            require_oid=cached_pages > 1,
        )
        fc = {**fc, "features": deduped_cached}
        return fc, len(raw), cached_pages, False

    all_features: list[dict[str, Any]] = []
    seen_by_oid: dict[str, str] = {}
    result_offset = 0
    pages_fetched = 0
    total_bytes = 0
    raw_feature_count = 0
    deduplicated_count = 0
    exceeded_observed = False
    order_by_sent = False

    while True:
        pages_fetched += 1
        if pages_fetched > max_pages:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): ArcGIS pagination exceeded max_pages={max_pages} at offset {result_offset}"
            )

        params = {
            "where": f"PRUID='{pruid}'",
            "outFields": "PRUID,PRNAME,PRENAME,PREABBR",
            "outSR": "4326",
            "returnGeometry": "true",
            "f": "geojson",
        }
        if max_allowable_offset > 0:
            params["maxAllowableOffset"] = str(max_allowable_offset)

        use_pagination_params = result_offset > 0 or (supports_pagination and max_record_count is not None)
        if use_pagination_params:
            params["resultOffset"] = str(result_offset)
            if max_record_count is not None:
                params["resultRecordCount"] = str(max_record_count)
            if supports_order_by and oid_field:
                params["orderByFields"] = f"{oid_field} ASC"
                order_by_sent = True

        q_url = f"{base_url}/query?{urllib.parse.urlencode(params)}"
        page_raw, _ = http_get_fn(q_url, timeout=240, retries=3, accept="application/geo+json,application/json")
        total_bytes += len(page_raw)
        page_fc = json.loads(page_raw.decode("utf-8"))
        if not isinstance(page_fc, dict):
            raise RuntimeError(f"{code} (PRUID={pruid}): ArcGIS response is not a JSON object")
        if page_fc.get("error"):
            raise RuntimeError(str(page_fc["error"]))

        page_features = page_fc.get("features")
        if not isinstance(page_features, list):
            raise RuntimeError(f"{code} (PRUID={pruid}): ArcGIS response missing features array")

        exceeded = extract_exceeded_transfer_limit(page_fc)
        raw_feature_count += len(page_features)

        if exceeded and not supports_pagination:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): ArcGIS response set exceededTransferLimit=true but layer does not advertise supportsPagination"
            )
        if exceeded and not page_features:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): ArcGIS response set exceededTransferLimit=true with empty page at offset {result_offset}"
            )

        is_paginated = exceeded or pages_fetched > 1
        new_features, page_deduped = validate_and_dedupe_statcan_features(
            page_features,
            expected_pruid=pruid,
            code=code,
            oid_field=oid_field,
            seen_by_oid=seen_by_oid,
            require_oid=is_paginated,
        )
        deduplicated_count += page_deduped
        all_features.extend(new_features)

        if not exceeded:
            break

        exceeded_observed = True
        if not new_features:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): ArcGIS pagination returned zero new unique OBJECTIDs at offset {result_offset} (stuck or inconsistent pagination)"
            )
        result_offset += len(page_features)

    merged_fc: dict[str, Any] = {
        "type": "FeatureCollection",
        "features": all_features,
        "exceededTransferLimit": False,
        "paginationPages": pages_fetched,
        "rawFeatureCount": raw_feature_count,
        "deduplicatedFeatureCount": deduplicated_count,
        "orderBySent": order_by_sent,
    }
    cache_file.write_bytes(json.dumps(merged_fc).encode("utf-8"))
    return merged_fc, total_bytes, pages_fetched, exceeded_observed


def validate_statcan_layer_meta(layer_key: str, meta: dict[str, Any]) -> None:
    expected_codes = set(PRUID_TO_CODE.values())
    loaded_codes = set(meta.get("regionsLoaded") or [])
    missing_codes = sorted(expected_codes - loaded_codes)
    reported_missing = sorted(set(meta.get("regionsMissing") or []))
    errors = list(meta.get("errors") or [])

    issues: list[str] = []
    if meta.get("status") != "complete":
        issues.append(f"status={meta.get('status')!r} (expected 'complete')")
    if meta.get("nativeCrs") != EXPECTED_STATCAN_CRS:
        issues.append(f"nativeCrs={meta.get('nativeCrs')!r} (expected {EXPECTED_STATCAN_CRS!r})")
    if missing_codes:
        issues.append(f"missing PRUID regions={missing_codes}")
    if reported_missing:
        issues.append(f"regionsMissing={reported_missing}")
    if errors:
        issues.append(f"errors={errors}")

    if issues:
        raise RuntimeError(
            f"StatCan layer '{layer_key}' failed completeness validation: {'; '.join(issues)}"
        )


def assert_complete_statcan_layers(
    carto_meta: dict[str, Any],
    digital_meta: dict[str, Any],
) -> None:
    validate_statcan_layer_meta("cartographic_2021", carto_meta)
    validate_statcan_layer_meta("digital_2021", digital_meta)


def load_statcan_layer(
    layer_key: str,
    cache_dir: Path,
    max_allowable_offset: float,
    to_3347: Transformer,
    http_get_fn: Any = http_get_bytes,
) -> tuple[dict[str, Any], dict[str, Any]]:
    cfg = STATCAN_LAYERS[layer_key]
    base_url = cfg["base_url"]
    expected_codes = sorted(PRUID_TO_CODE.values())
    meta_out: dict[str, Any] = {
        "layerKey": layer_key,
        "url": base_url,
        "license": OGL_CANADA_LICENCE,
        "fetchedAt": utc_now_iso(),
        "maxAllowableOffsetDeg": max_allowable_offset,
        "status": "error",
        "layerName": None,
        "nativeCrs": None,
        "requestedOutputCrs": "EPSG:4326",
        "analysisCrs": EXPECTED_STATCAN_CRS,
        "maxRecordCount": None,
        "supportsPagination": False,
        "supportsOrderBy": False,
        "copyrightText": None,
        "regionsLoaded": [],
        "regionsMissing": list(expected_codes),
        "repairedInvalidPolygons": [],
        "regionStats": {},
        "errors": [],
    }
    geoms_3347: dict[str, Any] = {}

    try:
        raw_meta, _ = http_get_fn(f"{base_url}?f=json", timeout=60, retries=3, accept="application/json")
        service_meta = json.loads(raw_meta.decode("utf-8"))
        if not isinstance(service_meta, dict):
            raise RuntimeError("Service metadata response is not a JSON object")
        if service_meta.get("error"):
            raise RuntimeError(str(service_meta["error"]))
        meta_out["layerName"] = service_meta.get("name")
        meta_out["nativeCrs"] = parse_statcan_native_crs(service_meta)
        meta_out["copyrightText"] = service_meta.get("copyrightText") or None
        raw_mrc = service_meta.get("maxRecordCount")
        if isinstance(raw_mrc, int) and not isinstance(raw_mrc, bool) and raw_mrc > 0:
            meta_out["maxRecordCount"] = raw_mrc
        adv_caps = service_meta.get("advancedQueryCapabilities")
        meta_out["supportsPagination"] = bool(isinstance(adv_caps, dict) and adv_caps.get("supportsPagination"))
        meta_out["supportsOrderBy"] = get_arcgis_supports_order_by(service_meta)
        oid_field = get_arcgis_oid_field(service_meta)
        assert_statcan_native_crs(service_meta, EXPECTED_STATCAN_CRS)
    except Exception as exc:
        meta_out["errors"].append(f"Metadata check failed: {exc}")
        return meta_out, geoms_3347

    layer_cache = cache_dir / layer_key
    layer_cache.mkdir(parents=True, exist_ok=True)
    meta_out["regionsMissing"] = []

    for pruid, code in sorted(PRUID_TO_CODE.items()):
        cache_file = layer_cache / f"{code}_{pruid}.geojson"
        try:
            if not cache_file.exists() or cache_file.stat().st_size <= 100:
                print(f"[{layer_key}] Downloading {code} (PRUID={pruid})...", flush=True)
            fc, total_bytes, pages_fetched, exceeded_observed = fetch_statcan_region_geojson(
                base_url=base_url,
                pruid=pruid,
                code=code,
                max_allowable_offset=max_allowable_offset,
                max_record_count=meta_out["maxRecordCount"],
                supports_pagination=meta_out["supportsPagination"],
                supports_order_by=meta_out["supportsOrderBy"],
                oid_field=oid_field,
                cache_file=cache_file,
                http_get_fn=http_get_fn,
            )
            features = fc.get("features") or []
            if not features:
                meta_out["regionsMissing"].append(code)
                meta_out["errors"].append(f"{code} (PRUID={pruid}): zero features returned")
                continue

            parts = []
            vertex_count = 0
            for feat in features:
                geom_json = feat.get("geometry") if isinstance(feat, dict) else None
                if not geom_json:
                    continue
                g = shape(geom_json)
                vertex_count += count_vertices(geom_json.get("coordinates"))
                parts.append(g)

            if not parts:
                meta_out["regionsMissing"].append(code)
                meta_out["errors"].append(f"{code} (PRUID={pruid}): features had empty geometry")
                continue

            geom_4326 = unary_union(parts) if len(parts) > 1 else parts[0]
            geom_proj = transform(to_3347.transform, geom_4326)
            valid_before = bool(geom_proj.is_valid)
            invalid_reason = None if valid_before else explain_validity(geom_proj)
            if not valid_before:
                geom_proj = make_valid(geom_proj)
                meta_out["repairedInvalidPolygons"].append(
                    {"regionCode": code, "reason": invalid_reason, "validAfter": bool(geom_proj.is_valid)}
                )
            geoms_3347[code] = geom_proj
            meta_out["regionsLoaded"].append(code)
            meta_out["regionStats"][code] = {
                "pruid": pruid,
                "featureCount": len(features),
                "geometryType": geom_proj.geom_type,
                "vertexCount": vertex_count,
                "validBeforeRepair": valid_before,
                "validAfterRepair": bool(geom_proj.is_valid),
                "areaKm2": round(float(geom_proj.area) / 1_000_000.0, 2),
                "geojsonBytes": total_bytes,
                "paginationPages": pages_fetched,
                "exceededTransferLimitObserved": exceeded_observed,
                "deduplicatedFeatureCount": int(fc.get("deduplicatedFeatureCount") or 0),
                "orderBySent": bool(fc.get("orderBySent") or False),
            }
        except Exception as exc:
            meta_out["regionsMissing"].append(code)
            meta_out["errors"].append(f"{code} (PRUID={pruid}) failed: {exc}")

    loaded_set = set(meta_out["regionsLoaded"])
    missing_codes = sorted(set(expected_codes) - loaded_set)
    meta_out["regionsLoaded"] = sorted(loaded_set)
    meta_out["regionsMissing"] = missing_codes

    if not missing_codes and not meta_out["errors"] and meta_out["nativeCrs"] == EXPECTED_STATCAN_CRS:
        meta_out["status"] = "complete"
    elif loaded_set:
        meta_out["status"] = "partial"
    else:
        meta_out["status"] = "error"
    return meta_out, geoms_3347


def count_vertices(coords: Any) -> int:
    if not isinstance(coords, list) or not coords:
        return 0
    if isinstance(coords[0], (int, float)):
        return 1
    return sum(count_vertices(item) for item in coords)


def build_shared_boundaries(geoms_3347: dict[str, Any]) -> list[tuple[str, str, Any]]:
    """Build exact shared border linework between adjacent provinces/territories."""
    codes = sorted(geoms_3347.keys())
    shared: list[tuple[str, str, Any]] = []
    for i in range(len(codes)):
        for j in range(i + 1, len(codes)):
            a, b = codes[i], codes[j]
            ga, gb = geoms_3347[a], geoms_3347[b]
            if not ga.intersects(gb):
                continue
            inter = ga.boundary.intersection(gb.boundary)
            if not inter.is_empty and inter.length > 0:
                shared.append((a, b, inter))
    return shared


def candidate_pbf_urls(region_code: str, snapshot_date: str | None) -> list[dict[str, str]]:
    slug = GEOFABRIK_SLUGS[region_code]
    urls: list[dict[str, str]] = []
    if snapshot_date and re.match(r"^\d{4}-\d{2}-\d{2}$", snapshot_date):
        yymmdd = snapshot_date[2:4] + snapshot_date[5:7] + snapshot_date[8:10]
        # Geofabrik updated daily extracts carry YYMMDD matching snapshotDate or the day prior.
        urls.append(
            {
                "kind": f"dated_{yymmdd}",
                "url": f"https://download.geofabrik.de/north-america/canada/{slug}/{slug}-{yymmdd}.osm.pbf",
            }
        )
        try:
            dt = datetime.strptime(snapshot_date, "%Y-%m-%d")
            prev = dt.fromordinal(dt.toordinal() - 1).strftime("%y%m%d")
            urls.append(
                {
                    "kind": f"dated_{prev}",
                    "url": f"https://download.geofabrik.de/north-america/canada/{slug}/{slug}-{prev}.osm.pbf",
                }
            )
            # Yukon archives monthly on the 1st (e.g., yukon-261201.osm.pbf served through Dec 2026).
            month_first = dt.replace(day=1).strftime("%y%m%d")
            if region_code == "YT" or month_first != yymmdd:
                urls.append(
                    {
                        "kind": f"monthly_{month_first}",
                        "url": f"https://download.geofabrik.de/north-america/canada/{slug}/{slug}-{month_first}.osm.pbf",
                    }
                )
        except ValueError:
            pass
    return urls


def extract_subset_with_osmium(pbf_path: Path, element_ids: list[str], out_xml: Path) -> None:
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as id_file:
        id_path = Path(id_file.name)
        for eid in sorted(set(element_ids)):
            id_file.write(f"{eid}\n")
    try:
        cmd = [
            "osmium",
            "getid",
            "--with-referenced",
            "--overwrite",
            "-i",
            str(id_path),
            "-o",
            str(out_xml),
            str(pbf_path),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if res.returncode != 0:
            raise RuntimeError(f"osmium getid failed ({res.returncode}): {res.stderr.strip()}")
    finally:
        id_path.unlink(missing_ok=True)


def parse_osm_xml_elements(xml_path: Path, source_label: str, source_meta: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Parse OSM XML produced by `osmium getid -r` into normalized element geometry dicts."""
    nodes: dict[int, tuple[float, float]] = {}
    raw_ways: dict[int, dict[str, Any]] = {}
    raw_rels: dict[int, dict[str, Any]] = {}

    for _event, elem in ET.iterparse(str(xml_path), events=("end",)):
        tag = elem.tag
        if tag == "node":
            nid = int(elem.attrib["id"])
            if "lat" in elem.attrib and "lon" in elem.attrib:
                nodes[nid] = (float(elem.attrib["lon"]), float(elem.attrib["lat"]))
            elem.clear()
        elif tag == "way":
            wid = int(elem.attrib["id"])
            nds = [int(nd.attrib["ref"]) for nd in elem.findall("nd") if "ref" in nd.attrib]
            tags = {t.attrib["k"]: t.attrib["v"] for t in elem.findall("tag") if "k" in t.attrib and "v" in t.attrib}
            raw_ways[wid] = {
                "id": wid,
                "version": int(elem.attrib["version"]) if elem.attrib.get("version", "").isdigit() else None,
                "timestamp": elem.attrib.get("timestamp"),
                "nodeRefs": nds,
                "tags": tags,
            }
            elem.clear()
        elif tag == "relation":
            rid = int(elem.attrib["id"])
            members = [
                {"type": m.attrib.get("type", ""), "ref": int(m.attrib["ref"]), "role": m.attrib.get("role", "")}
                for m in elem.findall("member")
                if m.attrib.get("ref", "").isdigit()
            ]
            tags = {t.attrib["k"]: t.attrib["v"] for t in elem.findall("tag") if "k" in t.attrib and "v" in t.attrib}
            raw_rels[rid] = {
                "id": rid,
                "version": int(elem.attrib["version"]) if elem.attrib.get("version", "").isdigit() else None,
                "timestamp": elem.attrib.get("timestamp"),
                "members": members,
                "tags": tags,
            }
            elem.clear()

    results: dict[str, dict[str, Any]] = {}

    for wid, w in raw_ways.items():
        coords: list[tuple[float, float]] = []
        missing_nodes = 0
        for nref in w["nodeRefs"]:
            pt = nodes.get(nref)
            if pt is None:
                missing_nodes += 1
            else:
                coords.append(pt)
        results[f"way/{wid}"] = {
            "osmElementType": "way",
            "osmElementId": wid,
            "source": source_label,
            "sourceMeta": source_meta,
            "version": w["version"],
            "timestamp": w["timestamp"],
            "tags": w["tags"],
            "coords": coords,
            "expectedMemberCount": len(w["nodeRefs"]),
            "resolvedMemberCount": len(coords),
            "missingMemberRefs": missing_nodes,
            "nestedRelationRefs": 0,
            "isComplete": len(coords) >= 2 and missing_nodes == 0,
        }

    for rid, r in raw_rels.items():
        expected = len(r["members"])
        resolved = 0
        missing = 0
        nested_rels = 0
        member_lines: list[tuple[str, list[tuple[float, float]]]] = []
        member_points: list[tuple[float, float]] = []
        for m in r["members"]:
            if m["type"] == "way":
                w = raw_ways.get(m["ref"])
                if not w:
                    missing += 1
                    continue
                wcoords = [nodes[n] for n in w["nodeRefs"] if n in nodes]
                if len(wcoords) >= 2 and len(wcoords) == len(w["nodeRefs"]):
                    member_lines.append((m["role"], wcoords))
                    resolved += 1
                else:
                    if len(wcoords) >= 2:
                        member_lines.append((m["role"], wcoords))
                    missing += 1
            elif m["type"] == "node":
                pt = nodes.get(m["ref"])
                if pt is None:
                    missing += 1
                else:
                    member_points.append(pt)
                    resolved += 1
            elif m["type"] == "relation":
                nested_rels += 1
                missing += 1
            else:
                missing += 1

        results[f"relation/{rid}"] = {
            "osmElementType": "relation",
            "osmElementId": rid,
            "source": source_label,
            "sourceMeta": source_meta,
            "version": r["version"],
            "timestamp": r["timestamp"],
            "tags": r["tags"],
            "memberLines": member_lines,
            "memberPoints": member_points,
            "expectedMemberCount": expected,
            "resolvedMemberCount": resolved,
            "missingMemberRefs": missing,
            "nestedRelationRefs": nested_rels,
            "isComplete": expected > 0 and missing == 0,
        }

    return results


def fetch_overpass_batch(targets: list[tuple[str, int]], snapshot_cutoff_iso: str | None) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
    """Fetch missing ways/relations via polite batched Overpass `out meta geom;`."""
    found: dict[str, dict[str, Any]] = {}
    logs: list[dict[str, Any]] = []
    batch_size = 25

    for idx in range(0, len(targets), batch_size):
        batch = targets[idx : idx + batch_size]
        lines = ["[out:json][timeout:60];", "("]
        for etype, eid in batch:
            lines.append(f"  {etype}({eid});")
        lines.append(");")
        lines.append("out meta geom;")
        query = "\n".join(lines)
        query_ts = utc_now_iso()
        body = urllib.parse.urlencode({"data": query}).encode("utf-8")

        batch_ok = False
        last_err = ""
        for endpoint in OVERPASS_ENDPOINTS:
            for attempt in range(1, 3):
                req = urllib.request.Request(
                    endpoint,
                    data=body,
                    method="POST",
                    headers={
                        "User-Agent": USER_AGENT,
                        "Content-Type": "application/x-www-form-urlencoded",
                        "Accept": "application/json",
                    },
                )
                try:
                    with urllib.request.urlopen(req, timeout=75) as resp:
                        payload = json.loads(resp.read().decode("utf-8"))
                    elements = payload.get("elements") or []
                    for el in elements:
                        etype = el.get("type")
                        eid = el.get("id")
                        if etype not in ("way", "relation") or not isinstance(eid, int):
                            continue
                        meta = {
                            "endpoint": endpoint,
                            "queryTimestamp": query_ts,
                            "snapshotCutoffIso": snapshot_cutoff_iso,
                        }
                        if etype == "way":
                            geom_pts = [(g["lon"], g["lat"]) for g in (el.get("geometry") or []) if "lon" in g and "lat" in g]
                            expected = len(el.get("nodes") or []) or len(geom_pts)
                            found[f"way/{eid}"] = {
                                "osmElementType": "way",
                                "osmElementId": eid,
                                "source": "overpass_live_fallback",
                                "sourceMeta": meta,
                                "version": el.get("version"),
                                "timestamp": el.get("timestamp"),
                                "tags": el.get("tags") or {},
                                "coords": geom_pts,
                                "expectedMemberCount": expected,
                                "resolvedMemberCount": len(geom_pts),
                                "missingMemberRefs": max(0, expected - len(geom_pts)),
                                "nestedRelationRefs": 0,
                                "isComplete": len(geom_pts) >= 2 and len(geom_pts) >= expected,
                            }
                        else:
                            members = el.get("members") or []
                            member_lines = []
                            member_points = []
                            resolved = 0
                            missing = 0
                            nested = 0
                            for m in members:
                                mt = m.get("type")
                                if mt == "way":
                                    gpts = [(g["lon"], g["lat"]) for g in (m.get("geometry") or []) if "lon" in g and "lat" in g]
                                    if len(gpts) >= 2:
                                        member_lines.append((m.get("role", ""), gpts))
                                        resolved += 1
                                    else:
                                        missing += 1
                                elif mt == "node" and "lon" in m and "lat" in m:
                                    member_points.append((m["lon"], m["lat"]))
                                    resolved += 1
                                elif mt == "relation":
                                    nested += 1
                                    missing += 1
                                else:
                                    missing += 1
                            found[f"relation/{eid}"] = {
                                "osmElementType": "relation",
                                "osmElementId": eid,
                                "source": "overpass_live_fallback",
                                "sourceMeta": meta,
                                "version": el.get("version"),
                                "timestamp": el.get("timestamp"),
                                "tags": el.get("tags") or {},
                                "memberLines": member_lines,
                                "memberPoints": member_points,
                                "expectedMemberCount": len(members),
                                "resolvedMemberCount": resolved,
                                "missingMemberRefs": missing,
                                "nestedRelationRefs": nested,
                                "isComplete": len(members) > 0 and missing == 0,
                            }
                    logs.append({"batch": idx // batch_size + 1, "requested": len(batch), "returned": len(elements), "endpoint": endpoint, "queryTimestamp": query_ts, "status": "ok"})
                    batch_ok = True
                    break
                except Exception as exc:
                    last_err = str(exc)
                    time.sleep(min(20, 4 * attempt))
            if batch_ok:
                break
        if not batch_ok:
            logs.append({"batch": idx // batch_size + 1, "requested": len(batch), "returned": 0, "queryTimestamp": query_ts, "status": "error", "error": last_err})
        time.sleep(2.0)

    return found, logs


def way_is_area(coords: list[tuple[float, float]], tags: dict[str, str]) -> bool:
    if len(coords) < 4 or coords[0] != coords[-1]:
        return False
    area_tag = (tags.get("area") or "").lower()
    if area_tag == "yes":
        return True
    if area_tag == "no":
        return False
    if any(k in tags for k in AREA_FORCE_TAGS):
        return True
    if any(k in tags for k in LINEAR_HIGHWAY_OR_ROUTE_TAGS):
        return False
    return True


def build_shapely_geometry(rec: dict[str, Any]) -> tuple[Any | None, str]:
    """Assemble WGS84 Shapely geometry for a way or relation."""
    etype = rec["osmElementType"]
    tags = rec.get("tags") or {}
    if etype == "way":
        coords = rec.get("coords") or []
        if len(coords) < 2:
            return None, "invalid"
        if way_is_area(coords, tags):
            try:
                poly = Polygon(coords)
                if not poly.is_valid:
                    poly = make_valid(poly)
                if poly.area > 0:
                    return poly, "polygon"
            except Exception:
                pass
        return LineString(coords), "line"

    # Relation
    member_lines = rec.get("memberLines") or []
    member_points = rec.get("memberPoints") or []
    rel_type = (tags.get("type") or "").lower()

    if rel_type in ("multipolygon", "boundary") and member_lines:
        outer_lines = [LineString(pts) for role, pts in member_lines if role in ("outer", "") and len(pts) >= 2]
        inner_lines = [LineString(pts) for role, pts in member_lines if role == "inner" and len(pts) >= 2]
        try:
            outers = list(polygonize(unary_union(outer_lines))) if outer_lines else []
            inners = list(polygonize(unary_union(inner_lines))) if inner_lines else []
            if outers:
                outer_union = unary_union(outers)
                geom = outer_union.difference(unary_union(inners)) if inners else outer_union
                if not geom.is_valid:
                    geom = make_valid(geom)
                if not geom.is_empty and geom.area > 0:
                    return geom, "multipolygon"
        except Exception:
            pass

    geoms = []
    if member_lines:
        ls = [LineString(pts) for _role, pts in member_lines if len(pts) >= 2]
        if ls:
            merged = linemerge(ls) if len(ls) > 1 else ls[0]
            geoms.append(merged)
    if member_points:
        for pt in member_points:
            geoms.append(Point(pt))
    if not geoms:
        return None, "invalid"
    if len(geoms) == 1:
        return geoms[0], "line" if isinstance(geoms[0], (LineString, MultiLineString)) else "point"
    return GeometryCollection(geoms), "collection"


def measure_geometry_across_provinces(
    geom_proj: Any,
    geom_class: str,
    provs_proj: dict[str, Any],
    prov_tree: STRtree,
    prov_codes_ordered: list[str],
) -> tuple[str, float, list[dict[str, Any]]]:
    """Compute exact EPSG:3347 area (m^2) or length (m) share in every province/territory."""
    candidate_idxs = prov_tree.query(geom_proj)
    distributions: list[dict[str, Any]] = []

    if geom_class in ("polygon", "multipolygon"):
        metric = "area_m2"
        total_measure = float(geom_proj.area)
        for idx in candidate_idxs:
            code = prov_codes_ordered[int(idx)]
            inter = geom_proj.intersection(provs_proj[code])
            val = float(inter.area)
            if val > 0:
                distributions.append({"regionCode": code, "measure": round(val, 2), "sharePercent": round((val / total_measure) * 100.0, 4) if total_measure > 0 else 0.0})
    elif geom_class == "line":
        metric = "length_m"
        total_measure = float(geom_proj.length)
        for idx in candidate_idxs:
            code = prov_codes_ordered[int(idx)]
            inter = geom_proj.intersection(provs_proj[code])
            val = float(inter.length)
            if val > 0:
                distributions.append({"regionCode": code, "measure": round(val, 2), "sharePercent": round((val / total_measure) * 100.0, 4) if total_measure > 0 else 0.0})
    else:
        # Mixed GeometryCollection: prefer area if present, else length, else point presence.
        total_area = float(sum(g.area for g in geom_proj.geoms if g.area > 0)) if hasattr(geom_proj, "geoms") else float(geom_proj.area)
        total_len = float(sum(g.length for g in geom_proj.geoms if g.area == 0 and g.length > 0)) if hasattr(geom_proj, "geoms") else float(geom_proj.length)
        if total_area > 0:
            metric = "area_m2"
            total_measure = total_area
            for idx in candidate_idxs:
                code = prov_codes_ordered[int(idx)]
                inter = geom_proj.intersection(provs_proj[code])
                val = float(inter.area)
                if val > 0:
                    distributions.append({"regionCode": code, "measure": round(val, 2), "sharePercent": round((val / total_measure) * 100.0, 4)})
        elif total_len > 0:
            metric = "length_m"
            total_measure = total_len
            for idx in candidate_idxs:
                code = prov_codes_ordered[int(idx)]
                inter = geom_proj.intersection(provs_proj[code])
                val = float(inter.length)
                if val > 0:
                    distributions.append({"regionCode": code, "measure": round(val, 2), "sharePercent": round((val / total_measure) * 100.0, 4)})
        else:
            metric = "member_count"
            pts = [g for g in getattr(geom_proj, "geoms", [geom_proj]) if g.geom_type == "Point"]
            total_measure = float(len(pts))
            for idx in candidate_idxs:
                code = prov_codes_ordered[int(idx)]
                cnt = sum(1 for p in pts if provs_proj[code].intersects(p))
                if cnt > 0:
                    distributions.append({"regionCode": code, "measure": float(cnt), "sharePercent": round((cnt / total_measure) * 100.0, 4) if total_measure > 0 else 0.0})

    distributions.sort(key=lambda d: (-d["sharePercent"], d["regionCode"]))
    return metric, round(total_measure, 2), distributions


def _parse_utc_aware_iso(value: str | None) -> datetime | None:
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if not raw:
        return None
    # Require explicit datetime with time component; reject bare dates or malformed strings.
    if "T" not in raw and "t" not in raw:
        return None
    normalized = raw[:-1] + "+00:00" if raw.endswith(("Z", "z")) else raw
    try:
        dt = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    if dt.tzinfo is None or dt.utcoffset() is None:
        return None
    return dt.astimezone(timezone.utc)


def evaluate_changed_after_snapshot(osm_ts: str | None, snapshot_cutoff_iso: str | None) -> bool | None:
    t_osm = _parse_utc_aware_iso(osm_ts)
    t_cut = _parse_utc_aware_iso(snapshot_cutoff_iso)
    if t_osm is None or t_cut is None:
        return None
    return t_osm > t_cut


def main() -> None:
    parser = argparse.ArgumentParser(description="Collect authoritative StatCan 2021 + OSM geometry evidence (read-only).")
    parser.add_argument("--review-json", required=True, help="Path to OVERLAP_RECORD_LEVEL_REVIEW.json")
    parser.add_argument("--manifest-json", default="", help="Optional path to dataset manifest.json for exact per-region snapshotDate")
    parser.add_argument("--out-json", required=True, help="Output path for spatial-evidence.json")
    parser.add_argument("--cache-dir", default="/tmp/statcan-cache", help="Temporary directory for downloaded boundary GeoJSONs")
    parser.add_argument("--default-snapshot-date", default="2026-12-20", help="Fallback YYYY-MM-DD snapshot date if manifest unavailable")
    parser.add_argument("--max-allowable-offset", type=float, default=0.0, help="ArcGIS maxAllowableOffset (0 = full resolution)")
    parser.add_argument("--skip-pbf", action="store_true", help="Skip dated Geofabrik PBF download and use Overpass fallback only")
    parser.add_argument("--skip-overpass", action="store_true", help="Skip live Overpass fallback for elements missing from PBFs")
    args = parser.parse_args()

    review_path = Path(args.review_json).resolve()
    review = json.loads(review_path.read_text(encoding="utf-8"))
    records: list[dict[str, Any]] = []
    for pair_list in (review.get("recordsByRegionPair") or {}).values():
        records.extend(pair_list)

    snapshot_by_region: dict[str, str] = {}
    if args.manifest_json and Path(args.manifest_json).exists():
        manifest = json.loads(Path(args.manifest_json).read_text(encoding="utf-8"))
        for entry in manifest.get("regions") or []:
            if entry.get("regionCode") and entry.get("snapshotDate"):
                snapshot_by_region[entry["regionCode"]] = str(entry["snapshotDate"])[:10]

    default_snap = args.default_snapshot_date
    snapshot_cutoff_iso = f"{default_snap}T23:59:59Z"

    to_3347 = Transformer.from_crs("EPSG:4326", "EPSG:3347", always_xy=True)
    cache_dir = Path(args.cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)

    print("Step 1/4: Loading Statistics Canada 2021 Cartographic & Digital boundaries...", flush=True)
    carto_meta, carto_geoms = load_statcan_layer("cartographic_2021", cache_dir, args.max_allowable_offset, to_3347)
    digital_meta, digital_geoms = load_statcan_layer("digital_2021", cache_dir, args.max_allowable_offset, to_3347)

    try:
        assert_complete_statcan_layers(carto_meta, digital_meta)
    except RuntimeError as exc:
        print(f"FAIL: Aborting before spatial classification due to incomplete StatCan boundaries: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)

    carto_codes = sorted(carto_geoms.keys())
    carto_tree = STRtree([carto_geoms[c] for c in carto_codes]) if carto_codes else None
    digital_codes = sorted(digital_geoms.keys())
    digital_tree = STRtree([digital_geoms[c] for c in digital_codes]) if digital_codes else None

    carto_shared = build_shared_boundaries(carto_geoms) if len(carto_geoms) >= 2 else []
    digital_shared = build_shared_boundaries(digital_geoms) if len(digital_geoms) >= 2 else []

    # Separate ways & relations needing full geometry
    non_node_records = [r for r in records if r.get("osmElementType") in ("way", "relation") and r.get("osmElementId") is not None]
    print(f"Step 2/4: Recovering full geometry for {len(non_node_records)} way/relation records (nodes={len(records) - len(non_node_records)})...", flush=True)

    recovered_geom: dict[str, dict[str, Any]] = {}
    pbf_provenance: list[dict[str, Any]] = []

    if not args.skip_pbf and non_node_records:
        # Group target IDs by region pack so each PBF is downloaded, queried, and deleted ONCE.
        ids_by_region: dict[str, set[str]] = {}
        for r in non_node_records:
            short_id = f"{'w' if r['osmElementType'] == 'way' else 'r'}{r['osmElementId']}"
            for reg in r.get("regionalPacks") or []:
                ids_by_region.setdefault(reg, set()).add(short_id)

        for reg in sorted(ids_by_region.keys()):
            needed_ids = [
                eid for eid in ids_by_region[reg]
                if f"{'way' if eid.startswith('w') else 'relation'}/{eid[1:]}" not in recovered_geom
            ]
            if not needed_ids:
                continue

            snap_date = snapshot_by_region.get(reg, default_snap)
            candidates = candidate_pbf_urls(reg, snap_date)
            chosen: dict[str, Any] | None = None
            for cand in candidates:
                info = http_head_info(cand["url"])
                if info.get("ok"):
                    chosen = {**cand, **info}
                    break

            if not chosen:
                pbf_provenance.append(
                    {"regionCode": reg, "snapshotDate": snap_date, "status": "unavailable", "tried": [c["url"] for c in candidates]}
                )
                continue

            with tempfile.TemporaryDirectory(prefix=f"pbf_{reg}_") as td:
                pbf_file = Path(td) / f"{reg.lower()}.osm.pbf"
                xml_file = Path(td) / f"{reg.lower()}_subset.osm"
                try:
                    print(f"  [PBF {reg}] Downloading {chosen['url']} ({chosen.get('contentLength')} bytes)...", flush=True)
                    subprocess.run(
                        ["curl", "-fsSL", "--retry", "3", "--max-time", "600", "-A", USER_AGENT, "-o", str(pbf_file), chosen["url"]],
                        check=True,
                    )
                    extract_subset_with_osmium(pbf_file, needed_ids, xml_file)
                    parsed = parse_osm_xml_elements(
                        xml_file,
                        "pbf_exact_snapshot",
                        {
                            "regionCode": reg,
                            "url": chosen["url"],
                            "finalUrl": chosen.get("finalUrl"),
                            "snapshotDate": snap_date,
                            "lastModified": chosen.get("lastModified"),
                            "contentLength": chosen.get("contentLength"),
                            "queryTimestamp": utc_now_iso(),
                        },
                    )
                    newly_added = 0
                    for key, item in parsed.items():
                        # Only accept requested IDs (referenced member ways were included by osmium -r).
                        short_k = f"{'w' if item['osmElementType'] == 'way' else 'r'}{item['osmElementId']}"
                        if short_k not in ids_by_region[reg]:
                            continue
                        existing = recovered_geom.get(key)
                        if existing is None or (item["isComplete"] and not existing["isComplete"]):
                            recovered_geom[key] = item
                            newly_added += 1
                    pbf_provenance.append(
                        {
                            "regionCode": reg,
                            "snapshotDate": snap_date,
                            "url": chosen["url"],
                            "finalUrl": chosen.get("finalUrl"),
                            "lastModified": chosen.get("lastModified"),
                            "contentLength": chosen.get("contentLength"),
                            "requestedCount": len(needed_ids),
                            "recoveredCount": newly_added,
                            "status": "ok",
                        }
                    )
                except Exception as exc:
                    pbf_provenance.append(
                        {"regionCode": reg, "snapshotDate": snap_date, "url": chosen["url"], "status": "error", "error": str(exc)}
                    )

    # Identify any ways/relations still missing or incomplete and try polite batched Overpass fallback.
    overpass_targets: list[tuple[str, int]] = []
    seen_targets: set[str] = set()
    for r in non_node_records:
        k = f"{r['osmElementType']}/{r['osmElementId']}"
        if k in seen_targets:
            continue
        existing = recovered_geom.get(k)
        if existing is None or not existing.get("isComplete"):
            overpass_targets.append((r["osmElementType"], int(r["osmElementId"])))
            seen_targets.add(k)

    overpass_logs: list[dict[str, Any]] = []
    if not args.skip_overpass and overpass_targets:
        print(f"Step 3/4: Fetching {len(overpass_targets)} missing/incomplete way/relation records via Overpass fallback...", flush=True)
        op_found, overpass_logs = fetch_overpass_batch(overpass_targets, snapshot_cutoff_iso)
        for k, item in op_found.items():
            existing = recovered_geom.get(k)
            if existing is None or (item["isComplete"] and not existing["isComplete"]):
                recovered_geom[k] = item
    else:
        print("Step 3/4: Overpass fallback skipped or not needed.", flush=True)

    print("Step 4/4: Running EPSG:3347 authoritative spatial intersections...", flush=True)
    evidence_by_osm_key: dict[str, Any] = {}
    for r in records:
        osm_key = r["osmKey"]
        etype = r["osmElementType"]
        eid = r.get("osmElementId")
        coords = r.get("coordinates") or {}
        lat = coords.get("lat")
        lng = coords.get("lng")

        if etype == "node":
            if carto_tree is None or not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)):
                evidence_by_osm_key[osm_key] = {
                    "osmKey": osm_key,
                    "osmElementType": "node",
                    "boundaryLayerUsed": "none",
                    "boundaryLookupStatus": "error",
                    "boundaryLookupError": "StatCan Cartographic boundary unavailable or invalid node coordinates",
                    "matchedProvinces": [],
                    "distanceToNearestSharedBorderM": None,
                    "nearestSharedBorderPair": None,
                    "geometry": {
                        "source": "review_json_node_point",
                        "retrievalStatus": "ok" if isinstance(lat, (int, float)) else "missing",
                        "geometryClass": "point",
                        "isComplete": True,
                        "expectedMemberCount": 1,
                        "resolvedMemberCount": 1,
                        "missingMemberRefs": 0,
                        "nestedRelationRefs": 0,
                        "osmVersion": None,
                        "osmTimestamp": None,
                        "queryTimestamp": utc_now_iso(),
                        "changedAfterSnapshot": None,
                        "metric": "point",
                        "totalMeasure": 1.0,
                        "distributions": [],
                    },
                }
                continue

            px, py = to_3347.transform(lng, lat)
            pt_proj = Point(px, py)
            hits = [carto_codes[int(idx)] for idx in carto_tree.query(pt_proj) if carto_geoms[carto_codes[int(idx)]].intersects(pt_proj)]
            layer_used = "cartographic_2021"
            shared_pool = carto_shared

            if not hits and digital_tree is not None:
                hits = [digital_codes[int(idx)] for idx in digital_tree.query(pt_proj) if digital_geoms[digital_codes[int(idx)]].intersects(pt_proj)]
                if hits:
                    layer_used = "digital_2021"
                    shared_pool = digital_shared
                else:
                    layer_used = "none"

            nearest_dist: float | None = None
            nearest_pair: str | None = None
            for a, b, line in shared_pool:
                d = float(pt_proj.distance(line))
                if nearest_dist is None or d < nearest_dist:
                    nearest_dist = d
                    nearest_pair = f"{a}-{b}"

            evidence_by_osm_key[osm_key] = {
                "osmKey": osm_key,
                "osmElementType": "node",
                "boundaryLayerUsed": layer_used,
                "boundaryLookupStatus": "matched" if hits else "no_feature_returned",
                "boundaryLookupError": None,
                "matchedProvinces": sorted(hits),
                "distanceToNearestSharedBorderM": round(nearest_dist, 2) if nearest_dist is not None else None,
                "nearestSharedBorderPair": nearest_pair,
                "geometry": {
                    "source": "review_json_node_point",
                    "retrievalStatus": "ok",
                    "geometryClass": "point",
                    "isComplete": True,
                    "expectedMemberCount": 1,
                    "resolvedMemberCount": 1,
                    "missingMemberRefs": 0,
                    "nestedRelationRefs": 0,
                    "osmVersion": None,
                    "osmTimestamp": None,
                    "queryTimestamp": utc_now_iso(),
                    "changedAfterSnapshot": None,
                    "metric": "point",
                    "totalMeasure": 1.0,
                    "distributions": [
                        {"regionCode": c, "measure": 1.0, "sharePercent": 100.0 if len(hits) == 1 else round(100.0 / len(hits), 4)}
                        for c in sorted(hits)
                    ],
                },
            }
            continue

        # Way or Relation
        raw_el = recovered_geom.get(f"{etype}/{eid}")
        if raw_el is None:
            evidence_by_osm_key[osm_key] = {
                "osmKey": osm_key,
                "osmElementType": etype,
                "boundaryLayerUsed": "none",
                "boundaryLookupStatus": "skipped_missing_geometry",
                "boundaryLookupError": None,
                "matchedProvinces": [],
                "distanceToNearestSharedBorderM": None,
                "nearestSharedBorderPair": None,
                "geometry": {
                    "source": "none",
                    "retrievalStatus": "missing",
                    "geometryClass": "invalid",
                    "isComplete": False,
                    "expectedMemberCount": 0,
                    "resolvedMemberCount": 0,
                    "missingMemberRefs": 0,
                    "nestedRelationRefs": 0,
                    "osmVersion": None,
                    "osmTimestamp": None,
                    "queryTimestamp": utc_now_iso(),
                    "changedAfterSnapshot": None,
                    "metric": "none",
                    "totalMeasure": 0.0,
                    "distributions": [],
                },
            }
            continue

        geom_4326, geom_class = build_shapely_geometry(raw_el)
        if geom_4326 is None or geom_class == "invalid":
            evidence_by_osm_key[osm_key] = {
                "osmKey": osm_key,
                "osmElementType": etype,
                "boundaryLayerUsed": "none",
                "boundaryLookupStatus": "skipped_invalid_geometry",
                "boundaryLookupError": "Could not assemble valid Shapely geometry from recovered elements",
                "matchedProvinces": [],
                "distanceToNearestSharedBorderM": None,
                "nearestSharedBorderPair": None,
                "geometry": {
                    "source": raw_el["source"],
                    "sourceMeta": raw_el.get("sourceMeta"),
                    "retrievalStatus": "invalid_geometry",
                    "geometryClass": "invalid",
                    "isComplete": False,
                    "expectedMemberCount": raw_el["expectedMemberCount"],
                    "resolvedMemberCount": raw_el["resolvedMemberCount"],
                    "missingMemberRefs": raw_el["missingMemberRefs"],
                    "nestedRelationRefs": raw_el["nestedRelationRefs"],
                    "osmVersion": raw_el["version"],
                    "osmTimestamp": raw_el["timestamp"],
                    "queryTimestamp": raw_el.get("sourceMeta", {}).get("queryTimestamp") or utc_now_iso(),
                    "changedAfterSnapshot": evaluate_changed_after_snapshot(raw_el["timestamp"], snapshot_cutoff_iso),
                    "metric": "none",
                    "totalMeasure": 0.0,
                    "distributions": [],
                },
            }
            continue

        geom_proj = transform(to_3347.transform, geom_4326)
        if not geom_proj.is_valid:
            geom_proj = make_valid(geom_proj)

        metric = "none"
        total_measure = 0.0
        dists: list[dict[str, Any]] = []
        layer_used = "none"

        if carto_tree is not None:
            metric, total_measure, dists = measure_geometry_across_provinces(
                geom_proj, geom_class, carto_geoms, carto_tree, carto_codes
            )
            if dists:
                layer_used = "cartographic_2021"

        if not dists and digital_tree is not None:
            metric, total_measure, dists = measure_geometry_across_provinces(
                geom_proj, geom_class, digital_geoms, digital_tree, digital_codes
            )
            if dists:
                layer_used = "digital_2021"

        evidence_by_osm_key[osm_key] = {
            "osmKey": osm_key,
            "osmElementType": etype,
            "boundaryLayerUsed": layer_used,
            "boundaryLookupStatus": "matched" if dists else "no_feature_returned",
            "boundaryLookupError": None,
            "matchedProvinces": sorted(d["regionCode"] for d in dists),
            "distanceToNearestSharedBorderM": None,
            "nearestSharedBorderPair": None,
            "geometry": {
                "source": raw_el["source"],
                "sourceMeta": raw_el.get("sourceMeta"),
                "retrievalStatus": "ok" if raw_el["isComplete"] else "incomplete",
                "geometryClass": geom_class,
                "isComplete": bool(raw_el["isComplete"]),
                "expectedMemberCount": raw_el["expectedMemberCount"],
                "resolvedMemberCount": raw_el["resolvedMemberCount"],
                "missingMemberRefs": raw_el["missingMemberRefs"],
                "nestedRelationRefs": raw_el["nestedRelationRefs"],
                "osmVersion": raw_el["version"],
                "osmTimestamp": raw_el["timestamp"],
                "queryTimestamp": raw_el.get("sourceMeta", {}).get("queryTimestamp") or utc_now_iso(),
                "changedAfterSnapshot": evaluate_changed_after_snapshot(raw_el["timestamp"], snapshot_cutoff_iso),
                "metric": metric,
                "totalMeasure": total_measure,
                "distributions": dists,
            },
        }

    output = {
        "schemaVersion": 1,
        "generatedAt": utc_now_iso(),
        "snapshotCutoffIso": snapshot_cutoff_iso,
        "boundaries": {
            "cartographic_2021": carto_meta,
            "digital_2021": digital_meta,
        },
        "pbfProvenance": pbf_provenance,
        "overpassFallbackLogs": overpass_logs,
        "totalRecords": len(evidence_by_osm_key),
        "evidenceByOsmKey": evidence_by_osm_key,
    }
    out_path = Path(args.out_json).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(f"OK: Wrote spatial evidence for {len(evidence_by_osm_key)} records to {out_path}", flush=True)


if __name__ == "__main__":
    main()
