import importlib.util
import json
import sys
import tempfile
import types
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

SCRIPTS_DIR = Path(__file__).resolve().parent.parent / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

_USING_GIS_STUBS = False
if importlib.util.find_spec("pyproj") is None or importlib.util.find_spec("shapely") is None:
    _USING_GIS_STUBS = True

    class _StubGeom:
        def __init__(self, geom_type: str = "Polygon", area: float = 1_000_000.0, is_valid: bool = True):
            self.geom_type = geom_type
            self.area = area
            self.is_valid = is_valid

    class _StubTransformer:
        @classmethod
        def from_crs(cls, _src: str, _dst: str, always_xy: bool = True) -> "_StubTransformer":
            return cls()

        def transform(self, x, y):
            return x, y

    pyproj_mod = types.ModuleType("pyproj")
    pyproj_mod.Transformer = _StubTransformer  # type: ignore[attr-defined]
    sys.modules["pyproj"] = pyproj_mod

    shapely_mod = types.ModuleType("shapely")
    geom_mod = types.ModuleType("shapely.geometry")
    for _name in ("GeometryCollection", "LineString", "MultiLineString", "MultiPolygon", "Point", "Polygon"):
        setattr(geom_mod, _name, _StubGeom)
    geom_mod.shape = lambda g: _StubGeom(geom_type=(g or {}).get("type", "Polygon"))  # type: ignore[attr-defined]

    ops_mod = types.ModuleType("shapely.ops")
    ops_mod.linemerge = lambda g: g  # type: ignore[attr-defined]
    ops_mod.polygonize = lambda g: []  # type: ignore[attr-defined]
    ops_mod.transform = lambda _fn, g: g  # type: ignore[attr-defined]
    ops_mod.unary_union = lambda parts: _StubGeom(geom_type="MultiPolygon", area=sum(p.area for p in parts))  # type: ignore[attr-defined]

    strtree_mod = types.ModuleType("shapely.strtree")
    strtree_mod.STRtree = object  # type: ignore[attr-defined]

    validation_mod = types.ModuleType("shapely.validation")
    validation_mod.explain_validity = lambda _g: "valid"  # type: ignore[attr-defined]
    validation_mod.make_valid = lambda g: g  # type: ignore[attr-defined]

    sys.modules["shapely"] = shapely_mod
    sys.modules["shapely.geometry"] = geom_mod
    sys.modules["shapely.ops"] = ops_mod
    sys.modules["shapely.strtree"] = strtree_mod
    sys.modules["shapely.validation"] = validation_mod

import collectAuthoritativeOverlapEvidence as collector  # noqa: E402
from pyproj import Transformer  # noqa: E402


def _make_service_meta(
    *,
    wkid: int | None = 3347,
    latest_wkid: int | None = None,
    supports_pagination: bool = True,
    supports_order_by: bool = True,
    max_record_count: int = 1000,
    oid_field: str | None = "OBJECTID",
) -> dict:
    sr: dict = {}
    if wkid is not None:
        sr["wkid"] = wkid
    if latest_wkid is not None:
        sr["latestWkid"] = latest_wkid
    meta: dict = {
        "name": "PR - lpr_000b21s_e",
        "extent": {"spatialReference": sr},
        "maxRecordCount": max_record_count,
        "advancedQueryCapabilities": {
            "supportsPagination": supports_pagination,
            "supportsOrderBy": supports_order_by,
        },
        "copyrightText": "Statistics Canada",
    }
    if oid_field:
        meta["objectIdField"] = oid_field
    return meta


def _make_square_feature(
    pruid: str | None,
    idx: int = 0,
    object_id: int | None = None,
    include_pruid: bool = True,
) -> dict:
    base_lon = -100.0 + (idx * 0.2)
    base_lat = 50.0
    props: dict = {}
    if include_pruid:
        props["PRUID"] = pruid
    if object_id is not None:
        props["OBJECTID"] = object_id
    return {
        "type": "Feature",
        "properties": props,
        "geometry": {
            "type": "Polygon",
            "coordinates": [
                [
                    [base_lon, base_lat],
                    [base_lon + 0.1, base_lat],
                    [base_lon + 0.1, base_lat + 0.1],
                    [base_lon, base_lat + 0.1],
                    [base_lon, base_lat],
                ]
            ],
        },
    }


def _make_complete_layer_meta(layer_key: str) -> dict:
    return {
        "layerKey": layer_key,
        "status": "complete",
        "nativeCrs": "EPSG:3347",
        "regionsLoaded": sorted(collector.PRUID_TO_CODE.values()),
        "regionsMissing": [],
        "errors": [],
    }


class TestStatcanIntegrity(unittest.TestCase):
    def setUp(self) -> None:
        self.to_3347 = Transformer.from_crs("EPSG:4326", "EPSG:3347", always_xy=True)

    def test_assert_statcan_native_crs_positive_and_negative(self) -> None:
        self.assertEqual(collector.assert_statcan_native_crs(_make_service_meta(wkid=3347)), "EPSG:3347")
        self.assertEqual(
            collector.assert_statcan_native_crs(_make_service_meta(wkid=102002, latest_wkid=3347)),
            "EPSG:3347",
        )
        with self.assertRaisesRegex(RuntimeError, "EPSG:4326"):
            collector.assert_statcan_native_crs(_make_service_meta(wkid=4326))
        with self.assertRaisesRegex(RuntimeError, "missing"):
            collector.assert_statcan_native_crs(_make_service_meta(wkid=None))

    def test_extract_exceeded_transfer_limit(self) -> None:
        self.assertFalse(collector.extract_exceeded_transfer_limit({"type": "FeatureCollection", "features": []}))
        self.assertFalse(
            collector.extract_exceeded_transfer_limit({"type": "FeatureCollection", "exceededTransferLimit": False})
        )
        self.assertTrue(
            collector.extract_exceeded_transfer_limit({"type": "FeatureCollection", "exceededTransferLimit": True})
        )
        self.assertTrue(
            collector.extract_exceeded_transfer_limit(
                {"type": "FeatureCollection", "properties": {"exceededTransferLimit": True}}
            )
        )

    def test_pagination_merges_all_pages_and_caches_complete_collection(self) -> None:
        calls: list[dict[str, str]] = []

        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            flat = {k: v[0] for k, v in qs.items()}
            calls.append(flat)
            offset = int(flat.get("resultOffset", "0"))
            if offset == 0:
                payload = {
                    "type": "FeatureCollection",
                    "features": [_make_square_feature("35", 0, object_id=101)],
                    "exceededTransferLimit": True,
                }
            elif offset == 1:
                payload = {
                    "type": "FeatureCollection",
                    "features": [_make_square_feature("35", 1, object_id=102)],
                    "exceededTransferLimit": False,
                }
            else:
                raise AssertionError(f"Unexpected offset: {offset}")
            return json.dumps(payload).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            cache_file = Path(tmp) / "ON_35.geojson"
            fc, _total_bytes, pages, exceeded_obs = collector.fetch_statcan_region_geojson(
                base_url="https://example.invalid/MapServer/0",
                pruid="35",
                code="ON",
                max_allowable_offset=0.0,
                max_record_count=1,
                supports_pagination=True,
                supports_order_by=True,
                oid_field="OBJECTID",
                cache_file=cache_file,
                http_get_fn=fake_get,
            )
            self.assertEqual(len(fc["features"]), 2)
            self.assertEqual(pages, 2)
            self.assertTrue(exceeded_obs)
            self.assertEqual(calls[0]["resultOffset"], "0")
            self.assertEqual(calls[0]["resultRecordCount"], "1")
            self.assertEqual(calls[0]["orderByFields"], "OBJECTID ASC")
            self.assertEqual(calls[1]["resultOffset"], "1")

            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            self.assertFalse(cached["exceededTransferLimit"])
            self.assertEqual(len(cached["features"]), 2)

            # Subsequent read uses complete cache without issuing HTTP requests
            def fail_if_called(*args, **kwargs):
                raise AssertionError("HTTP should not be called when complete cache exists")

            fc_cached, _, pages_cached, exceeded_cached = collector.fetch_statcan_region_geojson(
                base_url="https://example.invalid/MapServer/0",
                pruid="35",
                code="ON",
                max_allowable_offset=0.0,
                max_record_count=1,
                supports_pagination=True,
                oid_field="OBJECTID",
                cache_file=cache_file,
                http_get_fn=fail_if_called,
            )
            self.assertEqual(len(fc_cached["features"]), 2)
            self.assertEqual(pages_cached, 2)
            self.assertFalse(exceeded_cached)

    def test_exceeded_transfer_limit_without_pagination_fails_loudly(self) -> None:
        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            payload = {
                "type": "FeatureCollection",
                "features": [_make_square_feature("35", 0)],
                "properties": {"exceededTransferLimit": True},
            }
            return json.dumps(payload).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            cache_file = Path(tmp) / "ON_35.geojson"
            with self.assertRaisesRegex(RuntimeError, "supportsPagination"):
                collector.fetch_statcan_region_geojson(
                    base_url="https://example.invalid/MapServer/0",
                    pruid="35",
                    code="ON",
                    max_allowable_offset=0.0,
                    max_record_count=1,
                    supports_pagination=False,
                    oid_field="OBJECTID",
                    cache_file=cache_file,
                    http_get_fn=fake_get,
                )
            self.assertFalse(cache_file.exists())

    def test_pagination_empty_page_with_exceeded_limit_fails_loudly(self) -> None:
        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            offset = int(qs.get("resultOffset", ["0"])[0])
            features = [_make_square_feature("35", 0, object_id=1)] if offset == 0 else []
            payload = {
                "type": "FeatureCollection",
                "features": features,
                "exceededTransferLimit": True,
            }
            return json.dumps(payload).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            cache_file = Path(tmp) / "ON_35.geojson"
            with self.assertRaisesRegex(RuntimeError, "empty page"):
                collector.fetch_statcan_region_geojson(
                    base_url="https://example.invalid/MapServer/0",
                    pruid="35",
                    code="ON",
                    max_allowable_offset=0.0,
                    max_record_count=1,
                    supports_pagination=True,
                    supports_order_by=True,
                    oid_field="OBJECTID",
                    cache_file=cache_file,
                    http_get_fn=fake_get,
                )
            self.assertFalse(cache_file.exists())

    def test_cached_truncated_geojson_fails_loudly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_file = Path(tmp) / "ON_35.geojson"
            truncated = {
                "type": "FeatureCollection",
                "features": [_make_square_feature("35", 0)],
                "exceededTransferLimit": True,
            }
            cache_file.write_text(json.dumps(truncated), encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "exceededTransferLimit=true"):
                collector.fetch_statcan_region_geojson(
                    base_url="https://example.invalid/MapServer/0",
                    pruid="35",
                    code="ON",
                    max_allowable_offset=0.0,
                    max_record_count=1,
                    supports_pagination=True,
                    oid_field="OBJECTID",
                    cache_file=cache_file,
                )

    def test_load_statcan_layer_complete_all_13_pruids(self) -> None:
        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            if "?f=json" in url:
                return json.dumps(_make_service_meta(wkid=3347)).encode("utf-8"), {}
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            where = qs["where"][0]
            pruid = where.split("'")[1]
            payload = {
                "type": "FeatureCollection",
                "features": [_make_square_feature(pruid, int(pruid) % 10)],
                "exceededTransferLimit": False,
            }
            return json.dumps(payload).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            meta, geoms = collector.load_statcan_layer(
                "cartographic_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=fake_get
            )
            self.assertEqual(meta["status"], "complete")
            self.assertEqual(meta["nativeCrs"], "EPSG:3347")
            self.assertEqual(len(meta["regionsLoaded"]), 13)
            self.assertEqual(meta["regionsMissing"], [])
            self.assertEqual(meta["errors"], [])
            self.assertEqual(len(geoms), 13)
            collector.validate_statcan_layer_meta("cartographic_2021", meta)

    def test_load_statcan_layer_missing_pruid_marks_partial_and_fails_validation(self) -> None:
        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            if "?f=json" in url:
                return json.dumps(_make_service_meta(wkid=3347)).encode("utf-8"), {}
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            pruid = qs["where"][0].split("'")[1]
            features = [] if pruid == "11" else [_make_square_feature(pruid, int(pruid) % 10)]
            return json.dumps({"type": "FeatureCollection", "features": features}).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            meta, _geoms = collector.load_statcan_layer(
                "cartographic_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=fake_get
            )
            self.assertEqual(meta["status"], "partial")
            self.assertEqual(len(meta["regionsLoaded"]), 12)
            self.assertEqual(meta["regionsMissing"], ["PE"])
            with self.assertRaisesRegex(RuntimeError, "PE"):
                collector.validate_statcan_layer_meta("cartographic_2021", meta)

    def test_load_statcan_layer_unexpected_crs_marks_error_and_fails_validation(self) -> None:
        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            if "?f=json" in url:
                return json.dumps(_make_service_meta(wkid=4326)).encode("utf-8"), {}
            raise AssertionError("Should not download province geometries after CRS check fails")

        with tempfile.TemporaryDirectory() as tmp:
            meta, geoms = collector.load_statcan_layer(
                "digital_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=fake_get
            )
            self.assertEqual(meta["status"], "error")
            self.assertEqual(meta["nativeCrs"], "EPSG:4326")
            self.assertEqual(len(meta["regionsMissing"]), 13)
            self.assertEqual(geoms, {})
            with self.assertRaisesRegex(RuntimeError, "EPSG:4326"):
                collector.validate_statcan_layer_meta("digital_2021", meta)

    def test_assert_complete_statcan_layers_rejects_missing_pruid_even_if_status_complete(self) -> None:
        carto = _make_complete_layer_meta("cartographic_2021")
        digital = _make_complete_layer_meta("digital_2021")
        collector.assert_complete_statcan_layers(carto, digital)

        tampered = _make_complete_layer_meta("digital_2021")
        tampered["regionsLoaded"] = [c for c in tampered["regionsLoaded"] if c != "YT"]
        with self.assertRaisesRegex(RuntimeError, "YT"):
            collector.assert_complete_statcan_layers(carto, tampered)

    def test_main_exits_nonzero_and_writes_no_output_on_incomplete_layer(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            review_path = tmp_path / "review.json"
            out_path = tmp_path / "evidence.json"
            review_path.write_text(json.dumps({"recordsByRegionPair": {}}), encoding="utf-8")

            complete_carto = _make_complete_layer_meta("cartographic_2021")
            partial_digital = _make_complete_layer_meta("digital_2021")
            partial_digital["status"] = "partial"
            partial_digital["regionsLoaded"] = [c for c in partial_digital["regionsLoaded"] if c != "ON"]
            partial_digital["regionsMissing"] = ["ON"]

            argv = [
                "collectAuthoritativeOverlapEvidence.py",
                "--review-json",
                str(review_path),
                "--out-json",
                str(out_path),
                "--cache-dir",
                str(tmp_path / "cache"),
                "--skip-pbf",
            ]
            with mock.patch.object(sys, "argv", argv), mock.patch.object(
                collector,
                "load_statcan_layer",
                side_effect=[(complete_carto, {}), (partial_digital, {})],
            ):
                with self.assertRaises(SystemExit) as ctx:
                    collector.main()
            self.assertEqual(ctx.exception.code, 1)
            self.assertFalse(out_path.exists())

    def test_pagination_omits_order_by_when_unsupported_and_dedupes_object_ids(self) -> None:
        calls: list[dict[str, str]] = []

        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            flat = {k: v[0] for k, v in qs.items()}
            calls.append(flat)
            offset = int(flat.get("resultOffset", "0"))
            if offset == 0:
                payload = {
                    "type": "FeatureCollection",
                    "features": [
                        _make_square_feature("35", 0, object_id=1),
                        _make_square_feature("35", 1, object_id=2),
                    ],
                    "exceededTransferLimit": True,
                }
            elif offset == 2:
                # Simulate overlapping OBJECTID=2 returned again alongside new OBJECTID=3
                payload = {
                    "type": "FeatureCollection",
                    "features": [
                        _make_square_feature("35", 1, object_id=2),
                        _make_square_feature("35", 2, object_id=3),
                    ],
                    "exceededTransferLimit": False,
                }
            else:
                raise AssertionError(f"Unexpected offset: {offset}")
            return json.dumps(payload).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            cache_file = Path(tmp) / "ON_35.geojson"
            fc, _, pages, exceeded = collector.fetch_statcan_region_geojson(
                base_url="https://example.invalid/MapServer/0",
                pruid="35",
                code="ON",
                max_allowable_offset=0.0,
                max_record_count=2,
                supports_pagination=True,
                supports_order_by=False,
                oid_field="OBJECTID",
                cache_file=cache_file,
                http_get_fn=fake_get,
            )
            self.assertEqual(pages, 2)
            self.assertTrue(exceeded)
            self.assertFalse(fc["orderBySent"])
            self.assertNotIn("orderByFields", calls[0])
            self.assertNotIn("orderByFields", calls[1])
            self.assertEqual(fc["rawFeatureCount"], 4)
            self.assertEqual(fc["deduplicatedFeatureCount"], 1)
            self.assertEqual([f["properties"]["OBJECTID"] for f in fc["features"]], [1, 2, 3])

    def test_pagination_fails_on_conflicting_duplicate_oid_missing_oid_stuck_page_and_pruid_mismatch(self) -> None:
        # 1) Conflicting geometry for same OBJECTID across pages
        def conflicting_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            offset = int(urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get("resultOffset", ["0"])[0])
            feat = _make_square_feature("35", 0 if offset == 0 else 5, object_id=10)
            return json.dumps({"type": "FeatureCollection", "features": [feat], "exceededTransferLimit": offset == 0}).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(RuntimeError, "conflicting geometry"):
                collector.fetch_statcan_region_geojson(
                    base_url="https://example.invalid/MapServer/0",
                    pruid="35",
                    code="ON",
                    max_allowable_offset=0.0,
                    max_record_count=1,
                    supports_pagination=True,
                    supports_order_by=True,
                    oid_field="OBJECTID",
                    cache_file=Path(tmp) / "conflict.geojson",
                    http_get_fn=conflicting_get,
                )

        # 2) Missing OBJECTID during paginated retrieval
        def missing_oid_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            return json.dumps(
                {"type": "FeatureCollection", "features": [_make_square_feature("35", 0, object_id=None)], "exceededTransferLimit": True}
            ).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(RuntimeError, "missing OBJECTID"):
                collector.fetch_statcan_region_geojson(
                    base_url="https://example.invalid/MapServer/0",
                    pruid="35",
                    code="ON",
                    max_allowable_offset=0.0,
                    max_record_count=1,
                    supports_pagination=True,
                    supports_order_by=True,
                    oid_field="OBJECTID",
                    cache_file=Path(tmp) / "no_oid.geojson",
                    http_get_fn=missing_oid_get,
                )

        # 3) Stuck pagination (exceededTransferLimit=True with only duplicate OBJECTIDs)
        def stuck_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            return json.dumps(
                {"type": "FeatureCollection", "features": [_make_square_feature("35", 0, object_id=77)], "exceededTransferLimit": True}
            ).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(RuntimeError, "zero new unique OBJECTIDs"):
                collector.fetch_statcan_region_geojson(
                    base_url="https://example.invalid/MapServer/0",
                    pruid="35",
                    code="ON",
                    max_allowable_offset=0.0,
                    max_record_count=1,
                    supports_pagination=True,
                    supports_order_by=True,
                    oid_field="OBJECTID",
                    cache_file=Path(tmp) / "stuck.geojson",
                    http_get_fn=stuck_get,
                )

        # 4) Mismatched PRUID from live server
        def wrong_pruid_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            return json.dumps(
                {"type": "FeatureCollection", "features": [_make_square_feature("24", 0, object_id=1)]}
            ).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(RuntimeError, "PRUID mismatch"):
                collector.fetch_statcan_region_geojson(
                    base_url="https://example.invalid/MapServer/0",
                    pruid="35",
                    code="ON",
                    max_allowable_offset=0.0,
                    max_record_count=10,
                    supports_pagination=True,
                    supports_order_by=True,
                    oid_field="OBJECTID",
                    cache_file=Path(tmp) / "wrong_pruid.geojson",
                    http_get_fn=wrong_pruid_get,
                )

        # 5) Missing PRUID in cached GeoJSON
        with tempfile.TemporaryDirectory() as tmp:
            bad_cache = Path(tmp) / "bad_cache.geojson"
            bad_cache.write_text(
                json.dumps(
                    {"type": "FeatureCollection", "features": [_make_square_feature(None, 0, object_id=1, include_pruid=False)]}
                ),
                encoding="utf-8",
            )
            with self.assertRaisesRegex(RuntimeError, "PRUID mismatch"):
                collector.fetch_statcan_region_geojson(
                    base_url="https://example.invalid/MapServer/0",
                    pruid="35",
                    code="ON",
                    max_allowable_offset=0.0,
                    max_record_count=10,
                    supports_pagination=True,
                    supports_order_by=True,
                    oid_field="OBJECTID",
                    cache_file=bad_cache,
                )

    def test_evaluate_changed_after_snapshot_timezone_safe(self) -> None:
        cutoff = "2026-12-20T23:59:59Z"

        # Missing / invalid / bare date / timezone-naive -> None (unresolved)
        self.assertIsNone(collector.evaluate_changed_after_snapshot(None, cutoff))
        self.assertIsNone(collector.evaluate_changed_after_snapshot("", cutoff))
        self.assertIsNone(collector.evaluate_changed_after_snapshot("not-a-timestamp", cutoff))
        self.assertIsNone(collector.evaluate_changed_after_snapshot("2026-12-19", cutoff))
        self.assertIsNone(collector.evaluate_changed_after_snapshot("2026-12-19T12:00:00", cutoff))
        self.assertIsNone(collector.evaluate_changed_after_snapshot("2026-12-19T12:00:00Z", "2026-12-20T23:59:59"))
        self.assertIsNone(collector.evaluate_changed_after_snapshot("2026-12-19T12:00:00Z", None))
        self.assertIsNone(collector.evaluate_changed_after_snapshot("2026-12-19T12:00:00Z", "invalid"))

        # Valid UTC and non-UTC offsets normalized to UTC
        self.assertFalse(collector.evaluate_changed_after_snapshot("2026-12-20T23:59:58Z", cutoff))
        self.assertFalse(collector.evaluate_changed_after_snapshot("2026-12-20T23:59:59Z", cutoff))
        self.assertTrue(collector.evaluate_changed_after_snapshot("2026-12-21T00:00:00Z", cutoff))

        # Offset crossing midnight in UTC
        # 2026-12-20T18:00:00-05:00 == 2026-12-20T23:00:00Z (before cutoff)
        self.assertFalse(collector.evaluate_changed_after_snapshot("2026-12-20T18:00:00-05:00", cutoff))
        # 2026-12-20T20:00:00-05:00 == 2026-12-21T01:00:00Z (after cutoff!)
        self.assertTrue(collector.evaluate_changed_after_snapshot("2026-12-20T20:00:00-05:00", cutoff))
        # 2026-12-21T01:00:00+02:00 == 2026-12-20T23:00:00Z (before cutoff!)
        self.assertFalse(collector.evaluate_changed_after_snapshot("2026-12-21T01:00:00+02:00", cutoff))


if __name__ == "__main__":
    unittest.main()
