import fs from 'node:fs';
import readline from 'node:readline';
import type {
  AmenityAvailability,
  AmenityBreakdown,
  FacilityAccessType,
  FacilityFeeStatus,
  FacilitySeasonalStatus,
  GeoPoint,
  HighwayExitNode,
  HighwayServiceLocation,
  ProvinceTerritoryCode,
  RegionalDatasetPack,
  ServiceCategory,
} from '../../src/types/roadahead.ts';
import {
  OSM_ATTRIBUTION,
  OSM_DERIVED_NOTICE,
  OSM_ODBL_LICENSE,
  REGIONAL_SOURCE_BY_CODE,
} from '../config/regions.ts';
import { checkCoordinateWithinRegionBounds } from './validatePack.ts';
import { deduplicateConservativeLocations } from '../../src/services/stopDeduplication.ts';

export type OsmElementType = 'node' | 'way' | 'relation';

export interface NodeHighwayRefEntry {
  highwayRef: string | null;
  highwayName: string | null;
  candidateRefs: string[];
  source: 'osm_way_relation';
}

export type NodeHighwayRefIndex = Map<number, NodeHighwayRefEntry>;

export interface GeoJsonFeatureInput {
  id?: string | number;
  geometry?: {
    type?: string;
    coordinates?: unknown;
  } | null;
  properties?: Record<string, unknown> | null;
}

export interface NormalizationSummary {
  pack: RegionalDatasetPack;
  recordsByCategory: Record<ServiceCategory | 'motorway_junction', number>;
  skippedUntaggedCount: number;
  skippedUnsupportedCount: number;
  skippedInvalidGeometryCount: number;
  skippedOutOfBoundsCount?: number;
  excludedOutOfBoundsSamples?: Array<{
    id: string;
    category: ServiceCategory | 'motorway_junction';
    lat: number;
    lng: number;
    reason: string;
  }>;
  deduplicatedCount?: number;
}

function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function ringCentroid(ring: unknown): GeoPoint | null {
  if (!Array.isArray(ring) || ring.length === 0) return null;

  const pts: Array<[number, number]> = [];
  for (const coord of ring) {
    if (
      Array.isArray(coord) &&
      coord.length >= 2 &&
      typeof coord[0] === 'number' &&
      typeof coord[1] === 'number' &&
      isValidLatLng(coord[1], coord[0])
    ) {
      pts.push([coord[0], coord[1]]);
    }
  }
  if (pts.length === 0) return null;

  // Shoelace area centroid for closed polygons
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    const cross = x0 * y1 - x1 * y0;
    twiceArea += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }

  if (Math.abs(twiceArea) > 1e-12) {
    const lng = cx / (3 * twiceArea);
    const lat = cy / (3 * twiceArea);
    if (isValidLatLng(lat, lng)) {
      return { lat: roundCoord(lat), lng: roundCoord(lng) };
    }
  }

  // Fallback to arithmetic mean for degenerate/collinear rings
  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of pts) {
    sumLng += lng;
    sumLat += lat;
  }
  return {
    lat: roundCoord(sumLat / pts.length),
    lng: roundCoord(sumLng / pts.length),
  };
}

function lineMidpoint(coords: unknown): GeoPoint | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;
  const pts: Array<[number, number]> = [];
  for (const coord of coords) {
    if (
      Array.isArray(coord) &&
      coord.length >= 2 &&
      typeof coord[0] === 'number' &&
      typeof coord[1] === 'number' &&
      isValidLatLng(coord[1], coord[0])
    ) {
      pts.push([coord[0], coord[1]]);
    }
  }
  if (pts.length === 0) return null;
  if (pts.length === 1) {
    return { lat: roundCoord(pts[0][1]), lng: roundCoord(pts[0][0]) };
  }

  // Calculate cumulative Euclidean arc length in degrees to find true geometric midpoint
  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy);
    segLengths.push(len);
    totalLen += len;
  }

  if (totalLen === 0) {
    return { lat: roundCoord(pts[0][1]), lng: roundCoord(pts[0][0]) };
  }

  const half = totalLen / 2;
  let acc = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const len = segLengths[i];
    if (acc + len >= half && len > 0) {
      const ratio = (half - acc) / len;
      const lng = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * ratio;
      const lat = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * ratio;
      return { lat: roundCoord(lat), lng: roundCoord(lng) };
    }
    acc += len;
  }

  const last = pts[pts.length - 1];
  return { lat: roundCoord(last[1]), lng: roundCoord(last[0]) };
}

function bboxAreaOfRing(ring: unknown): number {
  if (!Array.isArray(ring) || ring.length === 0) return 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of ring) {
    if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
      if (c[0] < minX) minX = c[0];
      if (c[0] > maxX) maxX = c[0];
      if (c[1] < minY) minY = c[1];
      if (c[1] > maxY) maxY = c[1];
    }
  }
  if (!Number.isFinite(minX)) return 0;
  return (maxX - minX) * (maxY - minY);
}

export function extractRepresentativeCoordinates(
  geometry: GeoJsonFeatureInput['geometry']
): GeoPoint | null {
  if (!geometry || !geometry.type) return null;

  switch (geometry.type) {
    case 'Point': {
      const c = geometry.coordinates;
      if (
        Array.isArray(c) &&
        c.length >= 2 &&
        typeof c[0] === 'number' &&
        typeof c[1] === 'number' &&
        isValidLatLng(c[1], c[0])
      ) {
        return { lat: roundCoord(c[1]), lng: roundCoord(c[0]) };
      }
      return null;
    }
    case 'Polygon': {
      const rings = geometry.coordinates;
      if (!Array.isArray(rings) || rings.length === 0) return null;
      return ringCentroid(rings[0]);
    }
    case 'MultiPolygon': {
      const polys = geometry.coordinates;
      if (!Array.isArray(polys) || polys.length === 0) return null;
      let bestRing: unknown = null;
      let bestArea = -1;
      for (const poly of polys) {
        if (Array.isArray(poly) && poly.length > 0) {
          const area = bboxAreaOfRing(poly[0]);
          if (area >= bestArea) {
            bestArea = area;
            bestRing = poly[0];
          }
        }
      }
      return bestRing ? ringCentroid(bestRing) : null;
    }
    case 'LineString':
      return lineMidpoint(geometry.coordinates);
    case 'MultiLineString': {
      const lines = geometry.coordinates;
      if (!Array.isArray(lines) || lines.length === 0) return null;
      let bestLine = lines[0];
      let bestLen = -1;
      for (const line of lines) {
        if (Array.isArray(line) && line.length > bestLen) {
          bestLen = line.length;
          bestLine = line;
        }
      }
      return lineMidpoint(bestLine);
    }
    default:
      return null;
  }
}

export function extractOsmIdentity(feature: GeoJsonFeatureInput): {
  osmElementType: OsmElementType;
  osmElementId: number;
  osmTags: Record<string, string>;
} | null {
  const props = feature.properties ?? {};
  let rawType = typeof props['@type'] === 'string' ? props['@type'] : null;
  let rawId =
    typeof props['@id'] === 'number'
      ? props['@id']
      : typeof props['@id'] === 'string'
      ? Number(props['@id'])
      : null;

  if ((!rawType || !rawId) && typeof feature.id === 'string') {
    const match = feature.id.match(/^(node|way|relation)\/(\d+)$/);
    if (match) {
      rawType = match[1];
      rawId = Number(match[2]);
    }
  }

  if (
    (rawType !== 'node' && rawType !== 'way' && rawType !== 'relation') ||
    typeof rawId !== 'number' ||
    !Number.isInteger(rawId) ||
    rawId <= 0
  ) {
    return null;
  }

  const osmTags: Record<string, string> = {};
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('@')) continue;
    if (v === undefined || v === null) continue;
    osmTags[k] = typeof v === 'string' ? v : String(v);
  }

  return {
    osmElementType: rawType,
    osmElementId: rawId,
    osmTags,
  };
}

function tagToAvailability(val?: string): AmenityAvailability {
  if (!val) return 'unavailable';
  const normalized = val.trim().toLowerCase();
  if (['yes', 'true', '1', 'designated', 'permissive', 'customers', 'public', 'limited', 'only'].includes(normalized)) {
    return 'available';
  }
  if (['no', 'false', '0', 'private'].includes(normalized)) {
    return 'not_available';
  }
  return 'unavailable';
}

function isTruckParkingTags(tags: Record<string, string>): boolean {
  if (tags.amenity !== 'parking') return false;
  const hgv = (tags.hgv || '').trim().toLowerCase();
  const parkingHgv = (tags['parking:hgv'] || '').trim().toLowerCase();
  const truckParking = (tags.truck_parking || '').trim().toLowerCase();
  const capacityHgv = (tags['capacity:hgv'] || '').trim();

  if (['yes', 'designated', 'only', 'permissive'].includes(hgv)) return true;
  if (parkingHgv && !['no', 'false', '0'].includes(parkingHgv)) return true;
  if (truckParking && !['no', 'false', '0'].includes(truckParking)) return true;
  if (capacityHgv && Number(capacityHgv) > 0) return true;
  return false;
}

export function classifyOsmTags(tags: Record<string, string>): ServiceCategory | 'motorway_junction' | null {
  // Preserve all existing highway service & junction classifications at highest priority
  if (tags.highway === 'motorway_junction') {
    return 'motorway_junction';
  }
  if (tags.highway === 'rest_area' || tags.highway === 'services') {
    return 'rest_area';
  }
  if (tags.amenity === 'charging_station') {
    return 'ev_charging';
  }
  if (tags.amenity === 'toilets') {
    return 'washroom';
  }
  if (tags.tourism === 'hotel' || tags.tourism === 'motel') {
    return 'hotel';
  }
  if (tags.amenity === 'fuel') {
    if (
      tags.hgv === 'yes' ||
      tags.hgv === 'designated' ||
      tags['fuel:HGV_diesel'] === 'yes' ||
      tags.truck_stop === 'yes'
    ) {
      return 'truck_stop';
    }
    return 'fuel';
  }
  if (isTruckParkingTags(tags)) {
    return 'truck_stop';
  }
  if (tags.amenity === 'restaurant' || tags.amenity === 'fast_food' || tags.amenity === 'cafe') {
    return 'restaurant';
  }

  // Phase 6 practical roadside facilities
  if (tags.amenity === 'drinking_water') {
    return 'drinking_water';
  }
  if (tags.man_made === 'water_tap') {
    const dw = (tags.drinking_water || '').trim().toLowerCase();
    if (dw !== 'no' && dw !== 'false' && dw !== '0' && dw !== 'unpotable' && dw !== 'not_potable') {
      return 'drinking_water';
    }
    return null;
  }
  if (tags.amenity === 'shower') {
    return 'shower';
  }

  // Phase 6 outdoor & scenic stops (more specific tags before broad parks)
  if (tags.tourism === 'camp_site' || tags.tourism === 'caravan_site') {
    return 'campsite';
  }
  if (tags.tourism === 'viewpoint') {
    return 'viewpoint';
  }
  if (tags.tourism === 'picnic_site') {
    return 'picnic_site';
  }
  if (tags.amenity === 'shelter' && tags.shelter_type === 'picnic_shelter') {
    return 'picnic_site';
  }
  if (tags.leisure === 'picnic_table') {
    return 'picnic_site';
  }
  if (tags.natural === 'beach' || tags.leisure === 'beach_resort') {
    const isUnverifiedRaisedBeach =
      tags.natural === 'beach' &&
      tags.leisure !== 'beach_resort' &&
      !tags.name &&
      !tags['name:en'] &&
      !tags['name:fr'] &&
      /raised_beach|could be dunes/i.test(tags.fixme || '') &&
      !tags.lifeguard &&
      !tags.supervised &&
      !tags.toilets &&
      !tags.shower &&
      !tags.picnic_table &&
      !tags.access;
    if (isUnverifiedRaisedBeach) {
      return null;
    }
    return 'beach';
  }
  if (tags.tourism === 'attraction') {
    return 'attraction';
  }
  if (tags.leisure === 'playground') {
    return 'playground';
  }
  if (
    tags.leisure === 'park' ||
    tags.leisure === 'nature_reserve' ||
    tags.boundary === 'national_park'
  ) {
    return 'park';
  }
  return null;
}

export function resolveSubcategory(category: ServiceCategory, tags: Record<string, string>): string | null {
  switch (category) {
    case 'fuel':
      return 'fuel';
    case 'truck_stop':
      return tags.amenity === 'parking' ? 'truck_parking' : 'truck_stop';
    case 'ev_charging':
      return 'ev_charging';
    case 'rest_area':
      return tags.highway === 'services' ? 'service_plaza' : 'rest_area';
    case 'washroom':
      return 'public_toilets';
    case 'restaurant':
      return tags.amenity === 'fast_food'
        ? 'fast_food'
        : tags.amenity === 'cafe'
        ? 'cafe'
        : 'restaurant';
    case 'hotel':
      return tags.tourism === 'motel' ? 'motel' : 'hotel';
    case 'drinking_water':
      return tags.man_made === 'water_tap' && tags.amenity !== 'drinking_water'
        ? 'water_tap'
        : 'drinking_water';
    case 'shower':
      return 'public_shower';
    case 'picnic_site':
      if (tags.tourism === 'picnic_site') return 'picnic_site';
      if (tags.amenity === 'shelter' && tags.shelter_type === 'picnic_shelter') {
        return 'picnic_shelter';
      }
      return 'picnic_table';
    case 'beach':
      return tags.leisure === 'beach_resort' ? 'beach_resort' : 'beach';
    case 'park':
      if (tags.boundary === 'national_park') return 'national_park';
      if (tags.leisure === 'nature_reserve') return 'nature_reserve';
      return 'park';
    case 'viewpoint':
      return 'viewpoint';
    case 'attraction':
      return 'attraction';
    case 'campsite':
      return tags.tourism === 'caravan_site' ? 'caravan_site' : 'camp_site';
    case 'playground':
      return 'playground';
  }
}

export function extractAccessInfo(tags: Record<string, string>): {
  accessType: FacilityAccessType;
  accessRaw: string | null;
} {
  const raw = (tags.access || tags['toilets:access'] || tags['foot'] || '').trim();
  if (!raw) return { accessType: 'unknown', accessRaw: null };
  const normalized = raw.toLowerCase();

  if (['yes', 'public', 'permissive', 'designated'].includes(normalized)) {
    return { accessType: 'public', accessRaw: raw };
  }
  if (normalized === 'customers' || normalized === 'customer') {
    return { accessType: 'customers', accessRaw: raw };
  }
  if (['private', 'residents', 'employees', 'staff', 'students'].includes(normalized)) {
    return { accessType: 'private', accessRaw: raw };
  }
  if (
    ['no', 'military', 'permit', 'forestry', 'agricultural', 'restricted', 'members', 'key', 'discouraged'].includes(
      normalized
    )
  ) {
    return { accessType: 'restricted', accessRaw: raw };
  }
  return { accessType: 'unknown', accessRaw: raw };
}

export function extractFeeInfo(tags: Record<string, string>): {
  feeStatus: FacilityFeeStatus;
  feeRaw: string | null;
} {
  const feeTag = (tags.fee || '').trim();
  const chargeTag = (tags.charge || '').trim();
  const raw = feeTag || chargeTag;
  if (!raw) return { feeStatus: 'unknown', feeRaw: null };

  const normFee = feeTag.toLowerCase();
  if (['no', 'false', '0', 'free'].includes(normFee)) {
    return { feeStatus: 'free', feeRaw: feeTag };
  }
  if (
    ['yes', 'true', '1', 'paid', 'customers', 'donation', 'interval', 'per_hour', 'per_day'].includes(
      normFee
    )
  ) {
    return { feeStatus: 'paid', feeRaw: raw };
  }

  if (chargeTag) {
    const cleaned = chargeTag.toLowerCase();
    if (/^0(\.0+)?\b|free/.test(cleaned)) {
      return { feeStatus: 'free', feeRaw: chargeTag };
    }
    return { feeStatus: 'paid', feeRaw: chargeTag };
  }

  return { feeStatus: 'unknown', feeRaw: raw };
}

const SEASONAL_MONTH_RANGE_RE =
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*[-–]\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;

export function extractSeasonalInfo(tags: Record<string, string>): {
  seasonalStatus: FacilitySeasonalStatus;
  seasonalRaw: string | null;
} {
  const seasonalTag = (tags.seasonal || '').trim();
  if (seasonalTag) {
    const norm = seasonalTag.toLowerCase();
    if (norm === 'no' || norm === 'year_round' || norm === 'all_year') {
      return { seasonalStatus: 'year_round', seasonalRaw: seasonalTag };
    }
    if (
      [
        'yes',
        'summer',
        'spring',
        'autumn',
        'fall',
        'winter',
        'dry_season',
        'wet_season',
      ].includes(norm) ||
      SEASONAL_MONTH_RANGE_RE.test(seasonalTag)
    ) {
      return { seasonalStatus: 'seasonal', seasonalRaw: seasonalTag };
    }
    return { seasonalStatus: 'seasonal', seasonalRaw: seasonalTag };
  }

  const hours = (tags.opening_hours || '').trim();
  if (hours) {
    if (SEASONAL_MONTH_RANGE_RE.test(hours)) {
      return { seasonalStatus: 'seasonal', seasonalRaw: hours };
    }
    if (hours === '24/7') {
      return { seasonalStatus: 'year_round', seasonalRaw: hours };
    }
  }

  return { seasonalStatus: 'unknown', seasonalRaw: null };
}

function resolveDisplayName(category: ServiceCategory, tags: Record<string, string>): string {
  if (tags.name) return tags.name;
  if (tags.brand) return tags.brand;
  if (tags.operator) return tags.operator;
  switch (category) {
    case 'fuel':
      return 'Fuel Station';
    case 'truck_stop':
      return tags.amenity === 'parking' ? 'Truck Parking Area' : 'Truck Stop & Fuel';
    case 'ev_charging':
      return 'EV Charging Station';
    case 'rest_area':
      return tags.highway === 'services' ? 'Highway Service Plaza' : 'Highway Rest Area';
    case 'washroom':
      return 'Public Washroom';
    case 'restaurant':
      return tags.amenity === 'fast_food'
        ? 'Quick-Service Food'
        : tags.amenity === 'cafe'
        ? 'Highway Café'
        : 'Restaurant';
    case 'hotel':
      return tags.tourism === 'motel' ? 'Highway Motel' : 'Hotel / Lodging';
    case 'drinking_water':
      return tags.man_made === 'water_tap' && tags.amenity !== 'drinking_water'
        ? 'Water Tap'
        : 'Drinking Water';
    case 'shower':
      return 'Public Shower';
    case 'picnic_site':
      if (tags.tourism === 'picnic_site') return 'Picnic Site';
      if (tags.amenity === 'shelter' && tags.shelter_type === 'picnic_shelter') {
        return 'Picnic Shelter';
      }
      return 'Picnic Table';
    case 'beach':
      return tags.leisure === 'beach_resort' ? 'Beach Resort' : 'Beach';
    case 'park':
      if (tags.boundary === 'national_park') return 'National Park';
      if (tags.leisure === 'nature_reserve') return 'Nature Reserve';
      return 'Park';
    case 'viewpoint':
      return 'Scenic Viewpoint';
    case 'attraction':
      return 'Tourist Attraction';
    case 'campsite':
      return tags.tourism === 'caravan_site' ? 'RV / Caravan Site' : 'Campsite';
    case 'playground':
      return 'Playground';
  }
}

function buildAmenities(
  category: ServiceCategory,
  tags: Record<string, string>
): {
  amenities: AmenityBreakdown;
  confirmedAttributes: string[];
  inferredAttributes: string[];
} {
  const confirmed: string[] = [];
  const inferred: string[] = [];

  const track = (
    key: string,
    explicitTagPresent: boolean,
    value: AmenityAvailability,
    categoryInferred = false
  ) => {
    if (explicitTagPresent && value !== 'unavailable') {
      confirmed.push(key);
    } else if (categoryInferred && value === 'available') {
      inferred.push(key);
    }
    return value;
  };

  const hasToiletsTag = Boolean(tags.toilets);
  const washrooms = track(
    'washrooms',
    hasToiletsTag || category === 'washroom',
    category === 'washroom' ? 'available' : tagToAvailability(tags.toilets)
  );

  const isTruckParkingOnly = category === 'truck_stop' && tags.amenity === 'parking';
  const hasFuelTag = Boolean(tags.fuel);
  const fuel = track(
    'fuel',
    hasFuelTag || category === 'fuel' || (category === 'truck_stop' && !isTruckParkingOnly),
    category === 'fuel' || (category === 'truck_stop' && !isTruckParkingOnly)
      ? 'available'
      : tagToAvailability(tags.fuel)
  );

  const hasDieselTag = Boolean(tags['fuel:diesel'] || tags['fuel:HGV_diesel']);
  const diesel = track(
    'diesel',
    hasDieselTag,
    hasDieselTag
      ? tagToAvailability(tags['fuel:diesel'] || tags['fuel:HGV_diesel'])
      : category === 'truck_stop' && !isTruckParkingOnly
      ? 'available'
      : 'unavailable',
    !hasDieselTag && category === 'truck_stop' && !isTruckParkingOnly
  );

  const hasEvTag = Boolean(tags['fuel:electricity'] || tags.charging_station);
  const evCharging = track(
    'evCharging',
    hasEvTag || category === 'ev_charging',
    category === 'ev_charging'
      ? 'available'
      : tagToAvailability(tags['fuel:electricity'] || tags.charging_station)
  );

  const hasHgvTag = Boolean(tags.hgv || tags['parking:hgv'] || tags.truck_parking);
  const truckParking = track(
    'truckParking',
    hasHgvTag || category === 'truck_stop',
    category === 'truck_stop'
      ? 'available'
      : tagToAvailability(tags.hgv || tags['parking:hgv'] || tags.truck_parking)
  );

  const hasFoodTag = Boolean(tags.food || tags.restaurant || tags.shop);
  const food = track(
    'food',
    hasFoodTag || category === 'restaurant',
    category === 'restaurant'
      ? 'available'
      : tagToAvailability(tags.food || tags.restaurant || tags.shop)
  );

  const hasLodgingTag = Boolean(tags.hotel || tags.motel);
  const lodging = track(
    'lodging',
    hasLodgingTag || category === 'hotel',
    category === 'hotel' ? 'available' : tagToAvailability(tags.hotel || tags.motel)
  );

  const open24Hours = track(
    'open24Hours',
    Boolean(tags.opening_hours),
    tags.opening_hours
      ? tags.opening_hours.trim() === '24/7'
        ? 'available'
        : 'not_available'
      : 'unavailable'
  );

  const wheelchairAccessible = track(
    'wheelchairAccessible',
    Boolean(tags.wheelchair),
    tagToAvailability(tags.wheelchair)
  );

  const wifi = track(
    'wifi',
    Boolean(tags.internet_access),
    tagToAvailability(tags.internet_access)
  );

  const hasDrinkingWaterTag = Boolean(tags.drinking_water);
  const isBareWaterTap =
    category === 'drinking_water' &&
    tags.man_made === 'water_tap' &&
    !hasDrinkingWaterTag &&
    tags.amenity !== 'drinking_water';
  const effectiveDrinkingWater = track(
    'drinkingWater',
    hasDrinkingWaterTag || (category === 'drinking_water' && !isBareWaterTap),
    isBareWaterTap
      ? 'unavailable'
      : category === 'drinking_water'
      ? 'available'
      : tagToAvailability(tags.drinking_water)
  );

  const hasShowerTag = Boolean(tags.shower || tags.showers);
  const showers = track(
    'showers',
    hasShowerTag || category === 'shower',
    category === 'shower' ? 'available' : tagToAvailability(tags.shower || tags.showers)
  );

  const hasPicnicTag = Boolean(
    tags.picnic_table || tags.picnic_tables || tags['amenity:picnic_table']
  );
  const picnicTables = track(
    'picnicTables',
    hasPicnicTag || (category === 'picnic_site' && tags.leisure === 'picnic_table'),
    category === 'picnic_site' && tags.leisure === 'picnic_table'
      ? 'available'
      : hasPicnicTag
      ? tagToAvailability(
          tags.picnic_table || tags.picnic_tables || tags['amenity:picnic_table']
        )
      : 'unavailable'
  );

  const changingTable = track(
    'changingTable',
    Boolean(tags.changing_table),
    tagToAvailability(tags.changing_table)
  );

  const parkingTag = tags.parking || tags['amenity:parking'];
  const parking = track(
    'parking',
    Boolean(parkingTag),
    tagToAvailability(parkingTag)
  );

  return {
    amenities: {
      washrooms,
      fuel,
      diesel,
      evCharging,
      truckParking,
      food,
      lodging,
      open24Hours,
      wheelchairAccessible,
      wifi,
      drinkingWater: effectiveDrinkingWater,
      showers,
      picnicTables,
      changingTable,
      parking,
    },
    confirmedAttributes: confirmed.sort(),
    inferredAttributes: inferred.sort(),
  };
}

function compactOsmTags(tags: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tags)) {
    // Strip noisy non-EN/FR translations and legacy Canadian government import metadata to keep packs lean
    if (k.startsWith('name:') && k !== 'name:en' && k !== 'name:fr') continue;
    if (
      k.startsWith('geobase:') ||
      k.startsWith('canvec:') ||
      k.startsWith('nhn:') ||
      k.startsWith('statcan:') ||
      k.startsWith('wikipedia:') ||
      k.startsWith('source:') ||
      k === 'created_by' ||
      k === 'attribution'
    ) {
      continue;
    }
    out[k] = v;
  }
  return out;
}

function extractEvDetails(category: ServiceCategory, tags: Record<string, string>) {
  if (category !== 'ev_charging' && tags['fuel:electricity'] !== 'yes') return null;

  const connectors: string[] = [];
  if (tags['socket:type1_combo'] || tags['socket:ccs']) connectors.push('CCS');
  if (tags['socket:chademo']) connectors.push('CHAdeMO');
  if (tags['socket:type1'] || tags['socket:j1772']) connectors.push('J1772');
  if (tags['socket:tesla_supercharger'] || tags['socket:nacs']) connectors.push('NACS / Tesla');
  if (tags['socket:type2']) connectors.push('Type 2');

  const output =
    tags['socket:type1_combo:output'] ||
    tags['socket:ccs:output'] ||
    tags['socket:chademo:output'] ||
    tags.maxpower ||
    null;

  return {
    connectorTypes: connectors,
    capacity: tags.capacity || null,
    maxOutputKw: output,
  };
}

function formatAddress(tags: Record<string, string>): string | null {
  const streetParts = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  const city = tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || tags['addr:municipality'];
  const prov = tags['addr:province'] || tags['addr:state'];
  const full = [streetParts, city, prov].filter(Boolean).join(', ');
  return full || null;
}

function extractDirection(tags: Record<string, string>): string | null {
  return (
    tags.direction ||
    tags['direction:highway'] ||
    tags['traffic_sign:direction'] ||
    tags.bound ||
    null
  );
}

function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function attachNearestExits(locations: HighwayServiceLocation[], exits: HighwayExitNode[]): void {
  if (exits.length === 0 || locations.length === 0) return;

  // Spatial grid bucket (~0.05 deg ~ 5.5 km lat) keeps junction matching O(N) across huge provinces
  const bucketSize = 0.05;
  const buckets = new Map<string, HighwayExitNode[]>();
  const keyFor = (latBucket: number, lngBucket: number) => `${latBucket}:${lngBucket}`;

  for (const ex of exits) {
    const lb = Math.floor(ex.coordinates.lat / bucketSize);
    const gb = Math.floor(ex.coordinates.lng / bucketSize);
    const key = keyFor(lb, gb);
    const list = buckets.get(key);
    if (list) list.push(ex);
    else buckets.set(key, [ex]);
  }

  for (const loc of locations) {
    if (loc.highwayInfo.exitNumber && loc.highwayInfo.junctionName) continue;
    const lb = Math.floor(loc.coordinates.lat / bucketSize);
    const gb = Math.floor(loc.coordinates.lng / bucketSize);

    let nearest: HighwayExitNode | null = null;
    let bestDist = 2.5;

    for (let dLat = -1; dLat <= 1; dLat++) {
      for (let dLng = -1; dLng <= 1; dLng++) {
        const candidates = buckets.get(keyFor(lb + dLat, gb + dLng));
        if (!candidates) continue;
        for (const ex of candidates) {
          const d = haversineKm(loc.coordinates, ex.coordinates);
          if (d < bestDist) {
            bestDist = d;
            nearest = ex;
          }
        }
      }
    }

    if (nearest) {
      loc.highwayInfo.exitNumber = loc.highwayInfo.exitNumber || nearest.exitRef;
      loc.highwayInfo.junctionName = loc.highwayInfo.junctionName || nearest.name;
      loc.highwayInfo.highwayRef = loc.highwayInfo.highwayRef || nearest.highwayRef;
    }
  }
}

function decodeOplValue(raw: string): string {
  return raw.replace(/%([0-9a-fA-F]+)%/g, (_, hex) => {
    const code = Number.parseInt(hex, 16);
    return Number.isFinite(code) ? String.fromCodePoint(code) : _;
  });
}

function parseOplTags(tagToken: string): Record<string, string> {
  const tags: Record<string, string> = {};
  if (!tagToken || tagToken === 'T') return tags;
  const raw = tagToken.slice(1);
  if (!raw) return tags;

  for (const pair of raw.split(',')) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = decodeOplValue(pair.slice(0, eqIdx));
    const val = decodeOplValue(pair.slice(eqIdx + 1));
    if (key && val) {
      tags[key] = val;
    }
  }
  return tags;
}

function normalizePipelineHighwayRef(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(
      /^(hwy|highway|route|rte|autoroute|a-|ab-|bc-|sk-|mb-|on-|qc-|nb-|ns-|pe-|nl-|yt-|nt-)\s*/i,
      ''
    )
    .replace(/\s+/g, ' ');
  const numMatch = cleaned.match(/\b(\d{1,3}[a-z]?)\b/);
  return numMatch ? numMatch[1] : cleaned || null;
}

function splitCandidateRefs(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const SECONDARY_BANNER_TOKENS = new Set([
  'tch',
  'rtc',
  'tc',
  't-c',
  't-ch',
  'trans-canada',
  'transcanada',
  'trans canada',
  'trans-canada highway',
  'route transcanadienne',
  'transcanadienne',
  'yellowhead',
]);

function isSecondaryBannerRef(rawRef: string): boolean {
  const norm = rawRef.trim().toLowerCase().replace(/\s+/g, ' ');
  return SECONDARY_BANNER_TOKENS.has(norm);
}

function createHighwayRefAccumulator() {
  const ways = new Map<
    number,
    {
      ref: string | null;
      name: string | null;
      nodeIds: number[];
    }
  >();
  const relationRefsByWayId = new Map<number, string[]>();

  return {
    ingestLine(rawLine: string): void {
      const line = rawLine.trim();
      if (!line) return;
      const kind = line[0];
      if (kind !== 'w' && kind !== 'r') return;

      const spaceIdx = line.indexOf(' ');
      const objId = Number(spaceIdx > 1 ? line.slice(1, spaceIdx) : line.slice(1));
      if (!Number.isInteger(objId) || objId <= 0) return;

      const fields = line.split(' ');
      const tagField = fields.find((f) => f.startsWith('T') && f.includes('='));
      const tags = tagField ? parseOplTags(tagField) : {};

      if (kind === 'w') {
        if (tags.highway !== 'motorway' && tags.highway !== 'trunk') return;
        const nodeField = fields.find((f) => f.startsWith('N'));
        if (!nodeField || nodeField.length <= 1) return;
        const nodeIds: number[] = [];
        for (const tok of nodeField.slice(1).split(',')) {
          if (tok.startsWith('n')) {
            const nid = Number(tok.slice(1));
            if (Number.isInteger(nid) && nid > 0) nodeIds.push(nid);
          }
        }
        if (nodeIds.length === 0) return;
        ways.set(objId, {
          ref: tags.ref?.trim() || null,
          name: tags.name?.trim() || null,
          nodeIds,
        });
      } else if (kind === 'r') {
        if (tags.type !== 'route' || tags.route !== 'road' || !tags.ref) return;
        const memberField = fields.find((f) => f.startsWith('M'));
        if (!memberField || memberField.length <= 1) return;
        const relRefs = splitCandidateRefs(tags.ref);
        if (relRefs.length === 0) return;

        for (const mem of memberField.slice(1).split(',')) {
          if (!mem.startsWith('w')) continue;
          const atIdx = mem.indexOf('@');
          const wid = Number(atIdx > 1 ? mem.slice(1, atIdx) : mem.slice(1));
          if (!Number.isInteger(wid) || wid <= 0) continue;
          const existing = relationRefsByWayId.get(wid);
          if (existing) existing.push(...relRefs);
          else relationRefsByWayId.set(wid, [...relRefs]);
        }
      }
    },

    finalize(): NodeHighwayRefIndex {
      const nodeCandidates = new Map<
        number,
        {
          refsByNormalized: Map<string, string>;
          names: Set<string>;
        }
      >();

      for (const [wayId, way] of ways.entries()) {
        const rawRefs = [
          ...splitCandidateRefs(way.ref),
          ...(relationRefsByWayId.get(wayId) ?? []),
        ];
        if (rawRefs.length === 0 && !way.name) continue;

        for (const nodeId of way.nodeIds) {
          let entry = nodeCandidates.get(nodeId);
          if (!entry) {
            entry = { refsByNormalized: new Map<string, string>(), names: new Set<string>() };
            nodeCandidates.set(nodeId, entry);
          }
          for (const rawRef of rawRefs) {
            const norm = normalizePipelineHighwayRef(rawRef);
            if (!norm) continue;
            const existingDisplay = entry.refsByNormalized.get(norm);
            // Prefer concise display ref (e.g. "401" over longer aliases when equivalent)
            if (!existingDisplay || rawRef.length < existingDisplay.length) {
              entry.refsByNormalized.set(norm, rawRef);
            }
          }
          if (way.name) {
            entry.names.add(way.name);
          }
        }
      }

      const index: NodeHighwayRefIndex = new Map();
      for (const [nodeId, cand] of nodeCandidates.entries()) {
        const allNormalized = Array.from(cand.refsByNormalized.keys()).sort();
        const nonBannerNormalized = allNormalized.filter(
          (k) => !isSecondaryBannerRef(cand.refsByNormalized.get(k)!)
        );
        // Drop secondary banner tokens (e.g. TCH/RTC/Yellowhead) only when at least one numbered highway ref is present
        const hasNumberedRef = nonBannerNormalized.some((k) => /\d/.test(k));
        const effectiveNormalized = hasNumberedRef ? nonBannerNormalized : allNormalized;
        const candidateRefs = effectiveNormalized.map((k) => cand.refsByNormalized.get(k)!);
        const highwayRef = effectiveNormalized.length === 1 ? candidateRefs[0] : null;
        const highwayName = cand.names.size === 1 ? Array.from(cand.names)[0] : null;
        if (candidateRefs.length > 0 || highwayName) {
          index.set(nodeId, {
            highwayRef,
            highwayName,
            candidateRefs,
            source: 'osm_way_relation',
          });
        }
      }

      return index;
    },
  };
}

/**
 * Extracts a node -> highwayRef index for motorway_junction nodes from OPL lines
 * containing `highway=motorway,trunk` ways and `type=route,route=road` relations.
 * Only assigns a single `highwayRef` when attached ways/relations agree unambiguously
 * (secondary banner labels like TCH/RTC are ignored when a numbered route ref exists).
 */
export function buildHighwayRefIndexFromOplLines(lines: Iterable<string>): NodeHighwayRefIndex {
  const acc = createHighwayRefAccumulator();
  for (const line of lines) {
    acc.ingestLine(line);
  }
  return acc.finalize();
}

export async function buildHighwayRefIndexFromOplFile(
  oplPath: string
): Promise<NodeHighwayRefIndex> {
  if (!fs.existsSync(oplPath)) return new Map();
  const stream = fs.createReadStream(oplPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  const acc = createHighwayRefAccumulator();

  for await (const line of rl) {
    if (line.startsWith('w') || line.startsWith('r')) {
      acc.ingestLine(line);
    }
  }
  return acc.finalize();
}

export class OsmRegionNormalizer {
  private readonly regionCode: ProvinceTerritoryCode;
  private readonly datasetVersion: string;
  private readonly snapshotDate: string;
  private readonly osmSnapshotTimestamp: string | null;
  private readonly updatedAt: string;
  private readonly sourceLabel: string;

  private readonly locations: HighwayServiceLocation[] = [];
  private readonly exits: HighwayExitNode[] = [];
  private readonly seenKeys = new Set<string>();
  private readonly counts: Record<ServiceCategory | 'motorway_junction', number> = {
    fuel: 0,
    ev_charging: 0,
    restaurant: 0,
    hotel: 0,
    rest_area: 0,
    washroom: 0,
    truck_stop: 0,
    drinking_water: 0,
    shower: 0,
    picnic_site: 0,
    beach: 0,
    park: 0,
    viewpoint: 0,
    attraction: 0,
    campsite: 0,
    playground: 0,
    motorway_junction: 0,
  };

  private readonly highwayRefIndex?: NodeHighwayRefIndex;

  skippedUntaggedCount = 0;
  skippedUnsupportedCount = 0;
  skippedInvalidGeometryCount = 0;
  skippedOutOfBoundsCount = 0;
  excludedOutOfBoundsSamples: Array<{
    id: string;
    category: ServiceCategory | 'motorway_junction';
    lat: number;
    lng: number;
    reason: string;
  }> = [];

  constructor(params: {
    regionCode: ProvinceTerritoryCode;
    datasetVersion: string;
    snapshotDate: string;
    osmSnapshotTimestamp: string | null;
    updatedAt?: string;
    highwayRefIndex?: NodeHighwayRefIndex;
  }) {
    this.regionCode = params.regionCode;
    this.datasetVersion = params.datasetVersion;
    this.snapshotDate = params.snapshotDate;
    this.osmSnapshotTimestamp = params.osmSnapshotTimestamp;
    this.updatedAt = params.updatedAt ?? new Date().toISOString();
    this.sourceLabel = `Regional OSM Snapshot (${params.snapshotDate})`;
    this.highwayRefIndex = params.highwayRefIndex;
  }

  ingestFeature(feature: GeoJsonFeatureInput): void {
    const identity = extractOsmIdentity(feature);
    if (!identity) {
      this.skippedUnsupportedCount++;
      return;
    }

    const { osmElementType, osmElementId, osmTags } = identity;
    if (Object.keys(osmTags).length === 0) {
      this.skippedUntaggedCount++;
      return;
    }

    const classified = classifyOsmTags(osmTags);
    if (!classified) {
      this.skippedUnsupportedCount++;
      return;
    }

    const coords = extractRepresentativeCoordinates(feature.geometry);
    if (!coords) {
      this.skippedInvalidGeometryCount++;
      return;
    }

    const regionCfg = REGIONAL_SOURCE_BY_CODE[this.regionCode];
    if (regionCfg) {
      const boundsCheck = checkCoordinateWithinRegionBounds(
        coords.lat,
        coords.lng,
        regionCfg.bounds
      );
      if (!boundsCheck.valid) {
        this.skippedOutOfBoundsCount++;
        if (this.excludedOutOfBoundsSamples.length < 25) {
          this.excludedOutOfBoundsSamples.push({
            id: `osm-${osmElementType}-${osmElementId}`,
            category: classified,
            lat: coords.lat,
            lng: coords.lng,
            reason: boundsCheck.reason ?? 'Outside regional bounds',
          });
        }
        return;
      }
    }

    const dedupKey = `${classified === 'motorway_junction' ? 'exit' : 'loc'}:${osmElementType}/${osmElementId}`;
    if (this.seenKeys.has(dedupKey)) return;
    this.seenKeys.add(dedupKey);

    const osmElementUrl = `https://www.openstreetmap.org/${osmElementType}/${osmElementId}`;
    const direction = extractDirection(osmTags);

    if (classified === 'motorway_junction') {
      this.counts.motorway_junction++;

      const explicitHighwayRef =
        osmTags['highway:ref'] || osmTags.highway_ref || osmTags['addr:street'] || null;
      const wayRelEntry =
        osmElementType === 'node' ? this.highwayRefIndex?.get(osmElementId) : undefined;

      const enrichedExitTags = { ...osmTags };
      let resolvedHighwayRef = explicitHighwayRef;
      let exitHighwaySource: HighwayExitNode['exitHighwaySource'] = explicitHighwayRef
        ? 'osm_explicit'
        : 'none';

      if (!resolvedHighwayRef && wayRelEntry) {
        if (wayRelEntry.highwayRef) {
          resolvedHighwayRef = wayRelEntry.highwayRef;
          exitHighwaySource = 'osm_way_relation';
          enrichedExitTags['roadahead:highway_ref_source'] = 'osm_way_relation';
        } else if (wayRelEntry.candidateRefs.length > 1) {
          enrichedExitTags['roadahead:candidate_highway_refs'] =
            wayRelEntry.candidateRefs.join(';');
        }
        if (wayRelEntry.highwayName && !enrichedExitTags['highway:name']) {
          enrichedExitTags['highway:name'] = wayRelEntry.highwayName;
        }
      }

      this.exits.push({
        id: `exit-${osmElementType}-${osmElementId}`,
        coordinates: coords,
        exitRef: osmTags.ref || osmTags['junction:ref'] || null,
        name: osmTags.name || osmTags.exit_to || null,
        highwayRef: resolvedHighwayRef,
        direction,
        verificationStatus: 'osm_regional_snapshot',
        sourceLabel: this.sourceLabel,
        sourceAttribution: OSM_ATTRIBUTION,
        datasetVersion: this.datasetVersion,
        snapshotDate: this.snapshotDate,
        osmElementUrl,
        osmElementType,
        osmElementId,
        osmTags: enrichedExitTags,
        exitHighwaySource,
      });
      return;
    }

    const compactTags = compactOsmTags(osmTags);
    const { amenities, confirmedAttributes, inferredAttributes } = buildAmenities(classified, osmTags);
    const { accessType, accessRaw } = extractAccessInfo(osmTags);
    const { feeStatus, feeRaw } = extractFeeInfo(osmTags);
    const { seasonalStatus, seasonalRaw } = extractSeasonalInfo(osmTags);

    this.counts[classified]++;
    this.locations.push({
      id: `osm-${osmElementType}-${osmElementId}`,
      name: resolveDisplayName(classified, osmTags),
      category: classified,
      subcategory: resolveSubcategory(classified, osmTags),
      coordinates: coords,
      provinceCode: this.regionCode,
      municipality:
        osmTags['addr:city'] ||
        osmTags['addr:town'] ||
        osmTags['addr:village'] ||
        osmTags['addr:municipality'] ||
        null,
      address: formatAddress(osmTags),
      brand: osmTags.brand || null,
      operator: osmTags.operator || null,
      openingHours: osmTags.opening_hours || null,
      phone: osmTags.phone || osmTags['contact:phone'] || null,
      website: osmTags.website || osmTags['contact:website'] || null,
      evDetails: extractEvDetails(classified, osmTags),
      highwayInfo: {
        exitNumber: osmTags.exit || osmTags['addr:exit'] || osmTags['junction:ref'] || null,
        highwayName: osmTags['addr:street'] || osmTags['highway:name'] || null,
        highwayRef: osmTags['highway:ref'] || osmTags.ref || null,
        junctionName: osmTags.junction_name || null,
      },
      amenities,
      accessType,
      accessRaw,
      feeStatus,
      feeRaw,
      seasonalStatus,
      seasonalRaw,
      confirmedAttributes,
      inferredAttributes,
      verificationStatus: 'osm_regional_snapshot',
      sourceLabel: this.sourceLabel,
      datasetVersion: this.datasetVersion,
      snapshotDate: this.snapshotDate,
      isCached: false,
      osmElementUrl,
      osmElementType,
      osmElementId,
      direction,
      osmTags: compactTags,
      sourceAttribution: OSM_ATTRIBUTION,
      rawTagsCount: Object.keys(compactTags).length,
    });
  }

  finalize(): NormalizationSummary {
    const dedup = deduplicateConservativeLocations(this.locations);
    this.locations.length = 0;
    this.locations.push(...dedup.locations);

    attachNearestExits(this.locations, this.exits);
    // Deterministic ordering by id so checksums and diffs stay reproducible for the same OSM snapshot
    this.locations.sort((a, b) => a.id.localeCompare(b.id));
    this.exits.sort((a, b) => a.id.localeCompare(b.id));

    const finalCounts: Record<ServiceCategory | 'motorway_junction', number> = {
      fuel: 0,
      ev_charging: 0,
      restaurant: 0,
      hotel: 0,
      rest_area: 0,
      washroom: 0,
      truck_stop: 0,
      drinking_water: 0,
      shower: 0,
      picnic_site: 0,
      beach: 0,
      park: 0,
      viewpoint: 0,
      attraction: 0,
      campsite: 0,
      playground: 0,
      motorway_junction: this.exits.length,
    };
    for (const loc of this.locations) {
      finalCounts[loc.category] += 1;
    }

    return {
      pack: {
        regionCode: this.regionCode,
        datasetVersion: this.datasetVersion,
        snapshotDate: this.snapshotDate,
        osmSnapshotTimestamp: this.osmSnapshotTimestamp,
        updatedAt: this.updatedAt,
        license: OSM_ODBL_LICENSE,
        attribution: OSM_ATTRIBUTION,
        derivedDatabaseNotice: OSM_DERIVED_NOTICE,
        locations: this.locations,
        exits: this.exits,
      },
      recordsByCategory: finalCounts,
      skippedUntaggedCount: this.skippedUntaggedCount,
      skippedUnsupportedCount: this.skippedUnsupportedCount,
      skippedInvalidGeometryCount: this.skippedInvalidGeometryCount,
      skippedOutOfBoundsCount: this.skippedOutOfBoundsCount,
      excludedOutOfBoundsSamples: this.excludedOutOfBoundsSamples,
      deduplicatedCount: dedup.mergedCount,
    };
  }
}

export async function normalizeGeoJsonSeqFile(params: {
  geoJsonSeqPath: string;
  regionCode: ProvinceTerritoryCode;
  datasetVersion: string;
  snapshotDate: string;
  osmSnapshotTimestamp: string | null;
  updatedAt?: string;
  highwayRefIndex?: NodeHighwayRefIndex;
}): Promise<NormalizationSummary> {
  const normalizer = new OsmRegionNormalizer(params);
  const stream = fs.createReadStream(params.geoJsonSeqPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const rawLine of rl) {
    // osmium geojsonseq prefixes records with ASCII RS (\x1e) per RFC 8142
    const cleaned = rawLine.replace(/^\u001e/, '').trim();
    if (!cleaned) continue;
    const feature = JSON.parse(cleaned) as GeoJsonFeatureInput;
    normalizer.ingestFeature(feature);
  }

  return normalizer.finalize();
}
