import type { BoundingBox, ProvinceTerritoryCode } from '../types/roadahead';

/**
 * Single authoritative coordinate tolerance (in degrees) shared by both the
 * regional dataset pipeline (normalization + archive validation) and the
 * frontend offline dataset installer.
 *
 * Why 0.25° (~27.8 km latitude):
 * - Preserves genuine coastal/offshore Canadian territory slightly outside
 *   tight rectangular boxes (e.g., St. Paul Island NWA, NS at +0.162° N) and
 *   immediate cross-border highway stops (e.g., Border City Lodge, YT at
 *   -0.058° W of 141°W).
 * - Rejects distant offshore points outside Canada (e.g., NB open-ocean
 *   node osm-node-14240648001 at 0.272° S of NB box) and neighbouring-region
 *   polygons pulled in by Geofabrik extract buffers (e.g., NT/SK relation
 *   osm-relation-12335581 at 0.262° S of 60°N).
 * - Flat degree tolerance on both axes avoids inflating east/west allowance
 *   to ~0.5° (~28+ km) at high northern latitudes along meridian borders.
 */
export const REGION_BOUNDS_TOLERANCE_DEG = 0.25;

/**
 * Authoritative rectangular bounds for all 13 Canadian provinces & territories,
 * shared by both frontend region metadata and the OSM regional dataset pipeline.
 */
export const REGIONAL_DATASET_BOUNDS: Record<ProvinceTerritoryCode, BoundingBox> = {
  AB: { south: 48.99, west: -120.0, north: 60.0, east: -110.0 },
  BC: { south: 48.22, west: -139.06, north: 60.0, east: -114.03 },
  MB: { south: 48.99, west: -102.01, north: 60.0, east: -88.98 },
  NB: { south: 44.56, west: -69.06, north: 48.07, east: -63.77 },
  NL: { south: 46.55, west: -67.81, north: 60.38, east: -52.61 },
  NT: { south: 60.0, west: -136.47, north: 78.76, east: -102.0 },
  NS: { south: 43.38, west: -66.39, north: 47.04, east: -59.68 },
  NU: { south: 51.68, west: -120.7, north: 83.14, east: -61.0 },
  ON: { south: 41.67, west: -95.16, north: 56.86, east: -74.32 },
  PE: { south: 45.94, west: -64.42, north: 47.06, east: -61.96 },
  QC: { south: 44.99, west: -79.77, north: 62.58, east: -57.1 },
  SK: { south: 48.99, west: -110.01, north: 60.0, east: -101.36 },
  YT: { south: 60.0, west: -141.0, north: 69.65, east: -123.8 },
};

export interface CoordinateBoundsCheckResult {
  valid: boolean;
  insideStrictBounds: boolean;
  dLatDeg: number;
  dLngDeg: number;
  maxOffsetDeg: number;
  reason?: string;
}

export function getRegionDatasetBounds(regionCode: ProvinceTerritoryCode): BoundingBox {
  return REGIONAL_DATASET_BOUNDS[regionCode];
}

export function checkCoordinateWithinRegionBounds(
  lat: number,
  lng: number,
  bounds: BoundingBox,
  toleranceDeg = REGION_BOUNDS_TOLERANCE_DEG
): CoordinateBoundsCheckResult {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return {
      valid: false,
      insideStrictBounds: false,
      dLatDeg: Number.POSITIVE_INFINITY,
      dLngDeg: Number.POSITIVE_INFINITY,
      maxOffsetDeg: Number.POSITIVE_INFINITY,
      reason: `Invalid coordinates (${String(lat)}, ${String(lng)})`,
    };
  }

  const dLatDeg =
    lat < bounds.south ? bounds.south - lat : lat > bounds.north ? lat - bounds.north : 0;
  const dLngDeg =
    lng < bounds.west ? bounds.west - lng : lng > bounds.east ? lng - bounds.east : 0;
  const maxOffsetDeg = Math.max(dLatDeg, dLngDeg);
  const insideStrictBounds = maxOffsetDeg === 0;
  const valid = dLatDeg <= toleranceDeg && dLngDeg <= toleranceDeg;

  if (!valid) {
    return {
      valid: false,
      insideStrictBounds: false,
      dLatDeg,
      dLngDeg,
      maxOffsetDeg,
      reason: `Coordinates (${lat}, ${lng}) lie ${maxOffsetDeg.toFixed(4)}° outside regional bounds (max tolerance ${toleranceDeg}°)`,
    };
  }

  if (!insideStrictBounds) {
    return {
      valid: true,
      insideStrictBounds: false,
      dLatDeg,
      dLngDeg,
      maxOffsetDeg,
      reason: `Near-border/offshore coordinate (${lat}, ${lng}) is ${maxOffsetDeg.toFixed(4)}° outside strict box (within ${toleranceDeg}° tolerance)`,
    };
  }

  return {
    valid: true,
    insideStrictBounds: true,
    dLatDeg: 0,
    dLngDeg: 0,
    maxOffsetDeg: 0,
  };
}

export function isWithinRegionBounds(
  lat: number,
  lng: number,
  bounds: BoundingBox,
  toleranceDeg = REGION_BOUNDS_TOLERANCE_DEG
): boolean {
  return checkCoordinateWithinRegionBounds(lat, lng, bounds, toleranceDeg).valid;
}
