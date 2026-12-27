export type ProvinceTerritoryCode =
  | 'AB'
  | 'BC'
  | 'MB'
  | 'NB'
  | 'NL'
  | 'NS'
  | 'NT'
  | 'NU'
  | 'ON'
  | 'PE'
  | 'QC'
  | 'SK'
  | 'YT';

export type RegionType = 'Province' | 'Territory';

export type DataVerificationStatus =
  | 'osm_verified'
  | 'osm_regional_snapshot'
  | 'sample_preview';

export type DataVerificationLabel =
  | 'verified'
  | 'official_source'
  | 'openstreetmap'
  | 'cached'
  | 'user_reported'
  | 'estimated'
  | 'unverified';

export type DataSourceKind = 'regional_pack' | 'live_overpass';

export interface CanadianRegion {
  code: ProvinceTerritoryCode;
  name: string;
  type: RegionType;
  capital: string;
  majorHubs: string[];
  center: GeoPoint;
  bounds: BoundingBox;
  defaultZoom: number;
  primaryHighways: string[];
  networkNote?: string;
}

export type ServiceCategory =
  | 'fuel'
  | 'restaurant'
  | 'hotel'
  | 'rest_area'
  | 'washroom'
  | 'ev_charging'
  | 'truck_stop'
  | 'drinking_water'
  | 'shower'
  | 'picnic_site'
  | 'beach'
  | 'park'
  | 'viewpoint'
  | 'attraction'
  | 'campsite'
  | 'playground';

export type FacilityAccessType =
  | 'public'
  | 'customers'
  | 'restricted'
  | 'private'
  | 'unknown';

export type FacilityFeeStatus = 'free' | 'paid' | 'unknown';

export type FacilitySeasonalStatus = 'year_round' | 'seasonal' | 'unknown';

export type AmenityAvailability = 'available' | 'not_available' | 'unavailable';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface AmenityBreakdown {
  washrooms: AmenityAvailability;
  fuel: AmenityAvailability;
  diesel: AmenityAvailability;
  evCharging: AmenityAvailability;
  truckParking: AmenityAvailability;
  food: AmenityAvailability;
  lodging: AmenityAvailability;
  open24Hours: AmenityAvailability;
  wheelchairAccessible: AmenityAvailability;
  wifi: AmenityAvailability;
  // Optional practical attributes (backwards-compatible with v1 regional packs)
  drinkingWater?: AmenityAvailability;
  showers?: AmenityAvailability;
  picnicTables?: AmenityAvailability;
  changingTable?: AmenityAvailability;
  parking?: AmenityAvailability;
}

export interface HighwayExitRef {
  exitNumber: string | null;
  highwayName: string | null;
  highwayRef: string | null;
  junctionName: string | null;
}

export type RouteDetourCategory =
  | 'on_route'
  | 'near_route'
  | 'significant_detour'
  | 'unknown_access';

export type RouteAccessStatus =
  | 'direct'
  | 'exit_required'
  | 'verify_access'
  | 'restricted';

export type ExitAssociationStatus =
  | 'explicit_osm'
  | 'corridor_match'
  | 'uncertain'
  | 'none';

export type ExitAssociationConfidence = 'high' | 'medium' | 'low' | 'none';

export type DirectionCompatibility = 'compatible' | 'opposite' | 'unknown';

export type RouteStopSortMode = 'progress' | 'ranked';

export interface RouteExitAssociation {
  status: ExitAssociationStatus;
  confidence: ExitAssociationConfidence;
  exitId: string | null;
  exitNumber: string | null;
  exitName: string | null;
  highwayRef: string | null;
  distanceToExitKm: number | null;
  label: string;
  reason: string;
}

export type RouteStopRelevanceTier =
  | 'direct_highway'
  | 'exit_associated'
  | 'nearby_navigation'
  | 'unknown_access'
  | 'too_far';

export interface RouteStopIntelligence {
  distanceFromOriginKm: number;
  distanceRemainingKm: number;
  routeProgressPercent: number;
  straightLineOffRouteKm: number;
  detourCategory: RouteDetourCategory;
  detourLabel: string;
  accessStatus: RouteAccessStatus;
  accessLabel: string;
  accessNote: string;
  relevanceTier?: RouteStopRelevanceTier;
  relevanceTierLabel?: string;
  isPrimaryHighwayStop?: boolean;
  isUrbanEndpointClutter?: boolean;
  directionCompatibility: DirectionCompatibility;
  routeBearingDeg: number | null;
  exitAssociation: RouteExitAssociation;
  rankScore: number;
  rankReasons: string[];
}

export interface HighwayServiceLocation {
  id: string;
  name: string;
  category: ServiceCategory;
  coordinates: GeoPoint;
  provinceCode: ProvinceTerritoryCode | null;
  municipality: string | null;
  address: string | null;
  brand: string | null;
  operator: string | null;
  openingHours: string | null;
  phone: string | null;
  website: string | null;
  evDetails: {
    connectorTypes: string[];
    capacity: string | null;
    maxOutputKw: string | null;
  } | null;
  highwayInfo: HighwayExitRef;
  amenities: AmenityBreakdown;
  verificationStatus: DataVerificationStatus;
  sourceLabel: string;
  datasetVersion?: string | null;
  snapshotDate?: string | null;
  isCached?: boolean;
  osmElementUrl?: string;
  osmElementType?: 'node' | 'way' | 'relation';
  osmElementId?: number;
  direction?: string | null;
  osmTags?: Record<string, string>;
  sourceAttribution?: string;
  rawTagsCount?: number;
  mergedSourceIds?: string[];
  mergedRecords?: Array<{
    id: string;
    osmElementType?: 'node' | 'way' | 'relation';
    osmElementId?: number;
    osmElementUrl?: string;
  }>;
  distanceFromReferenceKm?: number;
  routeProgressKm?: number;
  distanceOffRouteKm?: number;
  routeIntelligence?: RouteStopIntelligence;
  // Multi-source provider provenance (optional, backwards-compatible with existing OSM packs)
  dataProvider?: string;
  sourceUrl?: string | null;
  sourceIdentifier?: string | null;
  lastUpdatedAt?: string | null;
  lastVerifiedAt?: string | null;
  confidenceLabel?: DataVerificationLabel;
  // Phase 6 facility, access, fee, seasonality, and confirmed vs inferred attribute metadata
  subcategory?: string | null;
  accessType?: FacilityAccessType;
  accessRaw?: string | null;
  feeStatus?: FacilityFeeStatus;
  feeRaw?: string | null;
  seasonalStatus?: FacilitySeasonalStatus;
  seasonalRaw?: string | null;
  confirmedAttributes?: string[];
  inferredAttributes?: string[];
}

/**
 * Separate overlay schema for fuel price reporting.
 * Kept strictly isolated from OSM regional packs so regional averages or
 * licensed station feeds never mix with ODbL-1.0 records.
 */
export interface FuelPriceObservation {
  id: string;
  scope: 'station' | 'city_average' | 'regional_zone';
  locationId: string | null;
  provinceCode: ProvinceTerritoryCode;
  areaLabel: string;
  fuelType: 'regular' | 'midgrade' | 'premium' | 'diesel';
  priceCentsPerLitre: number;
  currency: 'CAD';
  dataProvider: string;
  sourceUrl: string | null;
  reportedAt: string;
  confidenceLabel: DataVerificationLabel;
  isRegulatedMax?: boolean;
}

/**
 * Separate overlay schema for future permitted restaurant rating feeds.
 * Respects provider attribution, expiry, and non-storage terms.
 */
export interface RestaurantRatingOverlay {
  locationId: string;
  providerName: string;
  providerPlaceId: string;
  ratingValue: number;
  ratingScale: number;
  reviewCount: number | null;
  attributionText: string;
  attributionUrl: string | null;
  fetchedAt: string;
  expiresAt: string;
}

/**
 * Separate live overlay schema for provincial/territorial 511 road events.
 * Never persisted into static offline OSM packs.
 */
export interface RoadConditionEvent {
  id: string;
  provinceCode: ProvinceTerritoryCode;
  eventType: 'closure' | 'construction' | 'incident' | 'weather' | 'advisory';
  severity: 'major' | 'moderate' | 'minor' | 'unknown';
  highwayRef: string | null;
  headline: string;
  description: string | null;
  coordinates: GeoPoint;
  dataProvider: string;
  sourceUrl: string | null;
  licenseLabel: string;
  updatedAt: string;
}

export interface HighwayExitNode {
  id: string;
  coordinates: GeoPoint;
  exitRef: string | null;
  name: string | null;
  highwayRef: string | null;
  direction?: string | null;
  verificationStatus: DataVerificationStatus;
  sourceLabel?: string;
  sourceAttribution?: string;
  datasetVersion?: string | null;
  snapshotDate?: string | null;
  osmElementUrl?: string;
  osmElementType?: 'node' | 'way' | 'relation';
  osmElementId?: number;
  osmTags?: Record<string, string>;
  distanceFromReferenceKm?: number;
  routeProgressKm?: number;
  distanceOffRouteKm?: number;
  distanceRemainingKm?: number;
  routeProgressPercent?: number;
  accessLabel?: string;
  isCorridorExit?: boolean;
  exitHighwaySource?: 'osm_explicit' | 'osm_way_relation' | 'route_corroborated' | 'none';
}

export interface GeocodeResult {
  id: string;
  displayName: string;
  shortName: string;
  provinceCode: ProvinceTerritoryCode | null;
  coordinates: GeoPoint;
  source: 'nominatim_osm' | 'regional_hub';
}

export interface RouteStepSummary {
  instruction: string;
  highwayRef: string | null;
  roadName: string | null;
  distanceKm: number;
  durationMinutes: number;
  coordinates: GeoPoint;
}

export interface RouteData {
  id: string;
  origin: GeocodeResult;
  destination: GeocodeResult;
  distanceKm: number;
  durationMinutes: number;
  geometry: GeoPoint[];
  highwayCorridors: string[];
  steps: RouteStepSummary[];
  sourceLabel: string;
  fetchedAt: string;
}

export interface SavedRoute {
  id: string;
  label: string;
  origin: GeocodeResult;
  destination: GeocodeResult;
  distanceKm: number;
  durationMinutes: number;
  savedAt: string;
}

export type DistanceUnit = 'km' | 'mi';
export type DrivingTheme = 'light' | 'dark';
export type NavTab = 'explore' | 'map' | 'search' | 'saved' | 'settings';

export interface AppSettings {
  distanceUnit: DistanceUnit;
  theme: DrivingTheme;
  defaultRegion: ProvinceTerritoryCode | null;
  includeSamplePreview: boolean;
  showExitsOnMap: boolean;
}

export type GeolocationPermissionState =
  | 'idle'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'error';

export interface UserLocationState {
  status: GeolocationPermissionState;
  coordinates: GeoPoint | null;
  accuracyMeters: number | null;
  errorMessage: string | null;
  updatedAt: string | null;
  isOutsideCanada?: boolean;
}

export interface CorridorPreset {
  id: string;
  title: string;
  provinceLabel: string;
  highwayLabel: string;
  originName: string;
  originProvince: ProvinceTerritoryCode;
  originCoords: GeoPoint;
  destinationName: string;
  destinationProvince: ProvinceTerritoryCode;
  destinationCoords: GeoPoint;
}

export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export type OverpassErrorCategory =
  | 'none'
  | 'server_overload'
  | 'timeout'
  | 'invalid_query'
  | 'rate_limit'
  | 'endpoint_unavailable'
  | 'network_error'
  | 'invalid_response'
  | 'aborted';

export interface OverpassAttemptDiagnostic {
  endpoint: string;
  status: number | null;
  durationMs: number;
  queryBytes: number;
  errorCategory: OverpassErrorCategory;
  failureReason: string | null;
  timestamp: string;
}

export interface OverpassQueryDiagnostics {
  queryKey: string;
  areaLabel: string;
  fromCache: boolean;
  cachedAt: string | null;
  attempts: OverpassAttemptDiagnostic[];
  totalDurationMs: number;
  resultCount: number;
  sourceKind?: DataSourceKind;
  note?: string | null;
}

export interface OverpassProgressInfo {
  stage: 'queued' | 'querying' | 'retrying' | 'fallback';
  message: string;
  endpoint?: string;
}

export interface ServiceQueryOptions {
  signal?: AbortSignal;
  forceRefresh?: boolean;
  areaLabel?: string;
  regionCode?: ProvinceTerritoryCode | null;
  strictRegion?: boolean;
  corridorKm?: number;
  preferLive?: boolean;
  supplementWithLive?: boolean;
  onProgress?: (info: OverpassProgressInfo) => void;
}

export interface ServiceQueryResult {
  locations: HighwayServiceLocation[];
  exits: HighwayExitNode[];
  sourceKind: DataSourceKind;
  sourceLabel: string;
  datasetVersion: string | null;
  snapshotDate: string | null;
  fromCache: boolean;
  cachedAt: string | null;
  verificationStatus: Exclude<DataVerificationStatus, 'sample_preview'>;
  queryTimestamp: string;
  diagnostics: OverpassQueryDiagnostics;
}

export interface ProviderStatus {
  id: string;
  name: string;
  kind: DataSourceKind;
  available: boolean;
  reason?: string;
  installedRegions?: ProvinceTerritoryCode[];
  healthyEndpoints?: number;
  totalEndpoints?: number;
  checkedAt: string;
}

export type RegionalDatasetInstallStatus =
  | 'not_installed'
  | 'downloading'
  | 'installed'
  | 'error';

export interface RegionalDatasetMetadata {
  regionCode: ProvinceTerritoryCode;
  regionName: string;
  installStatus: RegionalDatasetInstallStatus;
  datasetVersion: string | null;
  snapshotDate: string | null;
  recordCount: number;
  exitCount: number;
  byteSize: number;
  installedAt: string | null;
  updatedAt: string | null;
  errorMessage: string | null;
}

export interface RegionalDatasetManifestEntry {
  regionCode: ProvinceTerritoryCode;
  regionName?: string;
  fileName?: string;
  datasetVersion: string;
  snapshotDate: string;
  osmSnapshotTimestamp?: string | null;
  downloadUrl: string;
  sha256: string | null;
  byteSize: number;
  uncompressedByteSize?: number;
  recordCount: number;
  exitCount: number;
  totalRecords?: number;
  recordsByCategory?: Record<string, number>;
  license?: string;
  attribution?: string;
  status?: 'generated' | 'unavailable' | 'failed';
  updatedAt: string;
}

export interface RegionalDatasetNationalTotals {
  uniqueRecordCount: number;
  uniqueExitCount: number;
  uniqueTotalRecords: number;
  uniqueRecordsByCategory: Record<string, number>;
  categoryConflictCount?: number;
  duplicateLocationCopies?: number;
  duplicateExitCopies?: number;
  deduplicationKey?: 'osm_element_type_and_id';
}

export interface RegionalDatasetManifest {
  schemaVersion?: number;
  generatedAt?: string;
  license?: {
    id: string;
    name?: string;
    url?: string;
    attribution?: string;
    derivedDatabaseNotice?: string;
  };
  availableCount?: number;
  unavailableCount?: number;
  nationalTotals?: RegionalDatasetNationalTotals;
  regions: RegionalDatasetManifestEntry[];
}

export interface RegionalDatasetPack {
  regionCode: ProvinceTerritoryCode;
  datasetVersion: string;
  snapshotDate: string;
  osmSnapshotTimestamp?: string | null;
  updatedAt: string;
  license?: string;
  attribution?: string;
  derivedDatabaseNotice?: string;
  locations: HighwayServiceLocation[];
  exits: HighwayExitNode[];
}

export interface MissingRegionPackInfo {
  regionCode: ProvinceTerritoryCode;
  regionName: string;
  byteSize: number | null;
  recordCount: number | null;
  exitCount: number | null;
  availableForDownload: boolean;
}
