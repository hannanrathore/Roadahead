import type { BoundingBox, DistanceUnit, GeoPoint } from '../types/roadahead';

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return EARTH_RADIUS_KM * c;
}

export function calculateBearingDeg(a: GeoPoint, b: GeoPoint): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
}

export function angularDifferenceDeg(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

export interface RoutePolylineIndex {
  points: GeoPoint[];
  cumulativeKm: number[];
  segmentKm: number[];
  totalPolylineKm: number;
  authoritativeTotalKm: number;
  distanceScale: number;
  bounds: BoundingBox;
}

export interface IndexedRouteProjection {
  distanceOffRouteKm: number;
  polylineProgressKm: number;
  scaledRouteProgressKm: number;
  routeBearingDeg: number | null;
}

function projectOntoSegment(
  point: GeoPoint,
  start: GeoPoint,
  end: GeoPoint
): { distKm: number; t: number } {
  const cosLat = Math.max(0.15, Math.cos(toRad((start.lat + end.lat) / 2)));
  const ax = start.lng * cosLat;
  const ay = start.lat;
  const bx = end.lng * cosLat;
  const by = end.lat;
  const px = point.lng * cosLat;
  const py = point.lat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  }

  const projPoint: GeoPoint = {
    lat: start.lat + t * (end.lat - start.lat),
    lng: start.lng + t * (end.lng - start.lng),
  };
  return {
    distKm: haversineDistanceKm(point, projPoint),
    t,
  };
}

export function buildRoutePolylineIndex(
  routePoints: GeoPoint[],
  authoritativeDistanceKm?: number
): RoutePolylineIndex {
  const n = routePoints.length;
  const cumulativeKm = new Array<number>(Math.max(1, n)).fill(0);
  const segmentKm = new Array<number>(Math.max(0, n - 1)).fill(0);

  let south = 90;
  let north = -90;
  let west = 180;
  let east = -180;

  let acc = 0;
  for (let i = 0; i < n; i++) {
    const pt = routePoints[i];
    if (pt.lat < south) south = pt.lat;
    if (pt.lat > north) north = pt.lat;
    if (pt.lng < west) west = pt.lng;
    if (pt.lng > east) east = pt.lng;

    if (i > 0) {
      const len = haversineDistanceKm(routePoints[i - 1], pt);
      segmentKm[i - 1] = len;
      acc += len;
      cumulativeKm[i] = acc;
    }
  }

  const totalPolylineKm = acc;
  const authoritativeTotalKm =
    authoritativeDistanceKm !== undefined &&
    Number.isFinite(authoritativeDistanceKm) &&
    authoritativeDistanceKm > 0
      ? authoritativeDistanceKm
      : totalPolylineKm;
  const distanceScale =
    totalPolylineKm > 0 && authoritativeTotalKm > 0
      ? authoritativeTotalKm / totalPolylineKm
      : 1;

  return {
    points: routePoints,
    cumulativeKm,
    segmentKm,
    totalPolylineKm,
    authoritativeTotalKm,
    distanceScale,
    bounds:
      n > 0
        ? { south, west, north, east }
        : { south: 0, west: 0, north: 0, east: 0 },
  };
}

export function isPointNearBounds(
  point: GeoPoint,
  bounds: BoundingBox,
  radiusKm: number
): boolean {
  const latPad = radiusKm / 110.5 + 0.02;
  const midLat = (bounds.south + bounds.north) / 2;
  const cosLat = Math.max(0.2, Math.cos(toRad(midLat)));
  const lngPad = radiusKm / (111.32 * cosLat) + 0.02;
  return (
    point.lat >= bounds.south - latPad &&
    point.lat <= bounds.north + latPad &&
    point.lng >= bounds.west - lngPad &&
    point.lng <= bounds.east + lngPad
  );
}

export function projectPointOntoIndexedRoute(
  point: GeoPoint,
  index: RoutePolylineIndex
): IndexedRouteProjection {
  const pts = index.points;
  if (pts.length === 0) {
    return {
      distanceOffRouteKm: Infinity,
      polylineProgressKm: 0,
      scaledRouteProgressKm: 0,
      routeBearingDeg: null,
    };
  }
  if (pts.length === 1) {
    return {
      distanceOffRouteKm: haversineDistanceKm(point, pts[0]),
      polylineProgressKm: 0,
      scaledRouteProgressKm: 0,
      routeBearingDeg: null,
    };
  }

  let bestOffRouteKm = Infinity;
  let bestPolylineKm = 0;
  let bestSegIdx = 0;

  const segCount = pts.length - 1;
  if (segCount <= 500) {
    for (let i = 0; i < segCount; i++) {
      const { distKm, t } = projectOntoSegment(point, pts[i], pts[i + 1]);
      if (distKm < bestOffRouteKm) {
        bestOffRouteKm = distKm;
        bestPolylineKm = index.cumulativeKm[i] + t * index.segmentKm[i];
        bestSegIdx = i;
      }
    }
  } else {
    // Coarse pass to find candidate regions along long OSRM polylines without skipping curvature
    const stride = Math.ceil(segCount / 250);
    const coarseDistances: Array<{ idx: number; dist: number }> = [];
    let minCoarse = Infinity;
    for (let i = 0; i < segCount; i += stride) {
      const endIdx = Math.min(segCount, i + stride);
      const { distKm } = projectOntoSegment(point, pts[i], pts[endIdx]);
      coarseDistances.push({ idx: i, dist: distKm });
      if (distKm < minCoarse) minCoarse = distKm;
    }

    // Refine exact vertex-to-vertex segments in any window within minCoarse + chord allowance
    const slackKm = Math.max(8, minCoarse * 0.4 + 6);
    for (const c of coarseDistances) {
      if (c.dist > minCoarse + slackKm) continue;
      const from = Math.max(0, c.idx - stride);
      const to = Math.min(segCount - 1, c.idx + stride * 2);
      for (let i = from; i <= to; i++) {
        const { distKm, t } = projectOntoSegment(point, pts[i], pts[i + 1]);
        if (distKm < bestOffRouteKm) {
          bestOffRouteKm = distKm;
          bestPolylineKm = index.cumulativeKm[i] + t * index.segmentKm[i];
          bestSegIdx = i;
        }
      }
    }
  }

  // Smooth local route bearing across a small span around bestSegIdx so micro-jogs don't skew heading
  const backIdx = Math.max(0, bestSegIdx - 2);
  const fwdIdx = Math.min(pts.length - 1, bestSegIdx + 3);
  const routeBearingDeg =
    fwdIdx > backIdx ? calculateBearingDeg(pts[backIdx], pts[fwdIdx]) : null;

  const scaledRouteProgressKm = Math.max(
    0,
    Math.min(index.authoritativeTotalKm, bestPolylineKm * index.distanceScale)
  );

  return {
    distanceOffRouteKm: bestOffRouteKm,
    polylineProgressKm: bestPolylineKm,
    scaledRouteProgressKm,
    routeBearingDeg,
  };
}

/**
 * Computes approximate perpendicular distance from a point to a route polyline
 * and the cumulative distance along the route where the closest projection falls.
 */
export function projectPointOntoRoute(
  point: GeoPoint,
  routePoints: GeoPoint[]
): { distanceOffRouteKm: number; routeProgressKm: number } {
  const idx = buildRoutePolylineIndex(routePoints);
  const proj = projectPointOntoIndexedRoute(point, idx);
  return {
    distanceOffRouteKm: proj.distanceOffRouteKm,
    routeProgressKm: proj.polylineProgressKm,
  };
}

export function computeBoundingBox(
  points: GeoPoint[],
  paddingDeg = 0.08
): { south: number; west: number; north: number; east: number } {
  let south = 90;
  let north = -90;
  let west = 180;
  let east = -180;

  for (const pt of points) {
    if (pt.lat < south) south = pt.lat;
    if (pt.lat > north) north = pt.lat;
    if (pt.lng < west) west = pt.lng;
    if (pt.lng > east) east = pt.lng;
  }

  return {
    south: Math.max(-85, south - paddingDeg),
    west: Math.max(-179, west - paddingDeg),
    north: Math.min(85, north + paddingDeg),
    east: Math.min(179, east + paddingDeg),
  };
}

export function formatDistance(km: number, unit: DistanceUnit): string {
  if (!Number.isFinite(km)) return '—';
  if (unit === 'mi') {
    const miles = km * 0.621371;
    if (miles < 0.2) {
      return `${Math.round(miles * 5280)} ft`;
    }
    return miles < 10 ? `${miles.toFixed(1)} mi` : `${Math.round(miles)} mi`;
  }
  if (km < 1) {
    return `${Math.round(km * 1000)} m`;
  }
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

export function formatDuration(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return '—';
  const rounded = Math.round(totalMinutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins} min`;
  if (mins === 0) return `${hours} hr`;
  return `${hours} hr ${mins} min`;
}

/**
 * Checks whether a coordinate falls within Canada's broad geographic bounding box.
 */
export function isPointInCanada(point: GeoPoint): boolean {
  return (
    point.lat >= 41.6 &&
    point.lat <= 83.2 &&
    point.lng >= -141.1 &&
    point.lng <= -52.5
  );
}

export const MAX_SCAN_LAT_SPAN_DEG = 0.85;
export const MAX_SCAN_LNG_SPAN_DEG = 1.35;

export function clampBoundingBox(bounds: BoundingBox): BoundingBox {
  return {
    south: Math.max(-85, Math.min(85, bounds.south)),
    west: Math.max(-179.9, Math.min(179.9, bounds.west)),
    north: Math.max(-85, Math.min(85, bounds.north)),
    east: Math.max(-179.9, Math.min(179.9, bounds.east)),
  };
}

export function boundingBoxCenter(bounds: BoundingBox): GeoPoint {
  return {
    lat: (bounds.south + bounds.north) / 2,
    lng: (bounds.west + bounds.east) / 2,
  };
}

export function buildLocalViewportBounds(
  center: GeoPoint,
  latHalfSpanDeg = 0.06,
  lngHalfSpanDeg = 0.1
): BoundingBox {
  return clampBoundingBox({
    south: center.lat - latHalfSpanDeg,
    west: center.lng - lngHalfSpanDeg,
    north: center.lat + latHalfSpanDeg,
    east: center.lng + lngHalfSpanDeg,
  });
}

export function isBoundingBoxScannable(bounds: BoundingBox): {
  ok: boolean;
  latSpanDeg: number;
  lngSpanDeg: number;
  approxWidthKm: number;
  approxHeightKm: number;
} {
  const latSpanDeg = Math.max(0, bounds.north - bounds.south);
  const lngSpanDeg = Math.max(0, bounds.east - bounds.west);
  const midLat = (bounds.south + bounds.north) / 2;
  const approxHeightKm = Math.round(latSpanDeg * 111);
  const approxWidthKm = Math.round(lngSpanDeg * 111 * Math.max(0.2, Math.cos(toRad(midLat))));
  const ok =
    latSpanDeg > 0 &&
    lngSpanDeg > 0 &&
    latSpanDeg <= MAX_SCAN_LAT_SPAN_DEG &&
    lngSpanDeg <= MAX_SCAN_LNG_SPAN_DEG;

  return { ok, latSpanDeg, lngSpanDeg, approxWidthKm, approxHeightKm };
}
