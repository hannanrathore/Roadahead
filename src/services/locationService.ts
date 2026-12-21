import { REGION_BY_CODE } from '../data/canadianRegions';
import { SAMPLE_INTERFACE_LOCATIONS } from '../data/sampleInterfaceData';
import type {
  AppSettings,
  BoundingBox,
  DataSourceKind,
  DataVerificationStatus,
  GeoPoint,
  HighwayExitNode,
  HighwayServiceLocation,
  OverpassProgressInfo,
  OverpassQueryDiagnostics,
  ProviderStatus,
  ProvinceTerritoryCode,
  RouteData,
  RouteStopSortMode,
  SavedRoute,
  ServiceCategory,
} from '../types/roadahead';
import {
  buildLocalViewportBounds,
  haversineDistanceKm,
} from './geoUtils';
import {
  applyRouteIntelligenceToStops,
  DEFAULT_ROUTE_CORRIDOR_KM,
  enrichExitsWithRouteIntelligence,
} from './routeIntelligence';
import { deduplicateConservativeLocations } from './stopDeduplication';
import { CompositeServiceProvider } from './providers/compositeServiceProvider';
import { overpassPoiService } from './providers/overpassPoiService';
import { regionalDatasetProvider } from './providers/regionalDatasetProvider';

export const compositeServiceProvider = new CompositeServiceProvider({
  regionalProvider: regionalDatasetProvider,
  liveProvider: overpassPoiService,
});

export async function getHighwayDataProviderStatus(): Promise<ProviderStatus> {
  return compositeServiceProvider.getProviderStatus();
}

const STORAGE_KEYS = {
  SAVED_LOCATIONS: 'roadahead_saved_locations_v1',
  SAVED_ROUTES: 'roadahead_saved_routes_v1',
  SETTINGS: 'roadahead_settings_v3',
  LEGACY_SETTINGS_V2: 'roadahead_settings_v2',
  LEGACY_SETTINGS_V1: 'roadahead_settings_v1',
};

export const DEFAULT_SETTINGS: AppSettings = {
  distanceUnit: 'km',
  theme: 'light',
  defaultRegion: null,
  includeSamplePreview: false,
  showExitsOnMap: true,
};

export const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  fuel: 'Fuel',
  ev_charging: 'EV Charging',
  rest_area: 'Rest Areas',
  washroom: 'Washrooms',
  restaurant: 'Restaurants',
  hotel: 'Hotels',
  truck_stop: 'Truck Stops',
  drinking_water: 'Drinking Water',
  shower: 'Showers',
  picnic_site: 'Picnic Sites',
  beach: 'Beaches',
  park: 'Parks',
  viewpoint: 'Viewpoints',
  attraction: 'Attractions',
  campsite: 'Campsites',
  playground: 'Playgrounds',
};

function sanitizeUserPreferences(raw: Partial<AppSettings>): Omit<AppSettings, 'defaultRegion'> {
  return {
    distanceUnit: raw.distanceUnit === 'mi' ? 'mi' : 'km',
    theme: raw.theme === 'dark' ? 'dark' : 'light',
    includeSamplePreview:
      typeof raw.includeSamplePreview === 'boolean'
        ? raw.includeSamplePreview
        : DEFAULT_SETTINGS.includeSamplePreview,
    showExitsOnMap:
      typeof raw.showExitsOnMap === 'boolean'
        ? raw.showExitsOnMap
        : DEFAULT_SETTINGS.showExitsOnMap,
  };
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      const validRegion =
        parsed.defaultRegion && parsed.defaultRegion in REGION_BY_CODE
          ? parsed.defaultRegion
          : null;
      return {
        ...sanitizeUserPreferences(parsed),
        defaultRegion: validRegion,
      };
    }

    const legacyV2Raw = localStorage.getItem(STORAGE_KEYS.LEGACY_SETTINGS_V2);
    const legacyV1Raw = localStorage.getItem(STORAGE_KEYS.LEGACY_SETTINGS_V1);
    const legacySource = legacyV2Raw ?? legacyV1Raw;

    if (legacySource) {
      const legacy = JSON.parse(legacySource) as Partial<AppSettings>;
      const migrated: AppSettings = {
        ...sanitizeUserPreferences(legacy),
        // Always clear legacy defaultRegion ('AB') on upgrade so Canada remains the default
        defaultRegion: null,
      };
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(migrated));
      localStorage.removeItem(STORAGE_KEYS.LEGACY_SETTINGS_V2);
      localStorage.removeItem(STORAGE_KEYS.LEGACY_SETTINGS_V1);
      return migrated;
    }

    return DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadSavedLocations(): HighwayServiceLocation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SAVED_LOCATIONS);
    if (!raw) return [];
    return JSON.parse(raw) as HighwayServiceLocation[];
  } catch {
    return [];
  }
}

export function saveSavedLocations(locations: HighwayServiceLocation[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SAVED_LOCATIONS, JSON.stringify(locations));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadSavedRoutes(): SavedRoute[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SAVED_ROUTES);
    if (!raw) return [];
    return JSON.parse(raw) as SavedRoute[];
  } catch {
    return [];
  }
}

export function saveSavedRoutes(routes: SavedRoute[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SAVED_ROUTES, JSON.stringify(routes));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function enrichLocationsWithContext(
  locations: HighwayServiceLocation[],
  referencePoint: GeoPoint,
  activeRoute: RouteData | null,
  includeSamplePreview: boolean,
  regionFilter?: ProvinceTerritoryCode | null,
  routeOptions?: {
    exits?: HighwayExitNode[];
    selectedCategory?: ServiceCategory | 'all';
    corridorKm?: number;
    sortMode?: RouteStopSortMode;
  }
): HighwayServiceLocation[] {
  let pool = [...locations];

  if (includeSamplePreview) {
    const sampleSubset = regionFilter
      ? SAMPLE_INTERFACE_LOCATIONS.filter((s) => s.provinceCode === regionFilter)
      : SAMPLE_INTERFACE_LOCATIONS;
    pool = [...pool, ...sampleSubset];
  }

  const withRefDistance = pool.map((loc) => ({
    ...loc,
    distanceFromReferenceKm: haversineDistanceKm(referencePoint, loc.coordinates),
  }));

  if (activeRoute && activeRoute.geometry.length > 1) {
    const intelligent = applyRouteIntelligenceToStops({
      locations: withRefDistance,
      exits: routeOptions?.exits ?? [],
      route: activeRoute,
      selectedCategory: routeOptions?.selectedCategory ?? 'all',
      corridorKm: routeOptions?.corridorKm ?? DEFAULT_ROUTE_CORRIDOR_KM,
      sortMode: routeOptions?.sortMode ?? 'progress',
    });
    return intelligent.locations;
  }

  const deduped = deduplicateConservativeLocations(withRefDistance);
  return deduped.locations
    .map((loc) => ({
      ...loc,
      distanceOffRouteKm: undefined,
      routeProgressKm: undefined,
      routeIntelligence: undefined,
    }))
    .sort(
      (a, b) => (a.distanceFromReferenceKm ?? Infinity) - (b.distanceFromReferenceKm ?? Infinity)
    );
}

export function enrichExitsWithContext(
  exits: HighwayExitNode[],
  referencePoint: GeoPoint,
  activeRoute: RouteData | null
): HighwayExitNode[] {
  const withRefDistance = exits.map((ex) => ({
    ...ex,
    distanceFromReferenceKm: haversineDistanceKm(referencePoint, ex.coordinates),
  }));

  if (activeRoute && activeRoute.geometry.length > 1) {
    return enrichExitsWithRouteIntelligence(withRefDistance, activeRoute);
  }

  return withRefDistance.sort(
    (a, b) => (a.distanceFromReferenceKm ?? Infinity) - (b.distanceFromReferenceKm ?? Infinity)
  );
}

export async function discoverHighwayServices(params: {
  center: GeoPoint;
  bounds?: BoundingBox | null;
  activeRoute: RouteData | null;
  includeSamplePreview: boolean;
  regionCode?: ProvinceTerritoryCode | null;
  strictRegion?: boolean;
  corridorKm?: number;
  selectedCategory?: ServiceCategory | 'all';
  sortMode?: RouteStopSortMode;
  forceRefresh?: boolean;
  preferLive?: boolean;
  areaLabel?: string;
  onProgress?: (info: OverpassProgressInfo) => void;
  signal?: AbortSignal;
}): Promise<{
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
}> {
  const {
    center,
    bounds,
    activeRoute,
    includeSamplePreview,
    regionCode,
    strictRegion,
    corridorKm,
    selectedCategory,
    sortMode,
    forceRefresh,
    preferLive,
    areaLabel,
    onProgress,
    signal,
  } = params;

  const targetBounds = bounds ?? buildLocalViewportBounds(center);

  const raw = activeRoute
    ? await compositeServiceProvider.fetchAlongRoute(activeRoute.geometry, {
        signal,
        forceRefresh,
        preferLive,
        regionCode,
        corridorKm,
        areaLabel,
        onProgress,
      })
    : await compositeServiceProvider.fetchInBounds(targetBounds, {
        signal,
        forceRefresh,
        preferLive,
        regionCode,
        strictRegion,
        areaLabel,
        onProgress,
      });

  // Fill province fallback only when exploring a specific known Canadian province/territory
  const normalizedLocations = raw.locations.map((loc) => ({
    ...loc,
    provinceCode: loc.provinceCode ?? regionCode ?? null,
  }));

  const enrichedExits = enrichExitsWithContext(raw.exits, center, activeRoute);

  return {
    locations: enrichLocationsWithContext(
      normalizedLocations,
      center,
      activeRoute,
      includeSamplePreview,
      regionCode,
      {
        exits: enrichedExits,
        selectedCategory,
        corridorKm,
        sortMode,
      }
    ),
    exits: enrichedExits,
    sourceKind: raw.sourceKind,
    sourceLabel: raw.sourceLabel,
    datasetVersion: raw.datasetVersion,
    snapshotDate: raw.snapshotDate,
    fromCache: raw.fromCache,
    cachedAt: raw.cachedAt,
    verificationStatus: raw.verificationStatus,
    queryTimestamp: raw.queryTimestamp,
    diagnostics: raw.diagnostics,
  };
}
