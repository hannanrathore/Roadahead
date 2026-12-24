import importlib.util
import io
import json
import struct
import sys
import tempfile
import types
import unittest
import urllib.error
import urllib.parse
from pathlib import Path
from unittest import mock

SCRIPTS_DIR = Path(__file__).resolve().parent.parent / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

_USING_GIS_STUBS = False
if importlib.util.find_spec("pyproj") is None or importlib.util.find_spec("shapely") is None:
    _USING_GIS_STUBS = True

    def _ring_bbox(ring):
        xs = [p[0] for p in ring]
        ys = [p[1] for p in ring]
        return (min(xs), min(ys), max(xs), max(ys))

    def _ring_area(ring):
        total = 0.0
        for i in range(len(ring) - 1):
            total += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
        return abs(total) * 0.5

    class _StubPoint:
        def __init__(self, x, y=None):
            if y is None and isinstance(x, (list, tuple)):
                self.x, self.y = float(x[0]), float(x[1])
            else:
                self.x, self.y = float(x), float(y)
            self.geom_type = "Point"
            self.area = 0.0
            self.is_valid = True

    class _StubGeom:
        def __init__(self, shell=None, holes=None, geom_type: str = "Polygon", area: float | None = None, is_valid: bool = True):
            self.geom_type = geom_type
            self.is_valid = is_valid
            self.exterior = shell
            self.interiors = list(holes or [])
            if isinstance(shell, list) and shell and isinstance(shell[0], (list, tuple)):
                self._bbox = _ring_bbox(shell)
                computed = _ring_area(shell) - sum(_ring_area(h) for h in self.interiors)
                self.area = max(0.0, computed) if area is None else area
            elif isinstance(shell, list) and shell and hasattr(shell[0], "area"):
                self.geoms = shell
                self.geom_type = "MultiPolygon" if geom_type == "Polygon" else geom_type
                self.area = sum(p.area for p in shell) if area is None else area
                self._bbox = None
            else:
                self._bbox = None
                self.area = 1_000_000.0 if area is None else area

        def representative_point(self):
            if self._bbox:
                return _StubPoint((self._bbox[0] + self._bbox[2]) * 0.5, (self._bbox[1] + self._bbox[3]) * 0.5)
            return _StubPoint(0.0, 0.0)

        def contains(self, pt):
            if not self._bbox or not hasattr(pt, "x"):
                return False
            return self._bbox[0] < pt.x < self._bbox[2] and self._bbox[1] < pt.y < self._bbox[3]

    class _StubSTRtree:
        def __init__(self, geoms):
            self._geoms = list(geoms)

        def query(self, target):
            out = []
            for idx, g in enumerate(self._geoms):
                if g.contains(target):
                    out.append(idx)
            return out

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
    for _name in ("GeometryCollection", "LineString", "MultiLineString", "MultiPolygon", "Polygon"):
        setattr(geom_mod, _name, _StubGeom)
    geom_mod.Point = _StubPoint  # type: ignore[attr-defined]
    geom_mod.shape = lambda g: _StubGeom(geom_type=(g or {}).get("type", "Polygon"))  # type: ignore[attr-defined]

    ops_mod = types.ModuleType("shapely.ops")
    ops_mod.linemerge = lambda g: g  # type: ignore[attr-defined]
    ops_mod.polygonize = lambda g: []  # type: ignore[attr-defined]
    ops_mod.transform = lambda _fn, g: g  # type: ignore[attr-defined]
    ops_mod.unary_union = lambda parts: _StubGeom(geom_type="MultiPolygon", area=sum(p.area for p in parts))  # type: ignore[attr-defined]

    strtree_mod = types.ModuleType("shapely.strtree")
    strtree_mod.STRtree = _StubSTRtree  # type: ignore[attr-defined]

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
    name: str = "PR - lpr_000b21s_e",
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
        "name": name,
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


def _make_mapserver_meta(pub_date: str = "2022-09-21", doc_version: str = "3.1.0", current_version: float = 11.5) -> dict:
    return {
        "serviceDescription": f"Statistics Canada 2021 Boundary File Date: {pub_date} (Publication)",
        "documentInfo": {"Version": doc_version},
        "currentVersion": current_version,
        "copyrightText": "Statistics Canada - Open Government Licence - Canada",
    }


def _pb_varint(n: int) -> bytes:
    assert n >= 0
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _pb_zigzag(n: int) -> int:
    return (n << 1) ^ (n >> 63) if n < 0 else (n << 1)


def _pb_tag(field: int, wt: int) -> bytes:
    return _pb_varint((field << 3) | wt)


def _pb_msg(field: int, payload: bytes) -> bytes:
    return _pb_tag(field, 2) + _pb_varint(len(payload)) + payload


def _pb_str(field: int, s: str) -> bytes:
    return _pb_msg(field, s.encode("utf-8"))


def _pb_bool_or_uint(field: int, v: int) -> bytes:
    return _pb_tag(field, 0) + _pb_varint(v)


def _pb_double(field: int, v: float) -> bytes:
    return _pb_tag(field, 1) + struct.pack("<d", v)


def _make_cw_square_ring(x0: float, y0: float, size: float = 1000.0) -> list[list[float]]:
    # Clockwise ring (negative signed area) = Esri exterior shell
    return [
        [x0, y0],
        [x0, y0 + size],
        [x0 + size, y0 + size],
        [x0 + size, y0],
        [x0, y0],
    ]


def _make_ccw_square_ring(x0: float, y0: float, size: float = 200.0) -> list[list[float]]:
    # Counter-clockwise ring (positive signed area) = Esri hole
    return [
        [x0, y0],
        [x0 + size, y0],
        [x0 + size, y0 + size],
        [x0, y0 + size],
        [x0, y0],
    ]


def _encode_esri_pbf_fc(
    features: list[dict],
    *,
    wkid: int = 3347,
    exceeded: bool = False,
    geom_type: int = 3,
    origin: int = 0,
    scale_x: float = 0.001,
    scale_y: float = 0.001,
    translate_x: float = 0.0,
    translate_y: float = 10_000_000.0,
    corrupt_coord_count: bool = False,
) -> bytes:
    """Offline encoder for Esri FeatureCollectionPBuffer matching FeatureCollection.proto."""
    sr = _pb_bool_or_uint(1, wkid) + _pb_bool_or_uint(2, wkid)
    scale = _pb_double(1, scale_x) + _pb_double(2, scale_y)
    translate = _pb_double(1, translate_x) + _pb_double(2, translate_y)
    transform_msg = _pb_bool_or_uint(1, origin) + _pb_msg(2, scale) + _pb_msg(3, translate)

    fr = bytearray()
    fr += _pb_str(1, "OBJECTID")
    fr += _pb_bool_or_uint(7, geom_type)
    fr += _pb_msg(8, sr)
    fr += _pb_bool_or_uint(9, 1 if exceeded else 0)
    fr += _pb_msg(12, transform_msg)
    fr += _pb_msg(13, _pb_str(1, "OBJECTID") + _pb_bool_or_uint(2, 6))
    fr += _pb_msg(13, _pb_str(1, "PRUID") + _pb_bool_or_uint(2, 4))

    for feat in features:
        fmsg = bytearray()
        oid = feat.get("objectId")
        if oid is None:
            fmsg += _pb_msg(1, _pb_bool_or_uint(10, 1))
        else:
            fmsg += _pb_msg(1, _pb_bool_or_uint(5, int(oid)))
        pruid = feat.get("pruid")
        if pruid is None:
            fmsg += _pb_msg(1, _pb_bool_or_uint(10, 1))
        else:
            fmsg += _pb_msg(1, _pb_str(1, str(pruid)))

        lengths = bytearray()
        coords = bytearray()
        for ring in feat["rings"]:
            lengths += _pb_varint(len(ring))
            prev_x = 0
            prev_y = 0
            for px, py in ring:
                qx = round((px - translate_x) / scale_x)
                qy = round(((translate_y - py) if origin == 0 else (py - translate_y)) / scale_y)
                dx = qx - prev_x
                dy = qy - prev_y
                prev_x, prev_y = qx, qy
                coords += _pb_varint(_pb_zigzag(dx))
                coords += _pb_varint(_pb_zigzag(dy))
        if corrupt_coord_count:
            coords += _pb_varint(_pb_zigzag(1))

        gmsg = _pb_bool_or_uint(1, geom_type) + _pb_msg(2, bytes(lengths)) + _pb_msg(3, bytes(coords))
        fmsg += _pb_msg(2, gmsg)
        fr += _pb_msg(15, bytes(fmsg))

    return _pb_msg(2, _pb_msg(1, bytes(fr)))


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
            if "/MapServer?f=json" in url:
                return json.dumps(_make_mapserver_meta()).encode("utf-8"), {}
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
                "cartographic_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=fake_get, prefer_national_pbf=False
            )
            self.assertEqual(meta["status"], "complete")
            self.assertEqual(meta["nativeCrs"], "EPSG:3347")
            self.assertEqual(meta["sourceFormat"], "arcgis_geojson_per_region")
            self.assertEqual(meta["publicationDate"], "2022-09-21")
            self.assertEqual(meta["documentVersion"], "3.1.0")
            self.assertTrue(collector._is_sha256_hex(meta["combinedSha256"]))
            self.assertEqual(len(meta["regionsLoaded"]), 13)
            self.assertEqual(meta["regionsMissing"], [])
            self.assertEqual(meta["errors"], [])
            self.assertEqual(len(geoms), 13)
            collector.validate_statcan_layer_meta("cartographic_2021", meta)

    def test_load_statcan_layer_missing_pruid_marks_partial_and_fails_validation(self) -> None:
        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            if "/MapServer?f=json" in url:
                return json.dumps(_make_mapserver_meta()).encode("utf-8"), {}
            if "?f=json" in url:
                return json.dumps(_make_service_meta(wkid=3347)).encode("utf-8"), {}
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            pruid = qs["where"][0].split("'")[1]
            features = [] if pruid == "11" else [_make_square_feature(pruid, int(pruid) % 10)]
            return json.dumps({"type": "FeatureCollection", "features": features}).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            meta, _geoms = collector.load_statcan_layer(
                "cartographic_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=fake_get, prefer_national_pbf=False
            )
            self.assertEqual(meta["status"], "partial")
            self.assertEqual(len(meta["regionsLoaded"]), 12)
            self.assertEqual(meta["regionsMissing"], ["PE"])
            with self.assertRaisesRegex(RuntimeError, "PE"):
                collector.validate_statcan_layer_meta("cartographic_2021", meta)

    def test_load_statcan_layer_unexpected_crs_marks_error_and_fails_validation(self) -> None:
        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*") -> tuple[bytes, dict]:
            if "?f=json" in url:
                return json.dumps(_make_service_meta(name="PR - lpr_000a21s_e", wkid=4326)).encode("utf-8"), {}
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


class _FakeHTTPResponse:
    def __init__(self, body: bytes, url: str = "https://example.invalid/query", headers: dict | None = None):
        self._body = body
        self._url = url
        self.headers = headers or {}

    def read(self) -> bytes:
        return self._body

    def geturl(self) -> str:
        return self._url

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class TestStatcanReliabilityAndPbf(unittest.TestCase):
    def setUp(self) -> None:
        self.to_3347 = Transformer.from_crs("EPSG:4326", "EPSG:3347", always_xy=True)

    def test_retry_delay_backoff_jitter_and_retry_after(self) -> None:
        d1 = collector.compute_retry_delay_seconds(1, base=2.0, cap=45.0, jitter_fn=lambda _a, _b: 0.75)
        d2 = collector.compute_retry_delay_seconds(2, base=2.0, cap=45.0, jitter_fn=lambda _a, _b: 1.0)
        d6 = collector.compute_retry_delay_seconds(6, base=2.0, cap=45.0, jitter_fn=lambda _a, _b: 1.0)
        self.assertEqual(d1, 1.5)
        self.assertEqual(d2, 4.0)
        self.assertEqual(d6, 45.0)
        # Numeric Retry-After honored and capped
        self.assertEqual(collector.compute_retry_delay_seconds(1, retry_after="12", cap=45.0), 12.0)
        self.assertEqual(collector.compute_retry_delay_seconds(1, retry_after="999", cap=45.0), 45.0)

    def test_http_get_bytes_retries_transient_errors_and_arcgis_200_envelope(self) -> None:
        sleeps: list[float] = []
        seq = [
            urllib.error.HTTPError("https://example.invalid", 429, "Too Many Requests", {"Retry-After": "3"}, io.BytesIO(b"")),
            urllib.error.HTTPError("https://example.invalid", 500, "Server Error", {}, io.BytesIO(b"")),
            _FakeHTTPResponse(b'{"error":{"code":500,"message":"Error performing query operation"}}'),
            _FakeHTTPResponse(b"ok-bytes"),
        ]

        with mock.patch("urllib.request.urlopen", side_effect=seq):
            data, headers = collector.http_get_bytes(
                "https://example.invalid/query",
                retries=4,
                sleep_fn=sleeps.append,
                jitter_fn=lambda _a, _b: 1.0,
            )
        self.assertEqual(data, b"ok-bytes")
        self.assertEqual(headers["wire_bytes"], str(len(b"ok-bytes")))
        self.assertEqual(len(sleeps), 3)
        self.assertEqual(sleeps[0], 3.0)

        # Non-retryable 403 / 404 fail immediately without sleeping
        for code in (403, 404):
            no_sleep: list[float] = []
            err = urllib.error.HTTPError("https://example.invalid", code, "Client Err", {}, io.BytesIO(b""))
            with mock.patch("urllib.request.urlopen", side_effect=[err]):
                with self.assertRaises(urllib.error.HTTPError):
                    collector.http_get_bytes("https://example.invalid/query", retries=4, sleep_fn=no_sleep.append)
            self.assertEqual(no_sleep, [])

    def test_esri_pbf_decoder_roundtrip_and_failure_modes(self) -> None:
        outer_shell = _make_cw_square_ring(4_000_000.0, 1_000_000.0, size=10_000.0)
        lake_hole = _make_ccw_square_ring(4_002_000.0, 1_002_000.0, size=2_000.0)
        island_shell = _make_cw_square_ring(4_002_500.0, 1_002_500.0, size=500.0)

        pbf = _encode_esri_pbf_fc(
            [{"objectId": 10, "pruid": "35", "rings": [outer_shell, lake_hole, island_shell]}],
            wkid=3347,
        )
        decoded = collector.decode_esri_pbf_feature_collection(pbf)
        self.assertEqual(decoded["crs"], "EPSG:3347")
        self.assertFalse(decoded["exceededTransferLimit"])
        self.assertEqual(len(decoded["features"]), 1)
        feat = decoded["features"][0]
        self.assertEqual(feat["properties"]["PRUID"], "35")
        self.assertEqual(feat["properties"]["OBJECTID"], 10)
        # Verify exact delta reset per ring (within 1 mm scale precision)
        for orig_ring, dec_ring in zip([outer_shell, lake_hole, island_shell], feat["rings"]):
            self.assertEqual(len(orig_ring), len(dec_ring))
            for (ox, oy), (dx, dy) in zip(orig_ring, dec_ring):
                self.assertAlmostEqual(ox, dx, places=2)
                self.assertAlmostEqual(oy, dy, places=2)

        # Verify hole + island inside lake builds valid area: 10000^2 - 2000^2 + 500^2 = 96,250,000 m^2
        geom, vc = collector.build_shapely_from_esri_rings(feat["rings"])
        self.assertEqual(vc, 15)
        self.assertAlmostEqual(float(geom.area), 96_250_000.0, delta=100.0)

        # Error envelope in PBF response fails loudly
        with self.assertRaisesRegex(RuntimeError, "ArcGIS PBF endpoint returned error 500"):
            collector.decode_esri_pbf_feature_collection(b'{"error":{"code":500,"message":"boom"}}')

        # Missing FeatureResult fails loudly
        with self.assertRaisesRegex(RuntimeError, "missing FeatureResult"):
            collector.decode_esri_pbf_feature_collection(b"\x10\x01")

        # Corrupt coord count fails loudly
        bad_coords = _encode_esri_pbf_fc(
            [{"objectId": 1, "pruid": "35", "rings": [outer_shell]}],
            corrupt_coord_count=True,
        )
        with self.assertRaisesRegex(RuntimeError, "Corrupt Esri PBF geometry"):
            collector.decode_esri_pbf_feature_collection(bad_coords)

    def test_load_statcan_layer_national_pbf_success(self) -> None:
        all_features = [
            {"objectId": idx + 1, "pruid": pruid, "rings": [_make_cw_square_ring(4_000_000.0 + idx * 2000.0, 1_000_000.0)]}
            for idx, pruid in enumerate(sorted(collector.PRUID_TO_CODE.keys()))
        ]
        nat_pbf = _encode_esri_pbf_fc(all_features, wkid=3347)

        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*"):
            if "/MapServer?f=json" in url:
                return json.dumps(_make_mapserver_meta("2022-09-21", "3.1.0")).encode("utf-8"), {}
            if "?f=json" in url:
                return json.dumps(_make_service_meta(name="PR - lpr_000a21s_e", wkid=3347)).encode("utf-8"), {}
            if "where=1%3D1" in url and "f=pbf" in url:
                return nat_pbf, {"wire_bytes": str(len(nat_pbf) // 2)}
            raise AssertionError(f"Unexpected fallback call: {url}")

        with tempfile.TemporaryDirectory() as tmp:
            meta, geoms = collector.load_statcan_layer("digital_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=fake_get)
            self.assertEqual(meta["status"], "complete")
            self.assertEqual(meta["sourceFormat"], "arcgis_pbf_national")
            self.assertEqual(meta["fallbackEvents"], [])
            self.assertEqual(meta["publicationDate"], "2022-09-21")
            self.assertEqual(meta["documentVersion"], "3.1.0")
            self.assertEqual(len(meta["sourcesUsed"]), 1)
            self.assertEqual(meta["sourcesUsed"][0]["sha256"], collector._sha256_hex(nat_pbf))
            self.assertEqual(len(geoms), 13)
            collector.validate_statcan_layer_meta("digital_2021", meta)

    def test_national_pbf_500_falls_back_to_per_region_pbf_and_records_provenance(self) -> None:
        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*"):
            if "/MapServer?f=json" in url:
                return json.dumps(_make_mapserver_meta()).encode("utf-8"), {}
            if "?f=json" in url:
                return json.dumps(_make_service_meta(name="PR - lpr_000b21s_e", wkid=3347)).encode("utf-8"), {}
            if "where=1%3D1" in url and "f=pbf" in url:
                raise RuntimeError("ArcGIS error 500: Error performing query operation")
            if "f=pbf" in url:
                pruid = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)["where"][0].split("'")[1]
                payload = _encode_esri_pbf_fc(
                    [{"objectId": int(pruid), "pruid": pruid, "rings": [_make_cw_square_ring(4_000_000.0 + int(pruid) * 2000.0, 1_000_000.0)]}],
                    wkid=3347,
                )
                return payload, {"wire_bytes": str(len(payload))}
            raise AssertionError(f"Should not fall back to GeoJSON: {url}")

        with tempfile.TemporaryDirectory() as tmp:
            meta, geoms = collector.load_statcan_layer("cartographic_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=fake_get)
            self.assertEqual(meta["status"], "complete")
            self.assertEqual(meta["sourceFormat"], "arcgis_pbf_per_region")
            self.assertEqual(len(meta["fallbackEvents"]), 1)
            self.assertEqual(meta["fallbackEvents"][0]["stage"], "national_pbf_to_per_region_pbf")
            self.assertEqual(len(meta["sourcesUsed"]), 13)
            self.assertEqual(len(geoms), 13)
            collector.validate_statcan_layer_meta("cartographic_2021", meta)

    def test_per_region_pbf_failure_falls_back_to_geojson_for_single_province(self) -> None:
        def fake_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*"):
            if "/MapServer?f=json" in url:
                return json.dumps(_make_mapserver_meta()).encode("utf-8"), {}
            if "?f=json" in url:
                return json.dumps(_make_service_meta(name="PR - lpr_000b21s_e", wkid=3347)).encode("utf-8"), {}
            if "where=1%3D1" in url:
                raise RuntimeError("ArcGIS error 500: memory limit")
            pruid = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)["where"][0].split("'")[1]
            if "f=pbf" in url:
                if pruid == "35":
                    raise RuntimeError("HTTP 503 transient failure")
                payload = _encode_esri_pbf_fc(
                    [{"objectId": int(pruid), "pruid": pruid, "rings": [_make_cw_square_ring(4_000_000.0 + int(pruid) * 2000.0, 1_000_000.0)]}],
                    wkid=3347,
                )
                return payload, {"wire_bytes": str(len(payload))}
            return json.dumps({"type": "FeatureCollection", "features": [_make_square_feature(pruid, 1, object_id=35)]}).encode("utf-8"), {}

        with tempfile.TemporaryDirectory() as tmp:
            meta, geoms = collector.load_statcan_layer("cartographic_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=fake_get)
            self.assertEqual(meta["status"], "complete")
            self.assertEqual(meta["sourceFormat"], "mixed_arcgis_pbf_and_geojson")
            self.assertEqual(len(meta["fallbackEvents"]), 2)
            self.assertEqual(meta["regionStats"]["ON"]["sourceFormat"], "arcgis_geojson_per_region")
            self.assertEqual(meta["regionStats"]["ON"]["sourceCrs"], "EPSG:4326")
            self.assertEqual(meta["regionStats"]["QC"]["sourceFormat"], "arcgis_pbf_per_region")
            self.assertEqual(len(geoms), 13)
            collector.validate_statcan_layer_meta("cartographic_2021", meta)

    def test_invalid_crs_or_pruid_mismatch_in_pbf_fails_closed_without_fallback(self) -> None:
        all_features = [
            {"objectId": idx + 1, "pruid": pruid, "rings": [_make_cw_square_ring(4_000_000.0 + idx * 2000.0, 1_000_000.0)]}
            for idx, pruid in enumerate(sorted(collector.PRUID_TO_CODE.keys()))
        ]
        bad_crs_pbf = _encode_esri_pbf_fc(all_features, wkid=4326)

        def bad_nat_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*"):
            if "/MapServer?f=json" in url:
                return json.dumps(_make_mapserver_meta()).encode("utf-8"), {}
            if "?f=json" in url:
                return json.dumps(_make_service_meta(name="PR - lpr_000a21s_e", wkid=3347)).encode("utf-8"), {}
            if "where=1%3D1" in url:
                return bad_crs_pbf, {"wire_bytes": str(len(bad_crs_pbf))}
            raise AssertionError("Must NOT fall back after national PBF CRS integrity failure")

        with tempfile.TemporaryDirectory() as tmp:
            meta, geoms = collector.load_statcan_layer("digital_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=bad_nat_get)
            self.assertEqual(meta["status"], "error")
            self.assertEqual(geoms, {})
            self.assertEqual(meta["fallbackEvents"], [])
            with self.assertRaisesRegex(RuntimeError, "EPSG:4326"):
                collector.validate_statcan_layer_meta("digital_2021", meta)

        # Per-region PRUID mismatch must NOT fall back to GeoJSON
        def bad_reg_get(url: str, timeout: int = 180, retries: int = 3, accept: str = "*/*"):
            if "/MapServer?f=json" in url:
                return json.dumps(_make_mapserver_meta()).encode("utf-8"), {}
            if "?f=json" in url:
                return json.dumps(_make_service_meta(name="PR - lpr_000b21s_e", wkid=3347)).encode("utf-8"), {}
            if "where=1%3D1" in url:
                raise RuntimeError("ArcGIS error 500: too large")
            if "f=geojson" in url:
                raise AssertionError("Must NOT fall back to GeoJSON after PRUID mismatch")
            pruid = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)["where"][0].split("'")[1]
            wrong_pruid = "24" if pruid == "35" else pruid
            payload = _encode_esri_pbf_fc(
                [{"objectId": int(pruid), "pruid": wrong_pruid, "rings": [_make_cw_square_ring(4_000_000.0, 1_000_000.0)]}],
                wkid=3347,
            )
            return payload, {"wire_bytes": str(len(payload))}

        with tempfile.TemporaryDirectory() as tmp:
            meta, _geoms = collector.load_statcan_layer("cartographic_2021", Path(tmp), 0.0, self.to_3347, http_get_fn=bad_reg_get)
            self.assertEqual(meta["status"], "partial")
            self.assertEqual(meta["regionsMissing"], ["ON"])
            self.assertTrue(any("PRUID mismatch" in e for e in meta["errors"]))

    def test_tampered_cached_pbf_checksum_fails_closed(self) -> None:
        all_features = [
            {"objectId": idx + 1, "pruid": pruid, "rings": [_make_cw_square_ring(4_000_000.0 + idx * 2000.0, 1_000_000.0)]}
            for idx, pruid in enumerate(sorted(collector.PRUID_TO_CODE.keys()))
        ]
        pbf = _encode_esri_pbf_fc(all_features, wkid=3347)

        with tempfile.TemporaryDirectory() as tmp:
            cache_file = Path(tmp) / "national_all_13_3347.pbf"
            cache_file.write_bytes(pbf)
            cache_file.with_suffix(".meta.json").write_text(
                json.dumps({"url": "https://geo.statcan.gc.ca/x", "sha256": "0" * 64, "crs": "EPSG:3347", "fetchedAt": "2026-12-24T00:00:00Z"}),
                encoding="utf-8",
            )
            with self.assertRaisesRegex(RuntimeError, "checksum mismatch"):
                collector.fetch_statcan_national_pbf(
                    base_url="https://geo.statcan.gc.ca/x",
                    max_allowable_offset=0.0,
                    oid_field="OBJECTID",
                    cache_file=cache_file,
                )

    def test_validate_statcan_provenance_checksums_and_cross_layer_separation(self) -> None:
        valid_sha_a = "a" * 64
        valid_sha_b = "b" * 64
        all_13 = sorted(collector.PRUID_TO_CODE.values())

        carto = {
            **_make_complete_layer_meta("cartographic_2021"),
            "url": "https://geo.statcan.gc.ca/carto/MapServer/0",
            "combinedSha256": valid_sha_a,
            "sourcesUsed": [
                {
                    "url": "https://geo.statcan.gc.ca/carto/MapServer/0/query",
                    "format": "arcgis_pbf_national",
                    "crs": "EPSG:3347",
                    "sha256": valid_sha_a,
                    "regionCodes": all_13,
                }
            ],
        }
        digital = {
            **_make_complete_layer_meta("digital_2021"),
            "url": "https://geo.statcan.gc.ca/digital/MapServer/0",
            "combinedSha256": valid_sha_b,
            "sourcesUsed": [
                {
                    "url": "https://geo.statcan.gc.ca/digital/MapServer/0/query",
                    "format": "arcgis_pbf_national",
                    "crs": "EPSG:3347",
                    "sha256": valid_sha_b,
                    "regionCodes": all_13,
                }
            ],
        }
        collector.assert_complete_statcan_layers(carto, digital)

        # Invalid combinedSha256
        bad = {**carto, "combinedSha256": "not-a-sha"}
        with self.assertRaisesRegex(RuntimeError, "combinedSha256"):
            collector.validate_statcan_layer_meta("cartographic_2021", bad)

        # Non-HTTPS URL in sourcesUsed
        bad_url = {**carto, "sourcesUsed": [{**carto["sourcesUsed"][0], "url": "http://insecure.example/x"}]}
        with self.assertRaisesRegex(RuntimeError, "non-HTTPS"):
            collector.validate_statcan_layer_meta("cartographic_2021", bad_url)

        # Incomplete region coverage in sourcesUsed
        bad_cov = {**carto, "sourcesUsed": [{**carto["sourcesUsed"][0], "regionCodes": [c for c in all_13 if c != "NU"]}]}
        with self.assertRaisesRegex(RuntimeError, "NU"):
            collector.validate_statcan_layer_meta("cartographic_2021", bad_cov)

        # Cross-layer URL / combinedSha256 collision
        with self.assertRaisesRegex(RuntimeError, "must be distinct.*url"):
            collector.assert_complete_statcan_layers(carto, {**digital, "url": carto["url"]})
        with self.assertRaisesRegex(RuntimeError, "must be distinct.*combinedSha256"):
            collector.assert_complete_statcan_layers(carto, {**digital, "combinedSha256": carto["combinedSha256"]})


if __name__ == "__main__":
    unittest.main()
