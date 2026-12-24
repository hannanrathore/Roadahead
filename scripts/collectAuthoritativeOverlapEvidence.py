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
import hashlib
import json
import os
import random
import re
import struct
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
        "mapserver_url": "https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer",
        "base_url": "https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/0",
        "expected_name": "PR - lpr_000b21s_e",
        "official_boundary_type": "cartographic",
        "census_year": 2021,
    },
    "digital_2021": {
        "mapserver_url": "https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Digital_boundary_files/MapServer",
        "base_url": "https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Digital_boundary_files/MapServer/0",
        "expected_name": "PR - lpr_000a21s_e",
        "official_boundary_type": "digital",
        "census_year": 2021,
    },
}

RETRYABLE_HTTP_STATUS_CODES = {429, 500, 502, 503, 504}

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


def compute_retry_delay_seconds(
    attempt: int,
    *,
    base: float = 2.0,
    cap: float = 45.0,
    retry_after: str | None = None,
    jitter_fn: Any = random.uniform,
) -> float:
    """Compute bounded exponential backoff delay with jitter; honors numeric Retry-After."""
    if retry_after:
        try:
            ra = float(retry_after.strip())
            if ra > 0:
                return min(cap, max(0.5, ra))
        except ValueError:
            pass
    exp_delay = min(cap, base * (2 ** max(0, attempt - 1)))
    jitter_mult = float(jitter_fn(0.5, 1.0))
    return round(min(cap, max(0.1, exp_delay * jitter_mult)), 3)


def _extract_arcgis_error_envelope(raw: bytes) -> tuple[int | None, str] | None:
    stripped = raw.lstrip()
    if not stripped.startswith(b"{"):
        return None
    if len(stripped) > 4096 or b'"error"' not in stripped:
        return None
    try:
        parsed = json.loads(stripped.decode("utf-8"))
    except Exception:
        return None
    if isinstance(parsed, dict) and isinstance(parsed.get("error"), dict):
        err = parsed["error"]
        raw_code = err.get("code")
        code = int(raw_code) if isinstance(raw_code, int) and not isinstance(raw_code, bool) else None
        msg = str(err.get("message") or err)
        return code, msg
    return None


def http_get_bytes(
    url: str,
    timeout: int = 180,
    retries: int = 4,
    accept: str = "*/*",
    sleep_fn: Any = time.sleep,
    jitter_fn: Any = random.uniform,
) -> tuple[bytes, dict[str, str]]:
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
                wire_raw = resp.read()
                encoding = (resp.headers.get("Content-Encoding") or "").lower()
                raw = gzip.decompress(wire_raw) if "gzip" in encoding else wire_raw
                headers = {k.lower(): v for k, v in resp.headers.items()}
                headers["final_url"] = resp.geturl()
                headers["wire_bytes"] = str(len(wire_raw))

                # ArcGIS MapServer frequently returns HTTP 200 with {"error":{"code":500,...}}
                arcgis_err = _extract_arcgis_error_envelope(raw)
                if arcgis_err is not None:
                    err_code, err_msg = arcgis_err
                    exc = RuntimeError(f"ArcGIS error {err_code}: {err_msg}")
                    if err_code in RETRYABLE_HTTP_STATUS_CODES and attempt < retries:
                        last_err = exc
                        sleep_s = compute_retry_delay_seconds(attempt, jitter_fn=jitter_fn)
                        print(f"  retry {attempt}/{retries} for {url} after ArcGIS {err_code}: {err_msg} (wait {sleep_s}s)", file=sys.stderr)
                        sleep_fn(sleep_s)
                        continue
                    raise exc

                return raw, headers
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code not in RETRYABLE_HTTP_STATUS_CODES:
                raise
            if attempt < retries:
                retry_after = exc.headers.get("Retry-After") if exc.headers else None
                sleep_s = compute_retry_delay_seconds(attempt, retry_after=retry_after, jitter_fn=jitter_fn)
                print(f"  retry {attempt}/{retries} for {url} after HTTP {exc.code} (wait {sleep_s}s)", file=sys.stderr)
                sleep_fn(sleep_s)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = exc
            if attempt < retries:
                sleep_s = compute_retry_delay_seconds(attempt, jitter_fn=jitter_fn)
                print(f"  retry {attempt}/{retries} for {url} after error: {exc} (wait {sleep_s}s)", file=sys.stderr)
                sleep_fn(sleep_s)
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


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _is_sha256_hex(val: Any) -> bool:
    return isinstance(val, str) and bool(re.match(r"^[0-9a-f]{64}$", val))


def _pb_read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    val = 0
    shift = 0
    buf_len = len(buf)
    while True:
        if pos >= buf_len:
            raise RuntimeError("Truncated protobuf varint")
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7
        if shift > 70:
            raise RuntimeError("Corrupt protobuf varint (exceeded 70 bits)")


def _pb_zigzag_decode(n: int) -> int:
    return (n >> 1) ^ -(n & 1)


def _pb_iter_fields(buf: bytes):
    pos = 0
    end = len(buf)
    while pos < end:
        tag, pos = _pb_read_varint(buf, pos)
        field = tag >> 3
        wt = tag & 7
        if wt == 0:
            v, pos = _pb_read_varint(buf, pos)
            yield field, wt, v
        elif wt == 1:
            if pos + 8 > end:
                raise RuntimeError("Truncated protobuf 64-bit field")
            yield field, wt, buf[pos : pos + 8]
            pos += 8
        elif wt == 2:
            ln, pos = _pb_read_varint(buf, pos)
            if pos + ln > end:
                raise RuntimeError("Truncated protobuf length-delimited field")
            yield field, wt, buf[pos : pos + ln]
            pos += ln
        elif wt == 5:
            if pos + 4 > end:
                raise RuntimeError("Truncated protobuf 32-bit field")
            yield field, wt, buf[pos : pos + 4]
            pos += 4
        else:
            raise RuntimeError(f"Unsupported protobuf wire type: {wt}")


def _pb_read_packed_varints(buf: bytes, signed: bool = False) -> list[int]:
    out: list[int] = []
    pos = 0
    end = len(buf)
    while pos < end:
        v, pos = _pb_read_varint(buf, pos)
        out.append(_pb_zigzag_decode(v) if signed else v)
    return out


def decode_esri_pbf_feature_collection(data: bytes) -> dict[str, Any]:
    """Decode an official Esri FeatureCollectionPBuffer (ArcGIS REST f=pbf) into rings + properties.

    Spec: https://github.com/Esri/arcgis-pbf/blob/master/proto/FeatureCollection/FeatureCollection.proto
    Verified vertex-for-vertex against StatCan 2021 MapServer JSON (<= 1e-8 m float64 rounding).
    """
    if not data:
        raise RuntimeError("Empty Esri PBF payload")
    arcgis_err = _extract_arcgis_error_envelope(data)
    if arcgis_err is not None:
        raise RuntimeError(f"ArcGIS PBF endpoint returned error {arcgis_err[0]}: {arcgis_err[1]}")

    fields: list[dict[str, Any]] = []
    raw_features: list[dict[str, Any]] = []
    sr: dict[str, Any] = {}
    transform_info: dict[str, Any] | None = None
    exceeded = False
    has_z = False
    has_m = False
    oid_field: str | None = None
    geom_type: int | None = None
    saw_feature_result = False

    for f, wt, v in _pb_iter_fields(data):
        if f != 2 or wt != 2:
            continue
        for f2, wt2, v2 in _pb_iter_fields(v):
            if f2 != 1 or wt2 != 2:
                continue
            saw_feature_result = True
            for f3, wt3, v3 in _pb_iter_fields(v2):
                if f3 == 1 and wt3 == 2:
                    oid_field = v3.decode("utf-8")
                elif f3 == 7 and wt3 == 0:
                    geom_type = int(v3)
                elif f3 == 8 and wt3 == 2:
                    for sf, sw, sv in _pb_iter_fields(v3):
                        if sf == 1 and sw == 0:
                            sr["wkid"] = int(sv)
                        elif sf == 2 and sw == 0:
                            sr["latestWkid"] = int(sv)
                        elif sf == 5 and sw == 2:
                            sr["wkt"] = sv.decode("utf-8")
                elif f3 == 9 and wt3 == 0:
                    exceeded = bool(v3)
                elif f3 == 10 and wt3 == 0:
                    has_z = bool(v3)
                elif f3 == 11 and wt3 == 0:
                    has_m = bool(v3)
                elif f3 == 12 and wt3 == 2:
                    transform_info = {
                        "origin": 0,
                        "scale": {"x": 1.0, "y": 1.0},
                        "translate": {"x": 0.0, "y": 0.0},
                    }
                    for sf, sw, sv in _pb_iter_fields(v3):
                        if sf == 1 and sw == 0:
                            transform_info["origin"] = int(sv)
                        elif sf == 2 and sw == 2:
                            for tf, tw, tv in _pb_iter_fields(sv):
                                if tf == 1 and tw == 1:
                                    transform_info["scale"]["x"] = struct.unpack("<d", tv)[0]
                                elif tf == 2 and tw == 1:
                                    transform_info["scale"]["y"] = struct.unpack("<d", tv)[0]
                        elif sf == 3 and sw == 2:
                            for tf, tw, tv in _pb_iter_fields(sv):
                                if tf == 1 and tw == 1:
                                    transform_info["translate"]["x"] = struct.unpack("<d", tv)[0]
                                elif tf == 2 and tw == 1:
                                    transform_info["translate"]["y"] = struct.unpack("<d", tv)[0]
                elif f3 == 13 and wt3 == 2:
                    fld: dict[str, Any] = {}
                    for sf, sw, sv in _pb_iter_fields(v3):
                        if sf == 1 and sw == 2:
                            fld["name"] = sv.decode("utf-8")
                        elif sf == 2 and sw == 0:
                            fld["fieldType"] = int(sv)
                    fields.append(fld)
                elif f3 == 15 and wt3 == 2:
                    attrs: list[tuple[int | None, Any]] = []
                    feat_gtype = geom_type
                    lengths: list[int] = []
                    coords: list[int] = []
                    for sf, sw, sv in _pb_iter_fields(v3):
                        if sf == 1 and sw == 2:
                            val: Any = None
                            val_idx: int | None = None
                            for af, aw, av in _pb_iter_fields(sv):
                                if af == 1 and aw == 2:
                                    val = av.decode("utf-8")
                                elif af == 2 and aw == 5:
                                    val = struct.unpack("<f", av)[0]
                                elif af == 3 and aw == 1:
                                    val = struct.unpack("<d", av)[0]
                                elif af == 4 and aw == 0:
                                    val = _pb_zigzag_decode(int(av))
                                elif af == 5 and aw == 0:
                                    val = int(av)
                                elif af == 6 and aw == 0:
                                    val = int(av) if int(av) < (1 << 63) else int(av) - (1 << 64)
                                elif af == 7 and aw == 0:
                                    val = int(av)
                                elif af == 8 and aw == 0:
                                    val = _pb_zigzag_decode(int(av))
                                elif af == 9 and aw == 0:
                                    val = bool(av)
                                elif af == 10 and aw == 0:
                                    val = None
                                elif af == 11 and aw == 0:
                                    val_idx = int(av)
                            attrs.append((val_idx, val))
                        elif sf == 2 and sw == 2:
                            for gf, gw, gv in _pb_iter_fields(sv):
                                if gf == 1 and gw == 0:
                                    feat_gtype = int(gv)
                                elif gf == 2 and gw == 2:
                                    lengths.extend(_pb_read_packed_varints(gv, signed=False))
                                elif gf == 3 and gw == 2:
                                    coords.extend(_pb_read_packed_varints(gv, signed=True))
                        elif sf in (3, 7) and sw == 2:
                            raise RuntimeError(f"Unsupported Esri PBF geometry encoding (field {sf})")
                    raw_features.append(
                        {
                            "attrs": attrs,
                            "gtype": feat_gtype,
                            "lengths": lengths,
                            "coords": coords,
                        }
                    )

    if not saw_feature_result:
        raise RuntimeError("Invalid Esri PBF payload: missing FeatureResult message")
    if geom_type is not None and geom_type != 3:
        raise RuntimeError(f"Unexpected Esri PBF geometryType={geom_type} (expected 3 / Polygon)")

    sx = transform_info["scale"]["x"] if transform_info else 1.0
    sy = transform_info["scale"]["y"] if transform_info else 1.0
    tx = transform_info["translate"]["x"] if transform_info else 0.0
    ty = transform_info["translate"]["y"] if transform_info else 0.0
    origin = transform_info["origin"] if transform_info else 1  # lowerLeft if unquantized
    stride = 2 + (1 if has_z else 0) + (1 if has_m else 0)

    decoded_features: list[dict[str, Any]] = []
    for rf in raw_features:
        props: dict[str, Any] = {}
        for pos_idx, (explicit_idx, val) in enumerate(rf["attrs"]):
            fidx = explicit_idx if explicit_idx is not None else pos_idx
            if fidx < len(fields):
                props[fields[fidx]["name"]] = val

        lengths = rf["lengths"]
        coords = rf["coords"]
        expected_coords = sum(lengths) * stride
        if expected_coords != len(coords):
            raise RuntimeError(
                f"Corrupt Esri PBF geometry: expected {expected_coords} coord entries, got {len(coords)}"
            )

        rings: list[list[list[float]]] = []
        cpos = 0
        for ring_len in lengths:
            ring: list[list[float]] = []
            x_acc = 0
            y_acc = 0
            for _ in range(ring_len):
                x_acc += coords[cpos]
                y_acc += coords[cpos + 1]
                cpos += stride
                px = tx + x_acc * sx
                py = (ty - y_acc * sy) if origin == 0 else (ty + y_acc * sy)
                ring.append([px, py])
            if ring:
                rings.append(ring)

        decoded_features.append({"type": "Feature", "properties": props, "rings": rings})

    wkid = sr.get("latestWkid") or sr.get("wkid")
    crs = f"EPSG:{wkid}" if wkid else None
    return {
        "oidField": oid_field,
        "spatialReference": sr,
        "crs": crs,
        "exceededTransferLimit": exceeded,
        "features": decoded_features,
    }


def _signed_ring_area(ring: list[list[float]]) -> float:
    total = 0.0
    n = len(ring)
    for i in range(n - 1):
        total += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return total * 0.5


def build_shapely_from_esri_rings(rings: list[list[list[float]]]) -> tuple[Any, int]:
    """Convert Esri polygon rings (CW=exterior shell, CCW=hole) into a valid Shapely geometry.

    Preserves every island and attaches each CCW hole to its smallest-area containing CW shell,
    accurately supporting islands inside lakes inside provinces.
    """
    shells: list[tuple[list[list[float]], float]] = []
    holes: list[tuple[list[list[float]], float]] = []
    vertex_count = 0

    for raw_ring in rings:
        if len(raw_ring) < 3:
            continue
        ring = list(raw_ring)
        if ring[0] != ring[-1]:
            ring.append(ring[0])
        if len(ring) < 4:
            continue
        vertex_count += len(ring)
        sa = _signed_ring_area(ring)
        if sa < 0:
            shells.append((ring, abs(sa)))
        elif sa > 0:
            holes.append((ring, sa))

    if not shells and holes:
        polys = [Polygon(h) for h, _ in holes]
        geom = MultiPolygon(polys) if len(polys) > 1 else polys[0]
        return geom, vertex_count
    if not shells:
        raise RuntimeError("Esri polygon contained zero non-degenerate rings")

    if not holes:
        polys = [Polygon(s) for s, _ in shells]
        geom = MultiPolygon(polys) if len(polys) > 1 else polys[0]
        return geom, vertex_count

    shell_polys = [Polygon(s) for s, _ in shells]
    shell_tree = STRtree(shell_polys)
    holes_by_shell: dict[int, list[list[list[float]]]] = {}

    for hole_ring, hole_area in holes:
        hole_poly = Polygon(hole_ring)
        test_pt = hole_poly.representative_point()
        candidates = shell_tree.query(test_pt)
        best_idx: int | None = None
        best_area = float("inf")
        for idx_raw in candidates:
            sidx = int(idx_raw)
            s_area = shells[sidx][1]
            if s_area <= hole_area or s_area >= best_area:
                continue
            if shell_polys[sidx].contains(test_pt):
                best_area = s_area
                best_idx = sidx
        if best_idx is not None:
            holes_by_shell.setdefault(best_idx, []).append(hole_ring)

    polys = [
        Polygon(shells[i][0], holes_by_shell.get(i))
        for i in range(len(shells))
    ]
    geom = MultiPolygon(polys) if len(polys) > 1 else polys[0]
    return geom, vertex_count


def fetch_statcan_mapserver_provenance(mapserver_url: str, http_get_fn: Any = http_get_bytes) -> dict[str, Any]:
    out: dict[str, Any] = {
        "publicationDate": None,
        "documentVersion": None,
        "arcgisCurrentVersion": None,
        "copyrightText": None,
    }
    try:
        raw, _ = http_get_fn(f"{mapserver_url}?f=json", timeout=45, retries=3, accept="application/json")
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict) or data.get("error"):
            return out
        desc = str(data.get("serviceDescription") or "")
        m = re.search(r"Date:\s*(\d{4}-\d{2}-\d{2})\s*\(Publication\)", desc, re.IGNORECASE)
        if m:
            out["publicationDate"] = m.group(1)
        doc = data.get("documentInfo")
        if isinstance(doc, dict) and doc.get("Version"):
            out["documentVersion"] = str(doc["Version"])
        if data.get("currentVersion") is not None:
            out["arcgisCurrentVersion"] = str(data["currentVersion"])
        if data.get("copyrightText"):
            out["copyrightText"] = str(data["copyrightText"])
    except Exception:
        pass
    return out


def fetch_statcan_national_pbf(
    *,
    base_url: str,
    max_allowable_offset: float,
    oid_field: str | None,
    cache_file: Path,
    http_get_fn: Any = http_get_bytes,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Attempt a single official national EPSG:3347 Esri PBF request covering all 13 PRUIDs."""
    params = {
        "where": "1=1",
        "outFields": "OBJECTID,PRUID,PRNAME,PRENAME,PREABBR",
        "outSR": "3347",
        "returnGeometry": "true",
        "f": "pbf",
    }
    if max_allowable_offset > 0:
        params["maxAllowableOffset"] = str(max_allowable_offset)
    q_url = f"{base_url}/query?{urllib.parse.urlencode(params)}"
    meta_sidecar = cache_file.with_suffix(".meta.json")

    if cache_file.exists() and cache_file.stat().st_size > 100 and meta_sidecar.exists():
        raw = cache_file.read_bytes()
        side = json.loads(meta_sidecar.read_text(encoding="utf-8"))
        sha = _sha256_hex(raw)
        if side.get("sha256") != sha:
            raise RuntimeError(f"Cached national PBF checksum mismatch for {cache_file.name}")
        fetched_at = side.get("fetchedAt") or utc_now_iso()
        wire_bytes = int(side.get("wireBytes") or len(raw))
        used_url = str(side.get("url") or q_url)
    else:
        raw, headers = http_get_fn(q_url, timeout=180, retries=3, accept="application/x-protobuf,application/octet-stream")
        sha = _sha256_hex(raw)
        fetched_at = utc_now_iso()
        wire_bytes = int(headers.get("wire_bytes") or len(raw))
        used_url = q_url

    decoded = decode_esri_pbf_feature_collection(raw)
    if decoded.get("crs") != EXPECTED_STATCAN_CRS:
        raise RuntimeError(
            f"National PBF returned unexpected CRS={decoded.get('crs')!r} (expected {EXPECTED_STATCAN_CRS!r})"
        )
    if decoded.get("exceededTransferLimit"):
        raise RuntimeError("National PBF set exceededTransferLimit=true (incomplete national response)")

    by_pruid: dict[str, list[dict[str, Any]]] = {}
    seen_by_oid: dict[str, str] = {}
    for feat in decoded.get("features") or []:
        pruid = extract_feature_pruid(feat)
        if pruid not in PRUID_TO_CODE:
            raise RuntimeError(f"National PBF contained unexpected PRUID={pruid!r}")
        oid = extract_feature_object_id(feat, decoded.get("oidField") or oid_field)
        if oid is not None:
            sig = json.dumps(feat.get("rings"), sort_keys=True)
            if oid in seen_by_oid:
                if seen_by_oid[oid] != sig:
                    raise RuntimeError(f"National PBF had conflicting duplicate OBJECTID={oid}")
                continue
            seen_by_oid[oid] = sig
        by_pruid.setdefault(pruid, []).append(feat)

    missing_pruids = sorted(set(PRUID_TO_CODE.keys()) - set(by_pruid.keys()))
    if missing_pruids:
        missing_codes = [PRUID_TO_CODE[p] for p in missing_pruids]
        raise RuntimeError(f"National PBF missing PRUIDs: {missing_codes}")

    # Persist verified complete national PBF cache + checksum sidecar
    if not cache_file.exists() or not meta_sidecar.exists():
        cache_file.write_bytes(raw)
        meta_sidecar.write_text(
            json.dumps(
                {
                    "url": used_url,
                    "sha256": sha,
                    "decodedBytes": len(raw),
                    "wireBytes": wire_bytes,
                    "crs": EXPECTED_STATCAN_CRS,
                    "fetchedAt": fetched_at,
                }
            ),
            encoding="utf-8",
        )

    provenance = {
        "url": used_url,
        "format": "arcgis_pbf_national",
        "mode": "national_single_request",
        "fetchedAt": fetched_at,
        "sha256": sha,
        "decodedBytes": len(raw),
        "wireBytes": wire_bytes,
        "crs": EXPECTED_STATCAN_CRS,
        "regionCodes": sorted(PRUID_TO_CODE.values()),
    }
    return by_pruid, provenance


def fetch_statcan_region_pbf(
    *,
    base_url: str,
    pruid: str,
    code: str,
    max_allowable_offset: float,
    max_record_count: int | None,
    supports_pagination: bool,
    supports_order_by: bool,
    oid_field: str | None,
    cache_file: Path,
    http_get_fn: Any = http_get_bytes,
    max_pages: int = MAX_ARCGIS_PAGINATION_PAGES,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Fetch a complete single-region native EPSG:3347 Esri PBF with pagination & SHA-256."""
    meta_sidecar = cache_file.with_suffix(".meta.json")
    if cache_file.exists() and cache_file.stat().st_size > 100 and meta_sidecar.exists():
        raw = cache_file.read_bytes()
        side = json.loads(meta_sidecar.read_text(encoding="utf-8"))
        sha = _sha256_hex(raw)
        if side.get("sha256") != sha:
            raise RuntimeError(f"{code} (PRUID={pruid}): cached PBF checksum mismatch")
        decoded = decode_esri_pbf_feature_collection(raw)
        if decoded.get("crs") != EXPECTED_STATCAN_CRS:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): cached PBF CRS={decoded.get('crs')!r} (expected {EXPECTED_STATCAN_CRS!r})"
            )
        if decoded.get("exceededTransferLimit"):
            raise RuntimeError(f"{code} (PRUID={pruid}): cached PBF has exceededTransferLimit=true")
        feats = decoded.get("features") or []
        for ft in feats:
            fp = extract_feature_pruid(ft)
            if fp != pruid:
                raise RuntimeError(f"{code} (PRUID={pruid}): cached PBF feature PRUID mismatch (got {fp!r})")
        return feats, side

    all_features: list[dict[str, Any]] = []
    seen_by_oid: dict[str, str] = {}
    result_offset = 0
    pages_fetched = 0
    total_decoded_bytes = 0
    total_wire_bytes = 0
    raw_feature_count = 0
    deduplicated_count = 0
    exceeded_observed = False
    order_by_sent = False
    hasher = hashlib.sha256()
    first_url = ""
    raw_single_page: bytes | None = None

    while True:
        pages_fetched += 1
        if pages_fetched > max_pages:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): PBF pagination exceeded max_pages={max_pages} at offset {result_offset}"
            )
        params = {
            "where": f"PRUID='{pruid}'",
            "outFields": "OBJECTID,PRUID,PRNAME,PRENAME,PREABBR",
            "outSR": "3347",
            "returnGeometry": "true",
            "f": "pbf",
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
        if not first_url:
            first_url = q_url
        page_raw, headers = http_get_fn(q_url, timeout=240, retries=4, accept="application/x-protobuf,application/octet-stream")
        hasher.update(page_raw)
        total_decoded_bytes += len(page_raw)
        total_wire_bytes += int(headers.get("wire_bytes") or len(page_raw))
        if pages_fetched == 1:
            raw_single_page = page_raw

        decoded = decode_esri_pbf_feature_collection(page_raw)
        if decoded.get("crs") != EXPECTED_STATCAN_CRS:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): PBF returned unexpected CRS={decoded.get('crs')!r} (expected {EXPECTED_STATCAN_CRS!r})"
            )

        page_features = decoded.get("features") or []
        exceeded = bool(decoded.get("exceededTransferLimit"))
        raw_feature_count += len(page_features)

        if exceeded and not supports_pagination:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): PBF response set exceededTransferLimit=true without supportsPagination"
            )
        if exceeded and not page_features:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): PBF response set exceededTransferLimit=true with empty page at offset {result_offset}"
            )

        is_paginated = exceeded or pages_fetched > 1
        page_new: list[dict[str, Any]] = []
        for feat in page_features:
            fp = extract_feature_pruid(feat)
            if fp != pruid:
                raise RuntimeError(f"{code} (PRUID={pruid}): PBF feature PRUID mismatch (got {fp!r})")
            foid = extract_feature_object_id(feat, decoded.get("oidField") or oid_field)
            if foid is None:
                if is_paginated:
                    raise RuntimeError(f"{code} (PRUID={pruid}): PBF feature missing OBJECTID during pagination")
                page_new.append(feat)
                continue
            sig = json.dumps(feat.get("rings"), sort_keys=True)
            if foid in seen_by_oid:
                if seen_by_oid[foid] != sig:
                    raise RuntimeError(f"{code} (PRUID={pruid}): PBF conflicting duplicate OBJECTID={foid}")
                deduplicated_count += 1
                continue
            seen_by_oid[foid] = sig
            page_new.append(feat)

        all_features.extend(page_new)
        if not exceeded:
            break
        exceeded_observed = True
        if not page_new:
            raise RuntimeError(
                f"{code} (PRUID={pruid}): PBF pagination returned zero new unique OBJECTIDs at offset {result_offset}"
            )
        result_offset += len(page_features)

    sha = hasher.hexdigest()
    fetched_at = utc_now_iso()
    prov = {
        "url": first_url,
        "format": "arcgis_pbf_per_region",
        "mode": "per_region_pbf",
        "fetchedAt": fetched_at,
        "sha256": sha,
        "decodedBytes": total_decoded_bytes,
        "wireBytes": total_wire_bytes,
        "crs": EXPECTED_STATCAN_CRS,
        "regionCodes": [code],
        "paginationPages": pages_fetched,
        "rawFeatureCount": raw_feature_count,
        "deduplicatedFeatureCount": deduplicated_count,
        "orderBySent": order_by_sent,
        "exceededTransferLimitObserved": exceeded_observed,
    }
    if pages_fetched == 1 and raw_single_page is not None:
        cache_file.write_bytes(raw_single_page)
        meta_sidecar.write_text(json.dumps(prov), encoding="utf-8")
    return all_features, prov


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

    combined_sha = meta.get("combinedSha256")
    if combined_sha is not None and not _is_sha256_hex(combined_sha):
        issues.append(f"invalid combinedSha256={combined_sha!r}")

    sources_used = meta.get("sourcesUsed")
    if sources_used is not None:
        if not isinstance(sources_used, list) or not sources_used:
            issues.append("sourcesUsed must be a non-empty list when present")
        else:
            covered: set[str] = set()
            for idx, src in enumerate(sources_used):
                if not isinstance(src, dict):
                    issues.append(f"sourcesUsed[{idx}] is not an object")
                    continue
                url_val = src.get("url")
                if not isinstance(url_val, str) or not url_val.startswith("https://"):
                    issues.append(f"sourcesUsed[{idx}] invalid or non-HTTPS url={url_val!r}")
                if not _is_sha256_hex(src.get("sha256")):
                    issues.append(f"sourcesUsed[{idx}] invalid sha256={src.get('sha256')!r}")
                src_fmt = src.get("format")
                src_crs = src.get("crs")
                if src_crs is not None:
                    allowed_crs = {"EPSG:4326"} if src_fmt == "arcgis_geojson_per_region" else {EXPECTED_STATCAN_CRS}
                    if src_crs not in allowed_crs:
                        issues.append(f"sourcesUsed[{idx}] unexpected crs={src_crs!r} for format={src_fmt!r}")
                rcodes = src.get("regionCodes")
                if not isinstance(rcodes, list) or not rcodes:
                    issues.append(f"sourcesUsed[{idx}] missing regionCodes")
                else:
                    covered.update(str(c) for c in rcodes)
            uncovered = sorted(expected_codes - covered)
            if uncovered:
                issues.append(f"sourcesUsed missing coverage for regions={uncovered}")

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

    carto_url = carto_meta.get("url")
    digital_url = digital_meta.get("url")
    if isinstance(carto_url, str) and carto_url and carto_url == digital_url:
        raise RuntimeError(
            f"StatCan layers cartographic_2021 and digital_2021 must be distinct (identical url={carto_url!r})"
        )
    carto_sha = carto_meta.get("combinedSha256")
    digital_sha = digital_meta.get("combinedSha256")
    if isinstance(carto_sha, str) and carto_sha and carto_sha == digital_sha:
        raise RuntimeError(
            f"StatCan layers cartographic_2021 and digital_2021 must be distinct (identical combinedSha256={carto_sha!r})"
        )


def load_statcan_layer(
    layer_key: str,
    cache_dir: Path,
    max_allowable_offset: float,
    to_3347: Transformer,
    http_get_fn: Any = http_get_bytes,
    prefer_national_pbf: bool = True,
) -> tuple[dict[str, Any], dict[str, Any]]:
    cfg = STATCAN_LAYERS[layer_key]
    base_url = cfg["base_url"]
    mapserver_url = cfg.get("mapserver_url") or base_url.rsplit("/", 1)[0]
    expected_codes = sorted(PRUID_TO_CODE.values())
    meta_out: dict[str, Any] = {
        "layerKey": layer_key,
        "url": base_url,
        "mapserverUrl": mapserver_url,
        "officialBoundaryType": cfg.get("official_boundary_type"),
        "censusYear": cfg.get("census_year"),
        "license": OGL_CANADA_LICENCE,
        "fetchedAt": utc_now_iso(),
        "publicationDate": None,
        "documentVersion": None,
        "arcgisCurrentVersion": None,
        "maxAllowableOffsetDeg": max_allowable_offset,
        "status": "error",
        "sourceFormat": None,
        "sourcesUsed": [],
        "fallbackEvents": [],
        "combinedSha256": None,
        "layerName": None,
        "nativeCrs": None,
        "requestedOutputCrs": EXPECTED_STATCAN_CRS,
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
        raw_meta, _ = http_get_fn(f"{base_url}?f=json", timeout=60, retries=4, accept="application/json")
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
        expected_name = cfg.get("expected_name")
        if expected_name and meta_out["layerName"] and meta_out["layerName"] != expected_name:
            raise RuntimeError(
                f"Unexpected StatCan layer name: expected {expected_name!r}, got {meta_out['layerName']!r}"
            )
    except Exception as exc:
        meta_out["errors"].append(f"Metadata check failed: {exc}")
        return meta_out, geoms_3347

    ms_prov = fetch_statcan_mapserver_provenance(mapserver_url, http_get_fn=http_get_fn)
    meta_out["publicationDate"] = ms_prov["publicationDate"]
    meta_out["documentVersion"] = ms_prov["documentVersion"]
    meta_out["arcgisCurrentVersion"] = ms_prov["arcgisCurrentVersion"]
    if ms_prov["copyrightText"] and not meta_out["copyrightText"]:
        meta_out["copyrightText"] = ms_prov["copyrightText"]

    layer_cache = cache_dir / layer_key
    layer_cache.mkdir(parents=True, exist_ok=True)
    meta_out["regionsMissing"] = []

    def _finalize_geometry(
        *,
        code: str,
        pruid: str,
        geom_proj: Any,
        feature_count: int,
        vertex_count: int,
        source_url: str,
        source_format: str,
        source_crs: str,
        sha256_hex: str,
        decoded_bytes: int,
        wire_bytes: int,
        fetched_at: str,
        pagination_pages: int = 1,
        exceeded_obs: bool = False,
        deduped: int = 0,
        order_by_sent: bool = False,
    ) -> None:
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
            "featureCount": feature_count,
            "geometryType": geom_proj.geom_type,
            "vertexCount": vertex_count,
            "validBeforeRepair": valid_before,
            "validAfterRepair": bool(geom_proj.is_valid),
            "areaKm2": round(float(geom_proj.area) / 1_000_000.0, 2),
            "geojsonBytes": decoded_bytes,
            "decodedBytes": decoded_bytes,
            "wireBytes": wire_bytes,
            "sha256": sha256_hex,
            "sourceUrl": source_url,
            "sourceFormat": source_format,
            "sourceCrs": source_crs,
            "fetchedAt": fetched_at,
            "paginationPages": pagination_pages,
            "exceededTransferLimitObserved": exceeded_obs,
            "deduplicatedFeatureCount": deduped,
            "orderBySent": order_by_sent,
        }

    # Attempt 1: Single official national EPSG:3347 PBF download (preferred when supported)
    national_loaded = False
    if prefer_national_pbf:
        nat_cache = layer_cache / "national_all_13_3347.pbf"
        try:
            print(f"[{layer_key}] Attempting national EPSG:3347 PBF download...", flush=True)
            by_pruid, nat_prov = fetch_statcan_national_pbf(
                base_url=base_url,
                max_allowable_offset=max_allowable_offset,
                oid_field=oid_field,
                cache_file=nat_cache,
                http_get_fn=http_get_fn,
            )
            for pruid, code in sorted(PRUID_TO_CODE.items()):
                feats = by_pruid[pruid]
                parts = []
                vertex_count = 0
                for feat in feats:
                    g, vc = build_shapely_from_esri_rings(feat.get("rings") or [])
                    parts.append(g)
                    vertex_count += vc
                geom_proj = unary_union(parts) if len(parts) > 1 else parts[0]
                _finalize_geometry(
                    code=code,
                    pruid=pruid,
                    geom_proj=geom_proj,
                    feature_count=len(feats),
                    vertex_count=vertex_count,
                    source_url=nat_prov["url"],
                    source_format="arcgis_pbf_national",
                    source_crs=EXPECTED_STATCAN_CRS,
                    sha256_hex=nat_prov["sha256"],
                    decoded_bytes=nat_prov["decodedBytes"],
                    wire_bytes=nat_prov["wireBytes"],
                    fetched_at=nat_prov["fetchedAt"],
                )
            meta_out["sourcesUsed"].append(nat_prov)
            meta_out["sourceFormat"] = "arcgis_pbf_national"
            national_loaded = True
        except Exception as exc:
            msg = str(exc)
            # Never fall back to mask a CRS or PRUID integrity error.
            if "unexpected CRS" in msg or "unexpected PRUID" in msg or "checksum mismatch" in msg:
                meta_out["errors"].append(f"National PBF integrity check failed: {msg}")
                meta_out["regionsMissing"] = list(expected_codes)
                return meta_out, geoms_3347
            meta_out["fallbackEvents"].append(
                {
                    "stage": "national_pbf_to_per_region_pbf",
                    "timestamp": utc_now_iso(),
                    "reason": msg,
                }
            )
            print(f"[{layer_key}] National PBF unavailable ({msg}); falling back to per-region native EPSG:3347 PBF...", flush=True)

    # Attempt 2 (per-region native EPSG:3347 PBF) -> Attempt 3 (per-region GeoJSON fallback)
    if not national_loaded:
        used_formats: set[str] = set()
        for pruid, code in sorted(PRUID_TO_CODE.items()):
            pbf_cache = layer_cache / f"{code}_{pruid}_3347.pbf"
            geojson_cache = layer_cache / f"{code}_{pruid}.geojson"
            pbf_succeeded = False
            if prefer_national_pbf:
                try:
                    if not pbf_cache.exists() or pbf_cache.stat().st_size <= 100:
                        print(f"[{layer_key}] Downloading {code} (PRUID={pruid}) as native EPSG:3347 PBF...", flush=True)
                    feats, pbf_prov = fetch_statcan_region_pbf(
                        base_url=base_url,
                        pruid=pruid,
                        code=code,
                        max_allowable_offset=max_allowable_offset,
                        max_record_count=meta_out["maxRecordCount"],
                        supports_pagination=meta_out["supportsPagination"],
                        supports_order_by=meta_out["supportsOrderBy"],
                        oid_field=oid_field,
                        cache_file=pbf_cache,
                        http_get_fn=http_get_fn,
                    )
                    if not feats:
                        raise RuntimeError(f"{code} (PRUID={pruid}): zero PBF features returned")
                    parts = []
                    vertex_count = 0
                    for feat in feats:
                        g, vc = build_shapely_from_esri_rings(feat.get("rings") or [])
                        parts.append(g)
                        vertex_count += vc
                    geom_proj = unary_union(parts) if len(parts) > 1 else parts[0]
                    _finalize_geometry(
                        code=code,
                        pruid=pruid,
                        geom_proj=geom_proj,
                        feature_count=len(feats),
                        vertex_count=vertex_count,
                        source_url=pbf_prov["url"],
                        source_format="arcgis_pbf_per_region",
                        source_crs=EXPECTED_STATCAN_CRS,
                        sha256_hex=pbf_prov["sha256"],
                        decoded_bytes=pbf_prov["decodedBytes"],
                        wire_bytes=pbf_prov["wireBytes"],
                        fetched_at=pbf_prov["fetchedAt"],
                        pagination_pages=pbf_prov["paginationPages"],
                        exceeded_obs=pbf_prov["exceededTransferLimitObserved"],
                        deduped=pbf_prov["deduplicatedFeatureCount"],
                        order_by_sent=pbf_prov["orderBySent"],
                    )
                    meta_out["sourcesUsed"].append(pbf_prov)
                    used_formats.add("arcgis_pbf_per_region")
                    pbf_succeeded = True
                except Exception as exc:
                    msg = str(exc)
                    if "unexpected CRS" in msg or "PRUID mismatch" in msg or "checksum mismatch" in msg:
                        meta_out["regionsMissing"].append(code)
                        meta_out["errors"].append(f"{code} (PRUID={pruid}) PBF integrity failed: {msg}")
                        continue
                    meta_out["fallbackEvents"].append(
                        {
                            "regionCode": code,
                            "stage": "per_region_pbf_to_geojson",
                            "timestamp": utc_now_iso(),
                            "reason": msg,
                        }
                    )
                    print(f"[{layer_key}] {code} PBF failed ({msg}); trying official GeoJSON fallback...", flush=True)

            if pbf_succeeded:
                continue

            try:
                if not geojson_cache.exists() or geojson_cache.stat().st_size <= 100:
                    print(f"[{layer_key}] Downloading {code} (PRUID={pruid}) via GeoJSON...", flush=True)
                fc, total_bytes, pages_fetched, exceeded_observed = fetch_statcan_region_geojson(
                    base_url=base_url,
                    pruid=pruid,
                    code=code,
                    max_allowable_offset=max_allowable_offset,
                    max_record_count=meta_out["maxRecordCount"],
                    supports_pagination=meta_out["supportsPagination"],
                    supports_order_by=meta_out["supportsOrderBy"],
                    oid_field=oid_field,
                    cache_file=geojson_cache,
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
                gj_bytes = json.dumps(fc, sort_keys=True).encode("utf-8")
                gj_sha = _sha256_hex(gj_bytes)
                gj_url = f"{base_url}/query?where=PRUID%3D%27{pruid}%27&outSR=4326&f=geojson"
                gj_fetched_at = utc_now_iso()
                _finalize_geometry(
                    code=code,
                    pruid=pruid,
                    geom_proj=geom_proj,
                    feature_count=len(features),
                    vertex_count=vertex_count,
                    source_url=gj_url,
                    source_format="arcgis_geojson_per_region",
                    source_crs="EPSG:4326",
                    sha256_hex=gj_sha,
                    decoded_bytes=total_bytes,
                    wire_bytes=total_bytes,
                    fetched_at=gj_fetched_at,
                    pagination_pages=pages_fetched,
                    exceeded_obs=exceeded_observed,
                    deduped=int(fc.get("deduplicatedFeatureCount") or 0),
                    order_by_sent=bool(fc.get("orderBySent") or False),
                )
                meta_out["sourcesUsed"].append(
                    {
                        "url": gj_url,
                        "format": "arcgis_geojson_per_region",
                        "mode": "per_region_geojson",
                        "fetchedAt": gj_fetched_at,
                        "sha256": gj_sha,
                        "decodedBytes": total_bytes,
                        "wireBytes": total_bytes,
                        "crs": "EPSG:4326",
                        "regionCodes": [code],
                    }
                )
                used_formats.add("arcgis_geojson_per_region")
            except Exception as exc:
                meta_out["regionsMissing"].append(code)
                meta_out["errors"].append(f"{code} (PRUID={pruid}) failed: {exc}")

        if used_formats == {"arcgis_pbf_per_region"}:
            meta_out["sourceFormat"] = "arcgis_pbf_per_region"
        elif used_formats == {"arcgis_geojson_per_region"}:
            meta_out["sourceFormat"] = "arcgis_geojson_per_region"
        elif used_formats:
            meta_out["sourceFormat"] = "mixed_arcgis_pbf_and_geojson"

    loaded_set = set(meta_out["regionsLoaded"])
    missing_codes = sorted(set(expected_codes) - loaded_set)
    meta_out["regionsLoaded"] = sorted(loaded_set)
    meta_out["regionsMissing"] = missing_codes

    if loaded_set:
        combined_input = "|".join(
            f"{code}:{meta_out['regionStats'][code]['sha256']}"
            for code in sorted(meta_out["regionStats"].keys())
        ).encode("utf-8")
        meta_out["combinedSha256"] = _sha256_hex(combined_input)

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
