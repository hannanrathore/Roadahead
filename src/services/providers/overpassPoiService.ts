import { normalizeProvinceCode } from '../../data/canadianRegions';
import type {
  AmenityAvailability,
  AmenityBreakdown,
  BoundingBox,
  FacilityAccessType,
  FacilityFeeStatus,
  FacilitySeasonalStatus,
  GeoPoint,
  HighwayExitNode,
  HighwayServiceLocation,
  OverpassAttemptDiagnostic,
  OverpassErrorCategory,
  OverpassProgressInfo,
  OverpassQueryDiagnostics,
  ProviderStatus,
  ProvinceTerritoryCode,
  ServiceCategory,
  ServiceQueryOptions,
  ServiceQueryResult,
} from '../../types/roadahead';
import { clampBoundingBox, computeBoundingBox } from '../geoUtils';
import { normalizeCorridorKm } from '../routeIntelligence';
import type { IHighwayServiceProvider } from './providerTypes';

export type OverpassFetchOptions = ServiceQueryOptions;
export type OverpassFetchResult = ServiceQueryResult;
export type IServiceLocationProvider = IHighwayServiceProvider;

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  version?: number;
  remark?: string;
  elements?: OverpassElement[];
}

interface OverpassEndpointConfig {
  url: string;
  label: string;
}

interface EndpointCooldown {
  until: number;
  reason: string;
  category: OverpassErrorCategory;
}

interface CachedOverpassEntry {
  locations: HighwayServiceLocation[];
  exits: HighwayExitNode[];
  cachedAt: string;
  ts: number;
}

const CACHE_STORAGE_KEY = 'roadahead_overpass_cache_v1';
const CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes
const MAX_PERSISTED_CACHE_ENTRIES = 12;

const OVERPASS_ENDPOINTS: OverpassEndpointConfig[] = [
  { url: 'https://overpass-api.de/api/interpreter', label: 'overpass-api.de' },
  { url: 'https://z.overpass-api.de/api/interpreter', label: 'z.overpass-api.de' },
  { url: 'https://overpass.private.coffee/api/interpreter', label: 'overpass.private.coffee' },
  { url: 'https://overpass.kumi.systems/api/interpreter', label: 'overpass.kumi.systems' },
];

export class OverpassQueryError extends Error {
  readonly category: OverpassErrorCategory;
  readonly diagnostics: OverpassQueryDiagnostics;

  constructor(
    message: string,
    category: OverpassErrorCategory,
    diagnostics: OverpassQueryDiagnostics
  ) {
    super(message);
    this.name = 'OverpassQueryError';
    this.category = category;
    this.diagnostics = diagnostics;
  }
}

class OverpassEndpointError extends Error {
  readonly status: number | null;
  readonly category: OverpassErrorCategory;
  readonly retryable: boolean;
  readonly cooldownMs: number;
  readonly retryAfterMs: number | null;
  readonly diagnostic: OverpassAttemptDiagnostic;

  constructor(params: {
    message: string;
    status: number | null;
    category: OverpassErrorCategory;
    retryable: boolean;
    cooldownMs: number;
    retryAfterMs?: number | null;
    diagnostic: OverpassAttemptDiagnostic;
  }) {
    super(params.message);
    this.name = 'OverpassEndpointError';
    this.status = params.status;
    this.category = params.category;
    this.retryable = params.retryable;
    this.cooldownMs = params.cooldownMs;
    this.retryAfterMs = params.retryAfterMs ?? null;
    this.diagnostic = params.diagnostic;
  }
}

function stripTags(input: string): string {
  return input.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractXmlOrHtmlMessage(rawText: string): string | null {
  const remarkMatch = rawText.match(/<remark>([\s\S]*?)<\/remark>/i);
  if (remarkMatch?.[1]) {
    return stripTags(remarkMatch[1]);
  }

  const strongErrMatch = rawText.match(/<p>\s*<strong[^>]*>Error<\/strong>\s*:?([\s\S]*?)<\/p>/i);
  if (strongErrMatch?.[1]) {
    return stripTags(strongErrMatch[1]);
  }

  const titleMatch = rawText.match(/<title>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) {
    const title = stripTags(titleMatch[1]);
    if (title && title.toLowerCase() !== 'osm3s response') {
      return title;
    }
  }

  const bodyText = stripTags(rawText);
  return bodyText ? bodyText.slice(0, 180) : null;
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.max(seconds * 1000, 1500), 10000);
  }
  const targetMs = Date.parse(headerVal);
  if (Number.isFinite(targetMs)) {
    const diff = targetMs - Date.now();
    if (diff > 0) return Math.min(Math.max(diff, 1500), 10000);
  }
  return null;
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function tagToAvailability(val?: string): AmenityAvailability {
  if (!val) return 'unavailable';
  const normalized = val.trim().toLowerCase();
  if (['yes', 'true', '1', 'designated', 'permissive', 'customers', 'public', 'limited'].includes(normalized)) {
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

export function classifyOverpassElementCategory(tags: Record<string, string>): ServiceCategory | null {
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

function resolveSubcategory(category: ServiceCategory, tags: Record<string, string>): string | null {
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

function extractAccessInfo(tags: Record<string, string>): {
  accessType: FacilityAccessType;
  accessRaw: string | null;
} {
  const raw = (tags.access || tags['toilets:access'] || tags.foot || '').trim();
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

function extractFeeInfo(tags: Record<string, string>): {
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

function extractSeasonalInfo(tags: Record<string, string>): {
  seasonalStatus: FacilitySeasonalStatus;
  seasonalRaw: string | null;
} {
  const seasonalTag = (tags.seasonal || '').trim();
  if (seasonalTag) {
    const norm = seasonalTag.toLowerCase();
    if (norm === 'no' || norm === 'year_round' || norm === 'all_year') {
      return { seasonalStatus: 'year_round', seasonalRaw: seasonalTag };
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

function defaultCategoryName(category: ServiceCategory, tags: Record<string, string>): string {
  if (tags.name) return tags.name;
  if (tags.brand) return `${tags.brand}`;
  if (tags.operator) return `${tags.operator}`;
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

  const washrooms = track(
    'washrooms',
    Boolean(tags.toilets) || category === 'washroom',
    category === 'washroom' ? 'available' : tagToAvailability(tags.toilets)
  );

  const isTruckParkingOnly = category === 'truck_stop' && tags.amenity === 'parking';
  const fuel = track(
    'fuel',
    Boolean(tags.fuel) || category === 'fuel' || (category === 'truck_stop' && !isTruckParkingOnly),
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

  const evCharging = track(
    'evCharging',
    Boolean(tags['fuel:electricity'] || tags.charging_station) || category === 'ev_charging',
    category === 'ev_charging'
      ? 'available'
      : tagToAvailability(tags['fuel:electricity'] || tags.charging_station)
  );

  const truckParking = track(
    'truckParking',
    Boolean(tags.hgv || tags['parking:hgv'] || tags.truck_parking) || category === 'truck_stop',
    category === 'truck_stop'
      ? 'available'
      : tagToAvailability(tags.hgv || tags['parking:hgv'] || tags.truck_parking)
  );

  const food = track(
    'food',
    Boolean(tags.food || tags.restaurant || tags.shop) || category === 'restaurant',
    category === 'restaurant'
      ? 'available'
      : tagToAvailability(tags.food || tags.restaurant || tags.shop)
  );

  const lodging = track(
    'lodging',
    Boolean(tags.hotel || tags.motel) || category === 'hotel',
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
  const drinkingWater = track(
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
      drinkingWater,
      showers,
      picnicTables,
      changingTable,
      parking,
    },
    confirmedAttributes: confirmed.sort(),
    inferredAttributes: inferred.sort(),
  };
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
  const city = tags['addr:city'] || tags['addr:town'] || tags['addr:municipality'];
  const prov = tags['addr:province'] || tags['addr:state'];
  const full = [streetParts, city, prov].filter(Boolean).join(', ');
  return full || null;
}

export class OverpassPoiProvider implements IHighwayServiceProvider {
  readonly id = 'overpass_live';
  readonly name = 'OpenStreetMap Overpass (Live)';

  private memoryCache = new Map<string, CachedOverpassEntry>();
  private inFlight = new Map<
    string,
    {
      promise: Promise<ServiceQueryResult>;
      controller: AbortController;
      subscribers: number;
    }
  >();
  private cooldowns = new Map<string, EndpointCooldown>();
  private recentDiagnostics: OverpassQueryDiagnostics[] = [];
  private activeQueueCount = 0;
  private queueWaiters: Array<{
    run: () => void;
    reject: (reason?: unknown) => void;
    signal?: AbortSignal;
    cleanup: () => void;
  }> = [];
  private lastRequestTimestamp = 0;

  private readonly MIN_REQUEST_GAP_MS = 1000;
  private readonly REQUEST_TIMEOUT_MS = 30000;
  private readonly MAX_CONCURRENT_REQUESTS = 1;

  constructor() {
    this.hydratePersistedCache();
  }

  async getProviderStatus(): Promise<ProviderStatus> {
    const now = Date.now();
    let healthyCount = 0;
    for (const cfg of OVERPASS_ENDPOINTS) {
      const cd = this.cooldowns.get(cfg.url);
      if (!cd || cd.until <= now) {
        healthyCount += 1;
      }
    }

    const total = OVERPASS_ENDPOINTS.length;
    return {
      id: this.id,
      name: this.name,
      kind: 'live_overpass',
      available: healthyCount > 0,
      healthyEndpoints: healthyCount,
      totalEndpoints: total,
      reason:
        healthyCount > 0
          ? `${healthyCount}/${total} public Overpass endpoints ready`
          : 'All public Overpass endpoints are temporarily cooling down',
      checkedAt: new Date(now).toISOString(),
    };
  }

  getRecentDiagnostics(): OverpassQueryDiagnostics[] {
    return [...this.recentDiagnostics];
  }

  clearCache(): void {
    this.memoryCache.clear();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(CACHE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  private hydratePersistedCache(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(CACHE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, CachedOverpassEntry>;
      const now = Date.now();
      for (const [key, entry] of Object.entries(parsed)) {
        if (
          entry &&
          Array.isArray(entry.locations) &&
          Array.isArray(entry.exits) &&
          typeof entry.ts === 'number' &&
          now - entry.ts < CACHE_TTL_MS
        ) {
          this.memoryCache.set(key, entry);
        }
      }
    } catch {
      // Ignore malformed cache
    }
  }

  private persistCache(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const now = Date.now();
      const freshEntries = Array.from(this.memoryCache.entries())
        .filter(([, entry]) => now - entry.ts < CACHE_TTL_MS)
        .sort((a, b) => b[1].ts - a[1].ts)
        .slice(0, MAX_PERSISTED_CACHE_ENTRIES);

      const obj: Record<string, CachedOverpassEntry> = {};
      for (const [k, v] of freshEntries) {
        obj[k] = v;
      }
      localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // Ignore storage quota errors
    }
  }

  private getCacheEntry(cacheKey: string): CachedOverpassEntry | null {
    const entry = this.memoryCache.get(cacheKey);
    if (!entry) return null;
    if (Date.now() - entry.ts >= CACHE_TTL_MS) {
      this.memoryCache.delete(cacheKey);
      this.persistCache();
      return null;
    }
    return entry;
  }

  private recordDiagnostic(diag: OverpassQueryDiagnostics): void {
    this.recentDiagnostics = [diag, ...this.recentDiagnostics].slice(0, 20);
    if (typeof window !== 'undefined') {
      (
        window as unknown as {
          __ROADAHEAD_OVERPASS_DIAGNOSTICS__?: OverpassQueryDiagnostics[];
        }
      ).__ROADAHEAD_OVERPASS_DIAGNOSTICS__ = this.recentDiagnostics;
    }

    const summary = `[RoadAhead Overpass] ${diag.areaLabel} · ${
      diag.fromCache ? 'CACHE HIT' : `${diag.resultCount} records`
    } (${diag.totalDurationMs}ms)`;

    if (typeof console !== 'undefined') {
      if (diag.fromCache) {
        console.info(summary, {
          queryKey: diag.queryKey,
          cachedAt: diag.cachedAt,
        });
      } else {
        const hadErrors = diag.attempts.some((a) => a.errorCategory !== 'none');
        if (typeof console.groupCollapsed === 'function') {
          console.groupCollapsed(summary);
          if (typeof console.table === 'function' && diag.attempts.length > 0) {
            console.table(diag.attempts);
          } else {
            console.info('Attempts:', diag.attempts);
          }
          if (hadErrors && diag.resultCount === 0) {
            console.warn('Overpass query failed across all attempted endpoints.');
          }
          console.groupEnd();
        } else {
          console.info(summary, diag.attempts);
        }
      }
    }
  }

  private enqueueRequest<T>(
    task: () => Promise<T>,
    signal?: AbortSignal,
    onProgress?: (info: OverpassProgressInfo) => void
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }

    const acquire = () =>
      new Promise<void>((resolve, reject) => {
        if (this.activeQueueCount < this.MAX_CONCURRENT_REQUESTS) {
          this.activeQueueCount++;
          resolve();
          return;
        }

        onProgress?.({
          stage: 'queued',
          message: 'Waiting for active OpenStreetMap request to finish...',
        });

        const waiter = {
          run: () => {
            waiter.cleanup();
            this.activeQueueCount++;
            resolve();
          },
          reject: (err?: unknown) => {
            waiter.cleanup();
            reject(err);
          },
          signal,
          cleanup: () => {
            if (signal) {
              signal.removeEventListener('abort', onAbort);
            }
          },
        };

        const onAbort = () => {
          const idx = this.queueWaiters.indexOf(waiter);
          if (idx !== -1) {
            this.queueWaiters.splice(idx, 1);
          }
          waiter.reject(new DOMException('Aborted', 'AbortError'));
        };

        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }

        this.queueWaiters.push(waiter);
      });

    const release = () => {
      this.activeQueueCount = Math.max(0, this.activeQueueCount - 1);
      const next = this.queueWaiters.shift();
      if (next) {
        next.run();
      }
    };

    return acquire().then(async () => {
      try {
        return await task();
      } finally {
        release();
      }
    });
  }

  private ensureJsonOutputDirective(query: string): string {
    const trimmed = query.trim();
    if (/\[out\s*:\s*json\]/i.test(trimmed)) {
      return trimmed;
    }
    return `[out:json][timeout:15];\n${trimmed}`;
  }

  private getOrderedHealthyEndpoints(): OverpassEndpointConfig[] {
    const now = Date.now();
    const healthy: OverpassEndpointConfig[] = [];
    const cooling: Array<{ cfg: OverpassEndpointConfig; until: number }> = [];

    for (const cfg of OVERPASS_ENDPOINTS) {
      const cd = this.cooldowns.get(cfg.url);
      if (cd && cd.until > now) {
        cooling.push({ cfg, until: cd.until });
      } else {
        if (cd && cd.until <= now) {
          this.cooldowns.delete(cfg.url);
        }
        healthy.push(cfg);
      }
    }

    // Only retry cooling endpoints if every endpoint is currently on cooldown,
    // and skip endpoints marked down for database/WAF errors unless nothing else exists
    if (healthy.length > 0) {
      return healthy;
    }

    cooling.sort((a, b) => a.until - b.until);
    return cooling
      .filter((item) => {
        const cd = this.cooldowns.get(item.cfg.url);
        return cd?.category !== 'endpoint_unavailable';
      })
      .map((item) => item.cfg);
  }

  private async fetchSingleEndpoint(
    endpoint: OverpassEndpointConfig,
    query: string,
    signal?: AbortSignal
  ): Promise<{ response: OverpassResponse; diagnostic: OverpassAttemptDiagnostic }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.REQUEST_TIMEOUT_MS);
    const queryBytes = query.length;
    const startMs = Date.now();
    const timestamp = new Date().toISOString();

    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeoutId);
        throw new DOMException('Aborted', 'AbortError');
      }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    let res: Response;
    let rawText = '';

    try {
      res = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: '*/*',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });

      rawText = await res.text();
    } catch (err) {
      const durationMs = Date.now() - startMs;
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (signal?.aborted) {
          throw err;
        }
        const reason = `Client request timed out after ${Math.round(this.REQUEST_TIMEOUT_MS / 1000)}s`;
        throw new OverpassEndpointError({
          message: `${endpoint.label}: ${reason}`,
          status: null,
          category: 'timeout',
          retryable: false,
          cooldownMs: 60_000,
          diagnostic: {
            endpoint: endpoint.label,
            status: null,
            durationMs,
            queryBytes,
            errorCategory: 'timeout',
            failureReason: reason,
            timestamp,
          },
        });
      }

      const netReason = err instanceof Error ? err.message : 'Network unreachable';
      throw new OverpassEndpointError({
        message: `${endpoint.label}: Network error (${netReason})`,
        status: null,
        category: 'network_error',
        retryable: false,
        cooldownMs: 60_000,
        diagnostic: {
          endpoint: endpoint.label,
          status: null,
          durationMs,
          queryBytes,
          errorCategory: 'network_error',
          failureReason: netReason,
          timestamp,
        },
      });
    } finally {
      clearTimeout(timeoutId);
      if (signal) {
        signal.removeEventListener('abort', onExternalAbort);
      }
    }

    const durationMs = Date.now() - startMs;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const trimmedBody = rawText.trimStart();

    if (!res.ok) {
      const detail = trimmedBody.startsWith('<')
        ? extractXmlOrHtmlMessage(trimmedBody)
        : trimmedBody.slice(0, 140);

      if (res.status === 400) {
        const reason = detail || 'Invalid Overpass QL syntax';
        throw new OverpassEndpointError({
          message: `${endpoint.label}: Invalid Overpass query (${reason})`,
          status: 400,
          category: 'invalid_query',
          retryable: false,
          cooldownMs: 0,
          diagnostic: {
            endpoint: endpoint.label,
            status: 400,
            durationMs,
            queryBytes,
            errorCategory: 'invalid_query',
            failureReason: reason,
            timestamp,
          },
        });
      }

      if (res.status === 429) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after')) ?? 4000;
        const reason = detail || 'Rate limited by server (HTTP 429)';
        throw new OverpassEndpointError({
          message: `${endpoint.label}: Rate limited (HTTP 429)`,
          status: 429,
          category: 'rate_limit',
          retryable: true,
          cooldownMs: 90_000,
          retryAfterMs,
          diagnostic: {
            endpoint: endpoint.label,
            status: 429,
            durationMs,
            queryBytes,
            errorCategory: 'rate_limit',
            failureReason: reason,
            timestamp,
          },
        });
      }

      if (res.status === 502 || res.status === 503) {
        const reason =
          /at capacity|busy/i.test(trimmedBody)
            ? 'Overpass server at capacity (all query workers busy)'
            : detail || `Server overloaded (HTTP ${res.status})`;
        throw new OverpassEndpointError({
          message: `${endpoint.label}: ${reason}`,
          status: res.status,
          category: 'server_overload',
          retryable: true,
          cooldownMs: 60_000,
          retryAfterMs: 2500,
          diagnostic: {
            endpoint: endpoint.label,
            status: res.status,
            durationMs,
            queryBytes,
            errorCategory: 'server_overload',
            failureReason: reason,
            timestamp,
          },
        });
      }

      if (res.status === 504) {
        const reason = detail || 'Gateway timeout (HTTP 504)';
        throw new OverpassEndpointError({
          message: `${endpoint.label}: ${reason}`,
          status: 504,
          category: 'timeout',
          retryable: false,
          cooldownMs: 75_000,
          diagnostic: {
            endpoint: endpoint.label,
            status: 504,
            durationMs,
            queryBytes,
            errorCategory: 'timeout',
            failureReason: reason,
            timestamp,
          },
        });
      }

      if (res.status === 403 || res.status === 406) {
        const reason = detail || `Endpoint rejected request (HTTP ${res.status})`;
        throw new OverpassEndpointError({
          message: `${endpoint.label}: ${reason}`,
          status: res.status,
          category: 'endpoint_unavailable',
          retryable: false,
          cooldownMs: 600_000,
          diagnostic: {
            endpoint: endpoint.label,
            status: res.status,
            durationMs,
            queryBytes,
            errorCategory: 'endpoint_unavailable',
            failureReason: reason,
            timestamp,
          },
        });
      }

      const reason = detail || `HTTP ${res.status}`;
      throw new OverpassEndpointError({
        message: `${endpoint.label}: HTTP ${res.status} (${reason})`,
        status: res.status,
        category: res.status >= 500 ? 'server_overload' : 'invalid_response',
        retryable: false,
        cooldownMs: 60_000,
        diagnostic: {
          endpoint: endpoint.label,
          status: res.status,
          durationMs,
          queryBytes,
          errorCategory: res.status >= 500 ? 'server_overload' : 'invalid_response',
          failureReason: reason,
          timestamp,
        },
      });
    }

    if (!trimmedBody) {
      throw new OverpassEndpointError({
        message: `${endpoint.label}: Received empty response`,
        status: res.status,
        category: 'invalid_response',
        retryable: false,
        cooldownMs: 60_000,
        diagnostic: {
          endpoint: endpoint.label,
          status: res.status,
          durationMs,
          queryBytes,
          errorCategory: 'invalid_response',
          failureReason: 'Empty response body',
          timestamp,
        },
      });
    }

    // Detect XML / XHTML / HTML error payloads even when HTTP status is 200 OK
    if (
      trimmedBody.startsWith('<') ||
      contentType.includes('xml') ||
      contentType.includes('text/html')
    ) {
      const parsedError = extractXmlOrHtmlMessage(trimmedBody);
      const isDbDown = /open64|No such file or directory|Unix_Socket/i.test(trimmedBody);
      const isSyntax = /syntax error|parse error/i.test(trimmedBody);
      const category: OverpassErrorCategory = isSyntax
        ? 'invalid_query'
        : isDbDown
        ? 'endpoint_unavailable'
        : 'invalid_response';

      throw new OverpassEndpointError({
        message: `${endpoint.label}: Returned XML/HTML instead of JSON${
          parsedError ? ` (${parsedError})` : ''
        }`,
        status: res.status,
        category,
        retryable: false,
        cooldownMs: isDbDown ? 600_000 : isSyntax ? 0 : 120_000,
        diagnostic: {
          endpoint: endpoint.label,
          status: res.status,
          durationMs,
          queryBytes,
          errorCategory: category,
          failureReason: parsedError || 'XML/HTML error payload received',
          timestamp,
        },
      });
    }

    let parsed: OverpassResponse;
    try {
      parsed = JSON.parse(trimmedBody) as OverpassResponse;
    } catch {
      throw new OverpassEndpointError({
        message: `${endpoint.label}: Response was not valid JSON`,
        status: res.status,
        category: 'invalid_response',
        retryable: false,
        cooldownMs: 60_000,
        diagnostic: {
          endpoint: endpoint.label,
          status: res.status,
          durationMs,
          queryBytes,
          errorCategory: 'invalid_response',
          failureReason: 'Malformed JSON body',
          timestamp,
        },
      });
    }

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.elements)) {
      const remark =
        parsed && typeof parsed === 'object' && 'remark' in parsed
          ? String(parsed.remark)
          : 'Missing elements array';
      throw new OverpassEndpointError({
        message: `${endpoint.label}: Unexpected JSON payload (${remark})`,
        status: res.status,
        category: 'invalid_response',
        retryable: false,
        cooldownMs: 60_000,
        diagnostic: {
          endpoint: endpoint.label,
          status: res.status,
          durationMs,
          queryBytes,
          errorCategory: 'invalid_response',
          failureReason: remark,
          timestamp,
        },
      });
    }

    // Overpass sometimes returns HTTP 200 JSON with empty elements and a runtime timeout remark
    if (
      parsed.elements.length === 0 &&
      typeof parsed.remark === 'string' &&
      /runtime error|timed out|memory|too many/i.test(parsed.remark)
    ) {
      const isTimeoutRemark = /timed out|timeout/i.test(parsed.remark);
      const category: OverpassErrorCategory = isTimeoutRemark ? 'timeout' : 'server_overload';
      throw new OverpassEndpointError({
        message: `${endpoint.label}: Overpass runtime error (${parsed.remark})`,
        status: res.status,
        category,
        retryable: false,
        cooldownMs: 60_000,
        diagnostic: {
          endpoint: endpoint.label,
          status: res.status,
          durationMs,
          queryBytes,
          errorCategory: category,
          failureReason: parsed.remark,
          timestamp,
        },
      });
    }

    return {
      response: parsed,
      diagnostic: {
        endpoint: endpoint.label,
        status: res.status,
        durationMs,
        queryBytes,
        errorCategory: 'none',
        failureReason: null,
        timestamp,
      },
    };
  }

  private async runOverpassQuery(
    cacheKey: string,
    areaLabel: string,
    query: string,
    signal?: AbortSignal,
    onProgress?: (info: OverpassProgressInfo) => void
  ): Promise<{ response: OverpassResponse; diagnostics: OverpassQueryDiagnostics }> {
    const normalizedQuery = this.ensureJsonOutputDirective(query);
    const overallStart = Date.now();
    const attempts: OverpassAttemptDiagnostic[] = [];

    const elapsed = Date.now() - this.lastRequestTimestamp;
    if (elapsed < this.MIN_REQUEST_GAP_MS) {
      await waitWithAbort(this.MIN_REQUEST_GAP_MS - elapsed, signal);
    }
    this.lastRequestTimestamp = Date.now();

    const candidateEndpoints = this.getOrderedHealthyEndpoints();
    if (candidateEndpoints.length === 0) {
      const diag: OverpassQueryDiagnostics = {
        queryKey: cacheKey,
        areaLabel,
        fromCache: false,
        cachedAt: null,
        attempts: [],
        totalDurationMs: Date.now() - overallStart,
        resultCount: 0,
      };
      this.recordDiagnostic(diag);
      throw new OverpassQueryError(
        'Public OpenStreetMap Overpass mirrors are temporarily unavailable. Please wait a moment and tap Retry.',
        'endpoint_unavailable',
        diag
      );
    }

    let lastCategory: OverpassErrorCategory = 'server_overload';

    for (let epIdx = 0; epIdx < candidateEndpoints.length; epIdx++) {
      const endpoint = candidateEndpoints[epIdx];
      // Only allow 1 retry on primary/first two endpoints for transient 429/502/503
      const maxAttempts = epIdx === 0 ? 2 : 1;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        onProgress?.({
          stage: epIdx === 0 ? (attempt > 1 ? 'retrying' : 'querying') : 'fallback',
          endpoint: endpoint.label,
          message:
            attempt > 1
              ? `Retrying ${endpoint.label}...`
              : epIdx === 0
              ? `Querying ${endpoint.label}...`
              : `Trying fallback mirror ${endpoint.label}...`,
        });

        try {
          const { response, diagnostic } = await this.fetchSingleEndpoint(
            endpoint,
            normalizedQuery,
            signal
          );
          attempts.push(diagnostic);
          const diag: OverpassQueryDiagnostics = {
            queryKey: cacheKey,
            areaLabel,
            fromCache: false,
            cachedAt: null,
            attempts,
            totalDurationMs: Date.now() - overallStart,
            resultCount: response.elements?.length ?? 0,
          };
          this.recordDiagnostic(diag);
          return { response, diagnostics: diag };
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
            throw err;
          }

          if (err instanceof OverpassEndpointError) {
            attempts.push(err.diagnostic);
            lastCategory = err.category;

            if (err.category === 'invalid_query') {
              const diag: OverpassQueryDiagnostics = {
                queryKey: cacheKey,
                areaLabel,
                fromCache: false,
                cachedAt: null,
                attempts,
                totalDurationMs: Date.now() - overallStart,
                resultCount: 0,
              };
              this.recordDiagnostic(diag);
              throw new OverpassQueryError(
                'The Overpass highway query could not be processed. Zoom in to a smaller area and retry.',
                'invalid_query',
                diag
              );
            }

            if (attempt < maxAttempts && err.retryable) {
              const delayMs = err.retryAfterMs ?? 2500;
              onProgress?.({
                stage: 'retrying',
                endpoint: endpoint.label,
                message: `${endpoint.label} is busy — retrying in ${(delayMs / 1000).toFixed(1)}s...`,
              });
              await waitWithAbort(delayMs, signal);
              continue;
            }

            if (err.cooldownMs > 0) {
              this.cooldowns.set(endpoint.url, {
                until: Date.now() + err.cooldownMs,
                reason: err.diagnostic.failureReason || err.message,
                category: err.category,
              });
            }
            break;
          }

          const message = err instanceof Error ? err.message : 'Overpass request failed';
          attempts.push({
            endpoint: endpoint.label,
            status: null,
            durationMs: 0,
            queryBytes: normalizedQuery.length,
            errorCategory: 'network_error',
            failureReason: message,
            timestamp: new Date().toISOString(),
          });
          lastCategory = 'network_error';
          break;
        }
      }
    }

    const finalDiag: OverpassQueryDiagnostics = {
      queryKey: cacheKey,
      areaLabel,
      fromCache: false,
      cachedAt: null,
      attempts,
      totalDurationMs: Date.now() - overallStart,
      resultCount: 0,
    };
    this.recordDiagnostic(finalDiag);

    const hasOverload = attempts.some((a) => a.errorCategory === 'server_overload');
    const hasTimeout = attempts.some((a) => a.errorCategory === 'timeout');
    const hasRateLimit = attempts.some((a) => a.errorCategory === 'rate_limit');
    const allNetwork = attempts.length > 0 && attempts.every((a) => a.errorCategory === 'network_error');

    if (allNetwork) {
      throw new OverpassQueryError(
        'Network error reaching OpenStreetMap Overpass servers. Check your connection and tap Retry.',
        'network_error',
        finalDiag
      );
    }
    if (hasRateLimit && !hasOverload) {
      throw new OverpassQueryError(
        'OpenStreetMap Overpass endpoints are temporarily rate-limiting requests. Wait a few seconds and tap Retry.',
        'rate_limit',
        finalDiag
      );
    }
    if (hasOverload) {
      throw new OverpassQueryError(
        'Public OpenStreetMap Overpass servers are currently overloaded (HTTP 502/503). Zoom in to a smaller area or tap Retry shortly.',
        'server_overload',
        finalDiag
      );
    }
    if (hasTimeout) {
      throw new OverpassQueryError(
        'OpenStreetMap Overpass query timed out. Zoom in to a smaller highway corridor and tap Retry.',
        'timeout',
        finalDiag
      );
    }

    throw new OverpassQueryError(
      'Public OpenStreetMap Overpass endpoints could not complete the request. Please try again shortly.',
      lastCategory,
      finalDiag
    );
  }

  private parseElements(
    elements: OverpassElement[],
    fallbackProvince: ProvinceTerritoryCode | null = null
  ): { locations: HighwayServiceLocation[]; exits: HighwayExitNode[] } {
    const locations: HighwayServiceLocation[] = [];
    const exits: HighwayExitNode[] = [];
    const seen = new Set<string>();

    for (const el of elements) {
      const tags = el.tags;
      if (!tags) continue;

      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (typeof lat !== 'number' || typeof lng !== 'number') continue;

      const osmKey = `${el.type}/${el.id}`;
      if (seen.has(osmKey)) continue;
      seen.add(osmKey);

      const osmTags: Record<string, string> = {};
      for (const k of [
        'exit',
        'addr:exit',
        'junction:ref',
        'junction_name',
        'highway:ref',
        'highway_ref',
        'ref',
        'addr:street',
        'highway:name',
        'highway',
        'access',
        'toilets:access',
        'foot',
        'oneway',
        'direction',
        'direction:highway',
        'traffic_sign:direction',
        'bound',
        'exit_to',
        'opening_hours',
        'fee',
        'charge',
        'seasonal',
        'amenity',
        'tourism',
        'leisure',
        'natural',
        'boundary',
        'man_made',
        'shelter_type',
        'drinking_water',
        'shower',
        'showers',
        'picnic_table',
        'picnic_tables',
        'changing_table',
        'wheelchair',
        'internet_access',
        'cuisine',
        'historic',
        'description',
        'description:en',
        'description:fr',
        'image',
        'website',
        'contact:website',
        'phone',
        'contact:phone',
        'lifeguard',
        'supervised',
        'name:en',
        'name:fr',
      ]) {
        if (tags[k]) osmTags[k] = tags[k];
      }

      const direction =
        tags.direction ||
        tags['direction:highway'] ||
        tags['traffic_sign:direction'] ||
        tags.bound ||
        null;

      if (tags.highway === 'motorway_junction') {
        exits.push({
          id: `exit-${el.type}-${el.id}`,
          coordinates: { lat, lng },
          exitRef: tags.ref || tags['junction:ref'] || null,
          name: tags.name || tags.exit_to || null,
          highwayRef: tags['highway:ref'] || tags.highway_ref || tags['addr:street'] || null,
          direction,
          verificationStatus: 'osm_verified',
          osmElementUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
          osmElementType: el.type,
          osmElementId: el.id,
          osmTags,
        });
        continue;
      }

      const category = classifyOverpassElementCategory(tags);
      if (!category) continue;

      const provinceCode =
        normalizeProvinceCode(tags['addr:province'] || tags['addr:state'] || null) ?? fallbackProvince;
      const accessInfo = extractAccessInfo(tags);
      const feeInfo = extractFeeInfo(tags);
      const seasonalInfo = extractSeasonalInfo(tags);
      const amenityResult = buildAmenities(category, tags);

      locations.push({
        id: `osm-${el.type}-${el.id}`,
        name: defaultCategoryName(category, tags),
        category,
        subcategory: resolveSubcategory(category, tags),
        accessType: accessInfo.accessType,
        accessRaw: accessInfo.accessRaw,
        feeStatus: feeInfo.feeStatus,
        feeRaw: feeInfo.feeRaw,
        seasonalStatus: seasonalInfo.seasonalStatus,
        seasonalRaw: seasonalInfo.seasonalRaw,
        confirmedAttributes: amenityResult.confirmedAttributes,
        inferredAttributes: amenityResult.inferredAttributes,
        coordinates: { lat, lng },
        provinceCode,
        municipality: tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || null,
        address: formatAddress(tags),
        brand: tags.brand || null,
        operator: tags.operator || null,
        openingHours: tags.opening_hours || null,
        phone: tags.phone || tags['contact:phone'] || null,
        website: tags.website || tags['contact:website'] || null,
        evDetails: extractEvDetails(category, tags),
        highwayInfo: {
          exitNumber: tags.exit || tags['addr:exit'] || tags['junction:ref'] || null,
          highwayName: tags['addr:street'] || tags['highway:name'] || null,
          highwayRef: tags['highway:ref'] || tags.ref || null,
          junctionName: tags.junction_name || null,
        },
        amenities: amenityResult.amenities,
        verificationStatus: 'osm_verified',
        sourceLabel: 'OpenStreetMap (Live)',
        osmElementUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
        osmElementType: el.type,
        osmElementId: el.id,
        direction,
        osmTags,
        rawTagsCount: Object.keys(tags).length,
      });
    }

    return { locations, exits };
  }

  private async executeWithCacheAndQueue(
    cacheKey: string,
    areaLabel: string,
    query: string,
    options?: ServiceQueryOptions
  ): Promise<ServiceQueryResult> {
    const signal = options?.signal;
    const forceRefresh = Boolean(options?.forceRefresh);
    const queryTimestamp = new Date().toISOString();

    if (!forceRefresh) {
      const cached = this.getCacheEntry(cacheKey);
      if (cached) {
        const diag: OverpassQueryDiagnostics = {
          queryKey: cacheKey,
          areaLabel,
          fromCache: true,
          cachedAt: cached.cachedAt,
          attempts: [],
          totalDurationMs: 0,
          resultCount: cached.locations.length + cached.exits.length,
          sourceKind: 'live_overpass',
        };
        this.recordDiagnostic(diag);
        // Never mislabel cached records as newly verified live records
        const cachedLocations: HighwayServiceLocation[] = cached.locations.map((loc) => ({
          ...loc,
          sourceLabel: 'OpenStreetMap (Cached)',
          isCached: true,
        }));
        const cachedExits: HighwayExitNode[] = cached.exits.map((exit) => ({
          ...exit,
          sourceLabel: 'OpenStreetMap (Cached)',
        }));

        return {
          locations: cachedLocations,
          exits: cachedExits,
          sourceKind: 'live_overpass',
          sourceLabel: 'OpenStreetMap (Cached)',
          datasetVersion: null,
          snapshotDate: null,
          fromCache: true,
          cachedAt: cached.cachedAt,
          verificationStatus: 'osm_verified',
          queryTimestamp,
          diagnostics: diag,
        };
      }
    }

    if (signal?.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }

    let entry = !forceRefresh ? this.inFlight.get(cacheKey) : undefined;

    if (!entry) {
      const internalController = new AbortController();
      const promise = this.enqueueRequest(
        async (): Promise<ServiceQueryResult> => {
          const { response, diagnostics } = await this.runOverpassQuery(
            cacheKey,
            areaLabel,
            query,
            internalController.signal,
            options?.onProgress
          );
          const parsed = this.parseElements(response.elements ?? []);
          const cachedAt = new Date().toISOString();
          const liveLocations: HighwayServiceLocation[] = parsed.locations.map((loc) => ({
            ...loc,
            sourceLabel: 'OpenStreetMap (Live)',
            isCached: false,
          }));
          const liveExits: HighwayExitNode[] = parsed.exits.map((exit) => ({
            ...exit,
            sourceLabel: 'OpenStreetMap (Live)',
          }));

          this.memoryCache.set(cacheKey, {
            locations: liveLocations,
            exits: liveExits,
            cachedAt,
            ts: Date.now(),
          });
          this.persistCache();

          const liveDiag: OverpassQueryDiagnostics = {
            ...diagnostics,
            sourceKind: 'live_overpass',
          };

          return {
            locations: liveLocations,
            exits: liveExits,
            sourceKind: 'live_overpass',
            sourceLabel: 'OpenStreetMap (Live)',
            datasetVersion: null,
            snapshotDate: null,
            fromCache: false,
            cachedAt,
            verificationStatus: 'osm_verified',
            queryTimestamp: cachedAt,
            diagnostics: liveDiag,
          };
        },
        internalController.signal,
        options?.onProgress
      ).finally(() => {
        if (this.inFlight.get(cacheKey) === entry) {
          this.inFlight.delete(cacheKey);
        }
      });

      entry = {
        promise,
        controller: internalController,
        subscribers: 0,
      };
      this.inFlight.set(cacheKey, entry);
    }

    const activeEntry = entry;
    activeEntry.subscribers += 1;

    return new Promise<ServiceQueryResult>((resolve, reject) => {
      let settled = false;

      const onAbort = () => {
        if (settled) return;
        settled = true;
        activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
        if (activeEntry.subscribers === 0) {
          if (this.inFlight.get(cacheKey) === activeEntry) {
            this.inFlight.delete(cacheKey);
          }
          activeEntry.controller.abort();
        }
        reject(new DOMException('Aborted', 'AbortError'));
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      activeEntry.promise.then(
        (res) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
          resolve(res);
        },
        (err) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
          reject(err);
        }
      );
    });
  }

  async fetchInBounds(
    bounds: BoundingBox,
    options?: ServiceQueryOptions
  ): Promise<ServiceQueryResult> {
    const clamped = clampBoundingBox(bounds);
    const s = clamped.south.toFixed(3);
    const w = clamped.west.toFixed(3);
    const n = clamped.north.toFixed(3);
    const e = clamped.east.toFixed(3);

    const key = `bbox:${clamped.south.toFixed(2)},${clamped.west.toFixed(2)},${clamped.north.toFixed(2)},${clamped.east.toFixed(2)}`;
    const areaLabel = options?.areaLabel || `Viewport (${s}, ${w} → ${n}, ${e})`;

    // Single compact query covering all 16 categories + motorway junctions (nw for fast Overpass execution)
    const query = `
      [out:json][timeout:20][bbox:${s},${w},${n},${e}];
      (
        nw["amenity"~"^(fuel|charging_station|toilets|restaurant|fast_food|drinking_water|shower)$"];
        nw["amenity"="shelter"]["shelter_type"="picnic_shelter"];
        nw["man_made"="water_tap"]["drinking_water"!~"^(no|false|0|unpotable|not_potable)$"];
        nw["highway"~"^(rest_area|services)$"];
        nw["tourism"~"^(hotel|motel|picnic_site|viewpoint|attraction|camp_site|caravan_site)$"];
        nw["leisure"~"^(picnic_table|beach_resort|playground|park|nature_reserve)$"];
        nw["natural"="beach"];
        nw["boundary"="national_park"];
        node["highway"="motorway_junction"];
      );
      out center qt 220;
    `;

    return this.executeWithCacheAndQueue(key, areaLabel, query, options);
  }

  async fetchAlongRoute(
    routePoints: GeoPoint[],
    options?: ServiceQueryOptions
  ): Promise<ServiceQueryResult> {
    if (routePoints.length === 0) {
      const now = new Date().toISOString();
      const emptyDiag: OverpassQueryDiagnostics = {
        queryKey: 'rt:empty',
        areaLabel: options?.areaLabel || 'Route corridor',
        fromCache: false,
        cachedAt: null,
        attempts: [],
        totalDurationMs: 0,
        resultCount: 0,
        sourceKind: 'live_overpass',
      };
      return {
        locations: [],
        exits: [],
        sourceKind: 'live_overpass',
        sourceLabel: 'OpenStreetMap (Live)',
        datasetVersion: null,
        snapshotDate: null,
        fromCache: false,
        cachedAt: null,
        verificationStatus: 'osm_verified',
        queryTimestamp: now,
        diagnostics: emptyDiag,
      };
    }

    const corridorKm = normalizeCorridorKm(options?.corridorKm ?? 15);
    const corridorMeters = Math.min(35000, Math.max(2000, Math.round(corridorKm * 1000)));
    const paddingDeg = Math.min(0.4, Math.max(0.03, corridorKm / 111));

    const sampleCount = Math.min(5, Math.max(2, Math.ceil(routePoints.length / 60)));
    const sampled: GeoPoint[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const idx = Math.min(
        routePoints.length - 1,
        Math.round((i / (sampleCount - 1)) * (routePoints.length - 1))
      );
      sampled.push(routePoints[idx]);
    }

    const bbox = computeBoundingBox(routePoints, paddingDeg);
    const spanDeg = Math.max(bbox.north - bbox.south, bbox.east - bbox.west);

    let query = '';
    if (spanDeg <= 1.1) {
      const boxStr = `${bbox.south.toFixed(3)},${bbox.west.toFixed(3)},${bbox.north.toFixed(3)},${bbox.east.toFixed(3)}`;
      query = `
        [out:json][timeout:18][bbox:${boxStr}];
        (
          nw["amenity"~"^(fuel|charging_station|toilets|restaurant|fast_food|drinking_water|shower)$"];
          nw["amenity"="shelter"]["shelter_type"="picnic_shelter"];
          nw["man_made"="water_tap"]["drinking_water"!~"^(no|false|0|unpotable|not_potable)$"];
          nw["highway"~"^(rest_area|services)$"];
          nw["tourism"~"^(hotel|motel|picnic_site|viewpoint|attraction|camp_site|caravan_site)$"];
          nw["leisure"~"^(picnic_table|beach_resort|playground|park|nature_reserve)$"];
          nw["natural"="beach"];
          nw["boundary"="national_park"];
          node["highway"="motorway_junction"];
        );
        out center qt 220;
      `;
    } else {
      const aroundParts = sampled
        .map(
          (pt) => `
          nw(around:${corridorMeters},${pt.lat.toFixed(3)},${pt.lng.toFixed(3)})["amenity"~"^(fuel|charging_station|toilets|restaurant|fast_food|drinking_water|shower)$"];
          nw(around:${corridorMeters},${pt.lat.toFixed(3)},${pt.lng.toFixed(3)})["amenity"="shelter"]["shelter_type"="picnic_shelter"];
          nw(around:${corridorMeters},${pt.lat.toFixed(3)},${pt.lng.toFixed(3)})["man_made"="water_tap"]["drinking_water"!~"^(no|false|0|unpotable|not_potable)$"];
          nw(around:${corridorMeters},${pt.lat.toFixed(3)},${pt.lng.toFixed(3)})["highway"~"^(rest_area|services)$"];
          nw(around:${corridorMeters},${pt.lat.toFixed(3)},${pt.lng.toFixed(3)})["tourism"~"^(hotel|motel|picnic_site|viewpoint|attraction|camp_site|caravan_site)$"];
          nw(around:${corridorMeters},${pt.lat.toFixed(3)},${pt.lng.toFixed(3)})["leisure"~"^(picnic_table|beach_resort|playground|park|nature_reserve)$"];
          nw(around:${corridorMeters},${pt.lat.toFixed(3)},${pt.lng.toFixed(3)})["natural"="beach"];
          nw(around:${corridorMeters},${pt.lat.toFixed(3)},${pt.lng.toFixed(3)})["boundary"="national_park"];
          node(around:${corridorMeters},${pt.lat.toFixed(3)},${pt.lng.toFixed(3)})["highway"="motorway_junction"];
        `
        )
        .join('\n');

      query = `
        [out:json][timeout:20];
        (
          ${aroundParts}
        );
        out center qt 240;
      `;
    }

    const key = `rt:${sampled[0].lat.toFixed(2)},${sampled[0].lng.toFixed(2)}->${sampled[sampled.length - 1].lat.toFixed(2)},${sampled[sampled.length - 1].lng.toFixed(2)}:c${corridorKm}`;
    const areaLabel = options?.areaLabel || 'Active route corridor';
    return this.executeWithCacheAndQueue(key, areaLabel, query, options);
  }
}

export const overpassPoiService = new OverpassPoiProvider();
