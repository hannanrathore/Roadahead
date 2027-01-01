import {
  AlertCircle,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  RotateCcw,
  Route,
  Signpost,
  X,
  ZoomIn,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { REGION_BY_CODE } from '../../data/canadianRegions';
import type { InstallProgressInfo } from '../../services/datasets/regionalDatasetManager';
import { formatDistance, formatDuration } from '../../services/geoUtils';
import { CATEGORY_LABELS } from '../../services/locationService';
import {
  DEFAULT_ROUTE_CORRIDOR_KM,
  ROUTE_CORRIDOR_OPTIONS_KM,
} from '../../services/routeIntelligence';
import type {
  DataSourceKind,
  DistanceUnit,
  GeoPoint,
  HighwayExitNode,
  HighwayServiceLocation,
  MissingRegionPackInfo,
  OverpassProgressInfo,
  ProvinceTerritoryCode,
  RouteData,
  RouteStopSortMode,
  ServiceCategory,
  UserLocationState,
} from '../../types/roadahead';
import { CanadaMap, type MapViewportSnapshot } from '../map/CanadaMap';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { ActiveJourneyBar } from '../route/ActiveJourneyBar';
import { CategoryFilterBar } from '../services/CategoryFilterBar';
import { ServiceListItem } from '../services/ServiceListItem';
import {
  liveJourneyService,
  type JourneyStatus,
} from '../../services/liveJourneyService';

interface MapExploreViewProps {
  mapCenter: GeoPoint;
  mapZoom: number;
  selectedRegion: ProvinceTerritoryCode | null;
  hasActiveAreaQuery: boolean;
  scanAreaLabel: string | null;
  scanProgress: OverpassProgressInfo | null;
  zoomRequiredMessage: string | null;
  dataFromCache: boolean;
  dataCachedAt: string | null;
  dataSourceKind?: DataSourceKind | null;
  dataSourceLabel?: string | null;
  dataSnapshotDate?: string | null;
  locations: HighwayServiceLocation[];
  exits: HighwayExitNode[];
  showExits: boolean;
  selectedCategory: ServiceCategory | 'all';
  selectedLocationId: string | null;
  activeRoute: RouteData | null;
  routeRegions?: ProvinceTerritoryCode[];
  routeCorridorKm?: number;
  routeSortMode?: RouteStopSortMode;
  nextRelevantStop?: HighwayServiceLocation | null;
  isRouteSaved: boolean;
  userLocation: UserLocationState;
  isLoadingServices: boolean;
  servicesError: string | null;
  missingRegionPacks?: MissingRegionPackInfo[];
  packInstallProgress?: InstallProgressInfo | null;
  packInstallError?: string | null;
  distanceUnit: DistanceUnit;
  includeSamplePreview: boolean;
  onSelectCategory: (category: ServiceCategory | 'all') => void;
  onSelectLocation: (loc: HighwayServiceLocation) => void;
  onChangeRouteCorridorKm?: (km: number) => void;
  onChangeRouteSortMode?: (mode: RouteStopSortMode) => void;
  onOpenRoutePlanner: () => void;
  onOpenRegionSelector: () => void;
  onDownloadRegionPack?: (regionCode: ProvinceTerritoryCode) => void;
  onOpenRegionalDatasets?: () => void;
  onClearRoute: () => void;
  onSaveRoute: (route: RouteData) => void;
  onRequestUserLocation: () => void;
  onResetCanadaView: () => void;
  onRetryLoadServices: () => void;
  onRefreshLive: () => void;
  onZoomInAndScan: () => void;
  onQuickSelectHub: (hubName: string, provinceCode: ProvinceTerritoryCode) => void;
  onScanArea: (viewport: MapViewportSnapshot) => void;
  onViewportChange?: (viewport: MapViewportSnapshot) => void;
}

const OUTDOOR_AND_FACILITY_CATEGORIES = new Set<ServiceCategory>([
  'drinking_water',
  'shower',
  'picnic_site',
  'beach',
  'park',
  'viewpoint',
  'attraction',
  'campsite',
  'playground',
]);

function formatCorridorOption(km: number, unit: DistanceUnit): string {
  if (unit === 'mi') {
    return `${Math.max(1, Math.round(km * 0.621371))} mi`;
  }
  return `${km} km`;
}

function formatPackSize(bytes: number | null): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function MapExploreView({
  mapCenter,
  mapZoom,
  selectedRegion,
  hasActiveAreaQuery,
  scanAreaLabel,
  scanProgress,
  zoomRequiredMessage,
  dataFromCache,
  dataCachedAt,
  dataSourceKind,
  dataSourceLabel,
  dataSnapshotDate,
  locations,
  exits,
  showExits,
  selectedCategory,
  selectedLocationId,
  activeRoute,
  routeRegions = [],
  routeCorridorKm = DEFAULT_ROUTE_CORRIDOR_KM,
  routeSortMode = 'progress',
  nextRelevantStop = null,
  isRouteSaved,
  userLocation,
  isLoadingServices,
  servicesError,
  missingRegionPacks = [],
  packInstallProgress = null,
  packInstallError = null,
  distanceUnit,
  includeSamplePreview,
  onSelectCategory,
  onSelectLocation,
  onChangeRouteCorridorKm,
  onChangeRouteSortMode,
  onOpenRoutePlanner,
  onOpenRegionSelector,
  onDownloadRegionPack,
  onOpenRegionalDatasets,
  onClearRoute,
  onSaveRoute,
  onRequestUserLocation,
  onResetCanadaView,
  onRetryLoadServices,
  onRefreshLive,
  onZoomInAndScan,
  onQuickSelectHub,
  onScanArea,
  onViewportChange,
}: MapExploreViewProps) {
  const [mobileSheetExpanded, setMobileSheetExpanded] = useState(false);
  const [activeSubList, setActiveSubList] = useState<'services' | 'exits'>('services');
  const [visibleServiceCount, setVisibleServiceCount] = useState(100);
  const [visibleExitCount, setVisibleExitCount] = useState(100);
  const [journeyStatus, setJourneyStatus] = useState<JourneyStatus>(
    () => liveJourneyService.getState().status
  );

  useEffect(() => {
    return liveJourneyService.subscribe((s) => setJourneyStatus(s.status));
  }, []);

  const isWaitingForGps = journeyStatus === 'waiting_for_gps';
  const isGpsUnavailable = journeyStatus === 'gps_unavailable';
  const isJourneyActive =
    isWaitingForGps ||
    isGpsUnavailable ||
    journeyStatus === 'navigating' ||
    journeyStatus === 'paused' ||
    journeyStatus === 'off_route';

  const [routeScopeMode, setRouteScopeMode] = useState<'highway' | 'all'>('highway');
  const [showOffCorridorExits, setShowOffCorridorExits] = useState(false);

  useEffect(() => {
    setVisibleServiceCount(100);
  }, [locations, selectedCategory, activeRoute, routeScopeMode]);

  useEffect(() => {
    setRouteScopeMode('highway');
    setShowOffCorridorExits(false);
  }, [activeRoute?.id]);

  useEffect(() => {
    setVisibleExitCount(100);
  }, [exits, activeRoute, showOffCorridorExits]);

  const region = selectedRegion ? REGION_BY_CODE[selectedRegion] : null;

  const primaryHighwayLocations = useMemo(() => {
    if (!activeRoute) return locations;
    return locations.filter(
      (l) =>
        l.verificationStatus === 'sample_preview' ||
        l.routeIntelligence?.isPrimaryHighwayStop !== false
    );
  }, [locations, activeRoute]);

  const nearbyAlternativeCount = activeRoute
    ? Math.max(0, locations.length - primaryHighwayLocations.length)
    : 0;

  const scopedLocations = useMemo(() => {
    if (!activeRoute) return locations;
    if (routeScopeMode === 'highway' && primaryHighwayLocations.length > 0) {
      return primaryHighwayLocations;
    }
    return locations;
  }, [activeRoute, routeScopeMode, primaryHighwayLocations, locations]);

  const corridorExits = useMemo(() => {
    if (!activeRoute) return exits;
    return exits.filter((ex) => ex.isCorridorExit !== false);
  }, [exits, activeRoute]);

  const offCorridorExitsCount = activeRoute
    ? Math.max(0, exits.length - corridorExits.length)
    : 0;

  const displayedExits = useMemo(() => {
    if (!activeRoute) return exits;
    return showOffCorridorExits ? exits : corridorExits;
  }, [activeRoute, showOffCorridorExits, exits, corridorExits]);

  const isOutdoorOrFacilitySelected =
    selectedCategory !== 'all' && OUTDOOR_AND_FACILITY_CATEGORIES.has(selectedCategory);

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<ServiceCategory | 'all', number>> = {
      all: scopedLocations.length,
    };
    const scopedIds = new Set<string>();
    for (const loc of scopedLocations) {
      scopedIds.add(loc.id);
      counts[loc.category] = (counts[loc.category] ?? 0) + 1;
    }
    // Surface full corridor availability for outdoor/practical categories so users know they can filter them
    if (activeRoute && routeScopeMode === 'highway') {
      for (const loc of locations) {
        if (OUTDOOR_AND_FACILITY_CATEGORIES.has(loc.category) && !scopedIds.has(loc.id)) {
          counts[loc.category] = (counts[loc.category] ?? 0) + 1;
        }
      }
    }
    return counts;
  }, [scopedLocations, activeRoute, routeScopeMode, locations]);

  const filteredLocations = useMemo(() => {
    if (selectedCategory === 'all') return scopedLocations;
    // When explicitly filtering for an outdoor/practical category along a route, search the full corridor
    const pool = activeRoute && isOutdoorOrFacilitySelected ? locations : scopedLocations;
    return pool.filter((l) => l.category === selectedCategory);
  }, [scopedLocations, selectedCategory, activeRoute, isOutdoorOrFacilitySelected, locations]);

  const hasServiceErrorState = Boolean(
    !isLoadingServices && servicesError && locations.length === 0
  );
  const downloadableMissingPacks = useMemo(
    () => missingRegionPacks.filter((pack) => pack.availableForDownload),
    [missingRegionPacks]
  );

  const listHeaderTitle = hasServiceErrorState
    ? activeRoute
      ? 'Route Services Unavailable'
      : region
      ? `Services Unavailable · ${region.code}`
      : 'Services Unavailable'
    : activeRoute
    ? `Upcoming Along Route (${filteredLocations.length})`
    : region
    ? `Highway Services · ${region.code} (${filteredLocations.length})`
    : hasActiveAreaQuery
    ? `Highway Services · Canada (${filteredLocations.length})`
    : 'Canada Overview';

  const isIdleOverview =
    !activeRoute &&
    !region &&
    !hasActiveAreaQuery &&
    !isLoadingServices &&
    !servicesError &&
    !zoomRequiredMessage;

  const formattedCachedTime = useMemo(() => {
    if (!dataCachedAt) return null;
    try {
      return new Date(dataCachedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return null;
    }
  }, [dataCachedAt]);

  const renderPanelContent = (compact = false) => (
    <div className="flex flex-col h-full min-h-0">
      {/* Sub-toggle for Services vs Exits + Sort & Refresh */}
      <div className="px-4 py-2.5 border-b border-[var(--ra-border-soft)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--ra-sage)] border border-[var(--ra-border-soft)]">
          <button
            type="button"
            onClick={() => setActiveSubList('services')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              activeSubList === 'services'
                ? 'bg-[var(--ra-surface)] text-[var(--ra-ink)] shadow-xs'
                : 'text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]'
            }`}
          >
            {hasServiceErrorState ? 'Services' : `Services (${filteredLocations.length})`}
          </button>
          <button
            type="button"
            onClick={() => setActiveSubList('exits')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              activeSubList === 'exits'
                ? 'bg-[var(--ra-surface)] text-[var(--ra-ink)] shadow-xs'
                : 'text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]'
            }`}
          >
            {hasServiceErrorState ? 'Exits' : `Exits (${displayedExits.length})`}
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeRoute && activeSubList === 'services' && onChangeRouteSortMode && (
            <div
              role="group"
              aria-label="Route stop sorting"
              className="flex items-center p-0.5 rounded-lg bg-[var(--ra-sage)] border border-[var(--ra-border-soft)]"
            >
              <button
                type="button"
                onClick={() => onChangeRouteSortMode('progress')}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  routeSortMode === 'progress'
                    ? 'bg-[var(--ra-surface)] text-[var(--ra-ink)] shadow-xs'
                    : 'text-[var(--ra-ink-muted)]'
                }`}
              >
                Upcoming
              </button>
              <button
                type="button"
                onClick={() => onChangeRouteSortMode('ranked')}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  routeSortMode === 'ranked'
                    ? 'bg-[var(--ra-surface)] text-[var(--ra-ink)] shadow-xs'
                    : 'text-[var(--ra-ink-muted)]'
                }`}
              >
                Top Ranked
              </button>
            </div>
          )}

          {(hasActiveAreaQuery || activeRoute) && !zoomRequiredMessage && (
            <button
              type="button"
              onClick={onRefreshLive}
              disabled={isLoadingServices}
              title="Refresh live OpenStreetMap services (bypass cache)"
              aria-label="Refresh highway services"
              className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingServices ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Optional northern/remote territory advisory */}
      {!activeRoute && region?.networkNote && !compact && (
        <div className="mx-4 mt-3 p-3 rounded-xl bg-[var(--ra-sage)]/70 border border-[var(--ra-border-soft)] text-xs text-[var(--ra-ink-muted)]">
          <span className="font-semibold text-[var(--ra-ink)]">{region.name}: </span>
          {region.networkNote}
        </div>
      )}

      {/* Mobile expanded corridor controls, category filters during journey & safety note */}
      {activeRoute && !compact && (
        <div className="lg:hidden mx-4 mt-2.5 p-2.5 rounded-xl bg-[var(--ra-forest-soft)] border border-[var(--ra-forest)]/25 space-y-2">
          {isJourneyActive && (
            <div className="pb-1">
              <CategoryFilterBar
                selectedCategory={selectedCategory}
                onSelectCategory={onSelectCategory}
                counts={categoryCounts}
              />
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--ra-ink)]">
              Corridor
              {routeRegions.length > 0 ? ` · ${routeRegions.join(' · ')}` : ''}
            </span>
            {onChangeRouteCorridorKm && (
              <div className="flex items-center gap-1">
                {ROUTE_CORRIDOR_OPTIONS_KM.map((km) => (
                  <button
                    key={km}
                    type="button"
                    onClick={() => onChangeRouteCorridorKm(km)}
                    className={`px-2 py-1 rounded-md text-[11px] font-mono tabular-nums font-semibold transition-colors ${
                      routeCorridorKm === km
                        ? 'bg-[var(--ra-forest)] text-white'
                        : 'bg-[var(--ra-surface)] border border-[var(--ra-border)] text-[var(--ra-ink-muted)]'
                    }`}
                  >
                    {formatCorridorOption(km, distanceUnit)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="text-[11px] text-[var(--ra-ink-muted)]">
            Review stops while parked · verify road signs &amp; exit ramps
          </p>
        </div>
      )}

      {includeSamplePreview && (
        <div className="mx-4 mt-2.5 px-3 py-2 rounded-xl bg-[var(--ra-amber-soft)] border border-[var(--ra-amber)]/35 text-[11px] text-[var(--ra-ink)]">
          Sample UI Preview entries are enabled in Settings and clearly labeled as unverified.
        </div>
      )}

      {dataFromCache && !isLoadingServices && !servicesError && !compact && (
        <div className="mx-4 mt-2.5 px-3 py-2 rounded-xl bg-[var(--ra-teal-soft)] border border-[var(--ra-teal)]/30 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Database className="w-3.5 h-3.5 text-[var(--ra-forest-text)] shrink-0" />
            <p className="text-[11px] text-[var(--ra-ink)] truncate">
              Cached OpenStreetMap data{formattedCachedTime ? ` (${formattedCachedTime})` : ''} · may not be current
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshLive}
            className="text-[11px] font-semibold text-[var(--ra-forest-text)] hover:underline shrink-0"
          >
            Refresh Live
          </button>
        </div>
      )}

      {dataSourceKind === 'regional_pack' && !dataFromCache && !isLoadingServices && !servicesError && (
        <div className="mx-4 mt-2.5 px-3 py-2 rounded-xl bg-[var(--ra-teal-soft)] border border-[var(--ra-teal)]/30 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Database className="w-3.5 h-3.5 text-[var(--ra-forest-text)] shrink-0" />
            <p className="text-[11px] text-[var(--ra-ink)] truncate">
              {dataSourceLabel || 'Regional OSM Snapshot'}
              {dataSnapshotDate ? ` (${dataSnapshotDate})` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshLive}
            className="text-[11px] font-semibold text-[var(--ra-forest-text)] hover:underline shrink-0"
          >
            Refresh Live
          </button>
        </div>
      )}

      {activeRoute &&
        dataSourceKind === 'live_overpass' &&
        !dataFromCache &&
        !isLoadingServices &&
        !servicesError &&
        !compact && (
          <div className="mx-4 mt-2.5 px-3 py-2 rounded-xl bg-[var(--ra-forest-soft)] border border-[var(--ra-forest)]/25 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Database className="w-3.5 h-3.5 text-[var(--ra-forest-text)] shrink-0" />
              <p className="text-[11px] text-[var(--ra-ink)] truncate">
                {dataSourceLabel || 'Live OpenStreetMap Query'}
              </p>
            </div>
          </div>
        )}

      {activeRoute &&
        !isLoadingServices &&
        !servicesError &&
        !compact &&
        downloadableMissingPacks.length > 0 && (
          <div className="mx-4 mt-2.5 px-3 py-2 rounded-xl bg-[var(--ra-amber-soft)] border border-[var(--ra-amber)]/35 flex items-center justify-between gap-2">
            <p className="text-[11px] text-[var(--ra-ink)] min-w-0">
              Offline dataset not installed for{' '}
              <span className="font-semibold">
                {downloadableMissingPacks.map((p) => p.regionCode).join(', ')}
              </span>
              . Download for fast offline route lookups.
            </p>
            {onDownloadRegionPack && downloadableMissingPacks[0] && (
              <button
                type="button"
                onClick={() => onDownloadRegionPack(downloadableMissingPacks[0].regionCode)}
                disabled={Boolean(packInstallProgress)}
                className="min-h-[30px] px-2.5 rounded-lg bg-[var(--ra-amber)] hover:opacity-90 disabled:opacity-60 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 transition-opacity"
              >
                {packInstallProgress?.regionCode === downloadableMissingPacks[0].regionCode
                  ? 'Installing...'
                  : `Download ${downloadableMissingPacks[0].regionCode}`}
              </button>
            )}
          </div>
        )}

      {/* List body with loading, error, zoom-in, idle overview, empty states */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {isLoadingServices ? (
          <div className="px-4 py-10 flex flex-col items-center justify-center text-center">
            <Loader2 className="w-6 h-6 text-[var(--ra-forest-text)] animate-spin mb-2" />
            <p className="text-sm font-medium text-[var(--ra-ink)]">
              Scanning {scanAreaLabel || (activeRoute ? 'active route corridor' : 'visible map area')}
            </p>
            <p className="text-xs text-[var(--ra-ink-muted)] mt-1 max-w-xs">
              {scanProgress?.message || 'Preparing OpenStreetMap area query...'}
            </p>
          </div>
        ) : hasServiceErrorState ? (
          <div data-testid="services-error-panel" className="px-5 py-6 text-center space-y-4">
            <div>
              <AlertCircle className="w-7 h-7 text-[var(--ra-amber)] mx-auto mb-2" />
              <p className="text-sm font-semibold text-[var(--ra-ink)]">
                {activeRoute
                  ? 'Unable to load services along this route'
                  : 'Unable to load live OpenStreetMap services'}
              </p>
              <p className="text-xs text-[var(--ra-ink-muted)] mt-1 max-w-xs mx-auto">
                {servicesError}
              </p>
            </div>

            {downloadableMissingPacks.length > 0 && (
              <div
                data-testid="missing-regional-pack-notice"
                className="p-3.5 rounded-2xl bg-[var(--ra-teal-soft)] border border-[var(--ra-teal)]/30 text-left space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <Database className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[var(--ra-ink)]">
                      Offline Regional Dataset Not Installed
                    </p>
                    <p className="text-[11px] text-[var(--ra-ink-muted)] mt-0.5 leading-relaxed">
                      The online OpenStreetMap service timed out or could not be reached, and the offline dataset for{' '}
                      <span className="font-semibold text-[var(--ra-ink)]">
                        {downloadableMissingPacks.map((p) => p.regionName).join(', ')}
                      </span>{' '}
                      is not yet stored in this browser. Download it once to browse stops and
                      exits instantaneously without waiting on live servers.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {downloadableMissingPacks.map((pack) => {
                    const isInstallingThis =
                      packInstallProgress?.regionCode === pack.regionCode;
                    const sizeLabel = formatPackSize(pack.byteSize);
                    return (
                      <button
                        key={pack.regionCode}
                        type="button"
                        disabled={!onDownloadRegionPack || Boolean(packInstallProgress)}
                        onClick={() => onDownloadRegionPack?.(pack.regionCode)}
                        data-testid={`download-pack-${pack.regionCode}`}
                        className="w-full min-h-[40px] px-3.5 rounded-xl bg-[var(--ra-teal)] hover:opacity-90 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-opacity"
                      >
                        {isInstallingThis ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span className="truncate">
                              {packInstallProgress.message}
                              {packInstallProgress.percent !== null
                                ? ` (${Math.round(packInstallProgress.percent)}%)`
                                : ''}
                            </span>
                          </>
                        ) : (
                          <>
                            <Download className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Download {pack.regionName} ({pack.regionCode}
                              {sizeLabel ? ` · ${sizeLabel}` : ''})
                            </span>
                          </>
                        )}
                      </button>
                    );
                  })}
                </div>

                {packInstallError && (
                  <p className="text-[11px] text-red-700 dark:text-red-300">
                    {packInstallError}
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onRetryLoadServices}
                className="min-h-[40px] px-4 rounded-xl bg-[var(--ra-forest)] text-white text-xs font-semibold hover:bg-[var(--ra-forest-hover)] transition-colors"
              >
                Retry Live Query
              </button>
              {region && !activeRoute && (
                <button
                  type="button"
                  onClick={onZoomInAndScan}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface)] text-[var(--ra-ink)] text-xs font-semibold hover:bg-[var(--ra-sage)] transition-colors"
                >
                  Zoom In Closer
                </button>
              )}
              {onOpenRegionalDatasets && (
                <button
                  type="button"
                  onClick={onOpenRegionalDatasets}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface)] text-[var(--ra-ink)] text-xs font-semibold hover:bg-[var(--ra-sage)] transition-colors"
                >
                  Regional Datasets
                </button>
              )}
            </div>
          </div>
        ) : zoomRequiredMessage && filteredLocations.length === 0 ? (
          <div className="px-5 py-7 text-center space-y-3.5">
            <div className="w-10 h-10 rounded-2xl bg-[var(--ra-forest-soft)] text-[var(--ra-forest-text)] flex items-center justify-center mx-auto">
              <ZoomIn className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[var(--ra-ink)]">
                Zoom in to scan highway services
              </p>
              <p className="text-xs text-[var(--ra-ink-muted)] mt-1 max-w-xs mx-auto leading-relaxed">
                {zoomRequiredMessage}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onZoomInAndScan}
                className="min-h-[40px] px-4 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold transition-colors"
              >
                Zoom In & Scan Center
              </button>
            </div>
            {region && region.majorHubs.length > 0 && (
              <div className="pt-3 border-t border-[var(--ra-border-soft)]">
                <p className="text-[11px] font-medium text-[var(--ra-ink-muted)] mb-2">
                  Or jump to a {region.name} city corridor:
                </p>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {region.majorHubs.slice(0, 4).map((hub) => (
                    <button
                      key={hub}
                      type="button"
                      onClick={() => onQuickSelectHub(hub, region.code)}
                      className="min-h-[34px] px-3 rounded-lg border border-[var(--ra-border)] bg-[var(--ra-surface-soft)] hover:bg-[var(--ra-sage)] text-xs font-semibold text-[var(--ra-ink)] transition-colors"
                    >
                      {hub}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : activeSubList === 'services' ? (
          isIdleOverview && filteredLocations.length === 0 ? (
            <div className="px-5 py-7 text-center space-y-3">
              <div>
                <p className="font-display text-lg font-medium text-[var(--ra-ink)]">
                  Explore highways across Canada
                </p>
                <p className="text-xs text-[var(--ra-ink-muted)] mt-1 max-w-xs mx-auto leading-relaxed">
                  Choose a province or territory, plan a route, or zoom into any Canadian highway and tap Scan Area.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onOpenRegionSelector}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold transition-colors"
                >
                  Select Province / Territory
                </button>
                <button
                  type="button"
                  onClick={onOpenRoutePlanner}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface)] text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] text-xs font-semibold transition-colors"
                >
                  Plan Route
                </button>
              </div>
            </div>
          ) : filteredLocations.length === 0 ? (
            <div className="px-5 py-8 text-center space-y-2.5">
              <p className="text-sm font-semibold text-[var(--ra-ink)]">
                {activeRoute
                  ? `No ${
                      selectedCategory === 'all'
                        ? 'mapped highway services'
                        : CATEGORY_LABELS[selectedCategory].toLowerCase()
                    } within ${formatCorridorOption(routeCorridorKm, distanceUnit)} of this route`
                  : 'No matching services found in this visible area'}
              </p>
              <p className="text-xs text-[var(--ra-ink-muted)] max-w-xs mx-auto leading-relaxed">
                {activeRoute
                  ? 'Try widening the route corridor, switching category filters, or checking OpenStreetMap coverage along rural stretches.'
                  : 'Try selecting "All" categories, panning along the highway and tapping Scan Area, or switching city.'}
              </p>
              {activeRoute &&
                routeCorridorKm < 30 &&
                onChangeRouteCorridorKm && (
                  <button
                    type="button"
                    onClick={() => onChangeRouteCorridorKm(30)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold transition-colors"
                  >
                    Widen Corridor to {formatCorridorOption(30, distanceUnit)}
                  </button>
                )}
            </div>
          ) : (
            <div>
              {activeRoute && nextRelevantStop && !compact && (
                <div className="mx-4 mt-3 mb-1">
                  <button
                    type="button"
                    onClick={() => onSelectLocation(nextRelevantStop)}
                    data-testid="next-relevant-stop-card"
                    className="w-full p-3.5 rounded-2xl bg-[var(--ra-forest-soft)] border border-[var(--ra-forest)]/20 text-left hover:border-[var(--ra-forest)]/55 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-[var(--ra-forest-text)]">
                        <Navigation className="w-3 h-3" />
                        Next Stop · {CATEGORY_LABELS[nextRelevantStop.category]}
                      </span>
                      {nextRelevantStop.routeIntelligence && (
                        <span className="text-[11px] font-mono font-semibold tabular-nums text-[var(--ra-forest-text)]">
                          {formatDistance(
                            nextRelevantStop.routeIntelligence.distanceFromOriginKm,
                            distanceUnit
                          )}{' '}
                          ahead
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-[var(--ra-ink)] mt-1 truncate">
                      {nextRelevantStop.name}
                    </p>
                    {nextRelevantStop.routeIntelligence && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[var(--ra-ink-muted)]">
                        <span>{nextRelevantStop.routeIntelligence.detourLabel}</span>
                        <span className="font-mono tabular-nums">
                          {formatDistance(
                            nextRelevantStop.routeIntelligence.distanceRemainingKm,
                            distanceUnit
                          )}{' '}
                          left
                        </span>
                        {nextRelevantStop.routeIntelligence.exitAssociation.status !== 'none' && (
                          <span className="text-[var(--ra-ink)] font-medium">
                            {nextRelevantStop.routeIntelligence.exitAssociation.label}
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                </div>
              )}

              {activeRoute && nearbyAlternativeCount > 0 && !compact && (
                <div className="mx-4 mt-2.5 mb-1 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[var(--ra-sage)]/70 border border-[var(--ra-border-soft)] text-[11px]">
                  <span className="text-[var(--ra-ink-muted)] truncate">
                    {routeScopeMode === 'highway' && primaryHighwayLocations.length > 0
                      ? `Showing highway stops (${nearbyAlternativeCount} nearby/city hidden)`
                      : `Showing all ${locations.length} corridor & city stops`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setRouteScopeMode((prev) => (prev === 'highway' ? 'all' : 'highway'))
                    }
                    className="font-semibold text-[var(--ra-forest-text)] hover:underline whitespace-nowrap shrink-0"
                  >
                    {routeScopeMode === 'highway' && primaryHighwayLocations.length > 0
                      ? `Show all (+${nearbyAlternativeCount})`
                      : 'Highway only'}
                  </button>
                </div>
              )}

              {filteredLocations.slice(0, visibleServiceCount).map((loc) => (
                <ServiceListItem
                  key={loc.id}
                  location={loc}
                  distanceUnit={distanceUnit}
                  isSelected={loc.id === selectedLocationId}
                  onSelect={onSelectLocation}
                />
              ))}
              {filteredLocations.length > visibleServiceCount && (
                <div className="p-3 border-t border-[var(--ra-border-soft)] flex items-center justify-between gap-2 text-xs text-[var(--ra-ink-muted)]">
                  <span>
                    Showing {visibleServiceCount.toLocaleString()} of{' '}
                    {filteredLocations.length.toLocaleString()} stops
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleServiceCount((c) => c + 100)}
                    className="min-h-[36px] px-3 rounded-lg border border-[var(--ra-border)] bg-[var(--ra-surface)] font-semibold text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] transition-colors"
                  >
                    Show 100 more
                  </button>
                </div>
              )}
            </div>
          )
        ) : displayedExits.length === 0 ? (
          <div className="px-5 py-8 text-center space-y-2.5">
            <p className="text-sm font-semibold text-[var(--ra-ink)]">
              {activeRoute && offCorridorExitsCount > 0
                ? 'No exits directly on this highway carriageway'
                : 'No tagged highway exits in this view'}
            </p>
            <p className="text-xs text-[var(--ra-ink-muted)] mt-1 leading-relaxed">
              OpenStreetMap motorway junctions appear here along divided highways and routes.
            </p>
            {activeRoute && offCorridorExitsCount > 0 && !showOffCorridorExits && (
              <button
                type="button"
                onClick={() => setShowOffCorridorExits(true)}
                className="min-h-[36px] px-3 rounded-lg border border-[var(--ra-border)] bg-[var(--ra-surface)] text-xs font-semibold text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] transition-colors"
              >
                Show {offCorridorExitsCount} off-corridor exits
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[var(--ra-border-soft)]">
            {activeRoute && offCorridorExitsCount > 0 && !compact && (
              <div className="px-4 py-2 bg-[var(--ra-sage)]/70 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--ra-ink-muted)] truncate">
                  {showOffCorridorExits
                    ? `All corridor & nearby exits (${exits.length})`
                    : `On-corridor exits ≤ 0.5 km (${corridorExits.length})`}
                </span>
                <button
                  type="button"
                  onClick={() => setShowOffCorridorExits((prev) => !prev)}
                  className="font-semibold text-[var(--ra-forest-text)] hover:underline whitespace-nowrap shrink-0"
                >
                  {showOffCorridorExits
                    ? 'On-corridor only'
                    : `Show +${offCorridorExitsCount} off-route`}
                </button>
              </div>
            )}
            {displayedExits.slice(0, visibleExitCount).map((exit) => (
              <div key={exit.id} className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[var(--ra-forest-soft)] text-[var(--ra-forest-text)] flex items-center justify-center shrink-0">
                    <Signpost className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--ra-ink)] truncate">
                      {exit.exitRef ? `Exit ${exit.exitRef}` : 'Unnumbered Highway Junction'}
                      {exit.name ? ` · ${exit.name}` : ''}
                    </p>
                    <p className="text-xs text-[var(--ra-ink-muted)] truncate">
                      {exit.highwayRef || 'Highway junction'}
                      {exit.accessLabel ? ` · ${exit.accessLabel}` : ''} ·{' '}
                      {exit.verificationStatus === 'osm_regional_snapshot'
                        ? exit.sourceLabel || 'Regional OSM Snapshot'
                        : 'OpenStreetMap'}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="text-xs font-mono font-semibold tabular-nums text-[var(--ra-ink)] block">
                    {exit.routeProgressKm !== undefined
                      ? `${formatDistance(exit.routeProgressKm, distanceUnit)} ahead`
                      : exit.distanceFromReferenceKm !== undefined
                      ? formatDistance(exit.distanceFromReferenceKm, distanceUnit)
                      : '—'}
                  </span>
                  {exit.distanceRemainingKm !== undefined && exit.routeProgressPercent !== undefined && (
                    <span className="text-[11px] font-mono tabular-nums text-[var(--ra-ink-muted)]">
                      {Math.round(exit.routeProgressPercent)}% ·{' '}
                      {formatDistance(exit.distanceRemainingKm, distanceUnit)} left
                    </span>
                  )}
                </div>
              </div>
            ))}
            {displayedExits.length > visibleExitCount && (
              <div className="p-3 flex items-center justify-between gap-2 text-xs text-[var(--ra-ink-muted)]">
                <span>
                  Showing {visibleExitCount.toLocaleString()} of {displayedExits.length.toLocaleString()} exits
                </span>
                <button
                  type="button"
                  onClick={() => setVisibleExitCount((c) => c + 100)}
                  className="min-h-[36px] px-3 rounded-lg border border-[var(--ra-border)] bg-[var(--ra-surface)] font-semibold text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] transition-colors"
                >
                  Show 100 more
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="relative w-full h-[calc(100dvh-4rem)] lg:h-dvh flex flex-col lg:flex-row overflow-hidden bg-[var(--ra-canvas)]">
      {/* Desktop Left Sidebar Panel */}
      <aside className="hidden lg:flex flex-col w-[400px] xl:w-[430px] shrink-0 h-full bg-[var(--ra-surface)] border-r border-[var(--ra-border)] z-20">
        {/* Route & Region Controls */}
        <div className="p-4 border-b border-[var(--ra-border)] space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-xl font-medium text-[var(--ra-ink)] tracking-tight truncate">
              Canadian Highway <span className="editorial-accent">Explorer</span>
            </h1>
            <div className="flex items-center gap-1.5 shrink-0">
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={onOpenRegionSelector}
                aria-label="Select province or territory"
                className="min-h-[36px] px-2.5 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface-soft)] text-xs font-semibold text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <MapPin className="w-3.5 h-3.5 text-[var(--ra-forest-text)]" />
                <span>{region ? region.code : 'Canada'}</span>
              </button>
            </div>
          </div>

          {activeRoute ? (
            <div className="p-4 rounded-xl bg-[#0B1224] dark:bg-[#111A30] text-white border border-[#253454] space-y-3 shadow-md">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 space-y-1">
                  <p className="font-display text-base font-medium text-white truncate">
                    {activeRoute.origin.shortName} → {activeRoute.destination.shortName}
                  </p>
                  <p className="text-xs font-mono tabular-nums text-[#93C5FD]">
                    {formatDistance(activeRoute.distanceKm, distanceUnit)} · Est.{' '}
                    {formatDuration(activeRoute.durationMinutes)}
                  </p>
                  {(activeRoute.highwayCorridors.length > 0 || routeRegions.length > 0) && (
                    <p className="text-[11px] text-[#B8C4D8] truncate">
                      {activeRoute.highwayCorridors.length > 0
                        ? `Via ${activeRoute.highwayCorridors.slice(0, 3).join(', ')}`
                        : 'Highway corridor'}
                      {routeRegions.length > 0 ? ` · ${routeRegions.join(' · ')}` : ''}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClearRoute}
                  aria-label="Clear active route"
                  className="min-w-[34px] min-h-[34px] rounded-lg flex items-center justify-center text-[#B8C4D8] hover:text-white hover:bg-[#1B2B4E] transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {onChangeRouteCorridorKm && (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#253454]">
                  <span className="text-[11px] font-medium text-[#B8C4D8]">
                    Corridor width
                  </span>
                  <div className="flex items-center gap-3">
                    {ROUTE_CORRIDOR_OPTIONS_KM.map((km) => (
                      <button
                        key={km}
                        type="button"
                        onClick={() => onChangeRouteCorridorKm(km)}
                        className={`pb-0.5 text-[11px] font-mono tabular-nums font-semibold border-b-2 transition-colors ${
                          routeCorridorKm === km
                            ? 'border-[#60A5FA] text-white'
                            : 'border-transparent text-[#95A5BF] hover:text-white'
                        }`}
                      >
                        {formatCorridorOption(km, distanceUnit)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 pt-0.5">
                {isGpsUnavailable ? (
                  <>
                    <button
                      type="button"
                      onClick={() => liveJourneyService.retryGps()}
                      className="flex-1 min-h-[40px] px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Retry GPS</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => liveJourneyService.endJourney()}
                      className="min-h-[40px] px-3.5 rounded-lg bg-[#1B2B4E] hover:bg-[#253864] text-white text-xs font-semibold transition-colors"
                    >
                      Cancel
                    </button>
                  </>
                ) : isWaitingForGps ? (
                  <button
                    type="button"
                    onClick={() => liveJourneyService.endJourney()}
                    className="flex-1 min-h-[40px] px-3.5 rounded-lg bg-[#B45309] hover:bg-[#92400E] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Waiting for GPS · Cancel</span>
                  </button>
                ) : journeyStatus === 'navigating' ||
                  journeyStatus === 'paused' ||
                  journeyStatus === 'off_route' ? (
                  <button
                    type="button"
                    onClick={() => liveJourneyService.endJourney()}
                    className="flex-1 min-h-[40px] px-3.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <Navigation className="w-4 h-4" />
                    <span>End Live Journey</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      liveJourneyService.startJourney(
                        activeRoute,
                        locations,
                        distanceUnit
                      )
                    }
                    data-testid="desktop-start-journey-btn"
                    className="flex-1 min-h-[40px] px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <Navigation className="w-4 h-4" />
                    <span>Start Live Journey</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenRoutePlanner}
                  className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#16213B] hover:bg-[#223052] border border-[#253454] text-xs font-medium text-[#E2E8F0] transition-colors"
                >
                  Edit Route
                </button>
                <button
                  type="button"
                  onClick={() => onSaveRoute(activeRoute)}
                  disabled={isRouteSaved}
                  className="min-h-[36px] px-3 rounded-lg bg-[#16213B] hover:bg-[#223052] disabled:opacity-60 border border-[#253454] text-[#93C5FD] text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <Bookmark className="w-3.5 h-3.5" fill={isRouteSaved ? 'currentColor' : 'none'} />
                  <span>{isRouteSaved ? 'Saved' : 'Save Route'}</span>
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenRoutePlanner}
              className="w-full min-h-[48px] px-3.5 rounded-xl bg-[var(--ra-surface-soft)] hover:bg-[var(--ra-sage)] border border-[var(--ra-border)] flex items-center justify-between gap-2.5 text-left transition-colors group"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Route className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0" />
                <span className="text-sm text-[var(--ra-ink-muted)] group-hover:text-[var(--ra-ink)] truncate">
                  Plan a Canadian route...
                </span>
              </span>
              <span className="text-xs font-semibold text-[var(--ra-forest-text)] shrink-0">
                Plan →
              </span>
            </button>
          )}

          <CategoryFilterBar
            selectedCategory={selectedCategory}
            onSelectCategory={onSelectCategory}
            counts={hasServiceErrorState ? undefined : categoryCounts}
          />
        </div>

        {/* Services & Exits list */}
        <div className="flex-1 min-h-0">{renderPanelContent(false)}</div>
      </aside>

      {/* Interactive Map Canvas */}
      <div className="relative flex-1 h-full min-h-0">
        <ActiveJourneyBar
          distanceUnit={distanceUnit}
          onSelectLocation={onSelectLocation}
        />

        <CanadaMap
          center={mapCenter}
          zoom={mapZoom}
          locations={filteredLocations}
          exits={displayedExits}
          showExits={showExits}
          selectedLocationId={selectedLocationId}
          activeRoute={activeRoute}
          userLocation={userLocation}
          onSelectLocation={onSelectLocation}
          onRequestUserLocation={onRequestUserLocation}
          onResetCanadaView={onResetCanadaView}
          onSearchArea={onScanArea}
          onViewportChange={onViewportChange}
        />

        {/* Mobile Compact Floating Top Route & Filter Overlay (hidden while ActiveJourneyBar is shown) */}
        {!isJourneyActive && (
          <div className="lg:hidden absolute top-3 left-3 right-3 z-[450] space-y-2 pointer-events-none">
            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenRoutePlanner}
                className="flex-1 min-h-[46px] px-3.5 rounded-2xl bg-[var(--ra-surface)]/95 backdrop-blur-md border border-[var(--ra-border)] shadow-lg flex items-center gap-2.5 text-left min-w-0"
              >
                <Route className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0" />
                {activeRoute ? (
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[var(--ra-ink)] truncate">
                      {activeRoute.origin.shortName} → {activeRoute.destination.shortName}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-[var(--ra-forest-text)]">
                      {formatDistance(activeRoute.distanceKm, distanceUnit)} ·{' '}
                      {formatDuration(activeRoute.durationMinutes)}
                    </p>
                  </div>
                ) : (
                  <span className="text-sm font-medium text-[var(--ra-ink-muted)] truncate">
                    Route origin & destination...
                  </span>
                )}
              </button>

              {activeRoute ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      liveJourneyService.startJourney(
                        activeRoute,
                        locations,
                        distanceUnit
                      )
                    }
                    data-testid="mobile-start-journey-btn"
                    className="min-h-[46px] px-3.5 rounded-2xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white shadow-lg flex items-center gap-1.5 text-xs font-bold shrink-0 whitespace-nowrap transition-colors"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>Start</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClearRoute}
                    aria-label="Clear active route"
                    className="min-w-[46px] min-h-[46px] rounded-2xl bg-[var(--ra-surface)]/95 backdrop-blur-md border border-[var(--ra-border)] shadow-lg flex items-center justify-center text-[var(--ra-ink)] shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onOpenRegionSelector}
                  aria-label="Select province or territory"
                  className="min-h-[46px] px-3 rounded-2xl bg-[var(--ra-surface)]/95 backdrop-blur-md border border-[var(--ra-border)] shadow-lg flex items-center gap-1 text-xs font-bold text-[var(--ra-ink)] shrink-0 whitespace-nowrap"
                >
                  <MapPin className="w-3.5 h-3.5 text-[var(--ra-forest-text)]" />
                  <span>{region ? region.code : 'Canada'}</span>
                </button>
              )}
            </div>

            <div className="pointer-events-auto">
              <CategoryFilterBar
                selectedCategory={selectedCategory}
                onSelectCategory={onSelectCategory}
                counts={hasServiceErrorState ? undefined : categoryCounts}
              />
            </div>
          </div>
        )}

        {/* Mobile Expandable Upcoming Services Bottom Sheet */}
        <div
          className={`lg:hidden fixed left-0 right-0 bottom-16 z-[460] bg-[var(--ra-surface)] rounded-t-3xl border-t border-[var(--ra-border)] shadow-[0_-8px_30px_rgba(20,30,25,0.16)] flex flex-col transition-transform duration-200 ${
            mobileSheetExpanded ? 'h-[62dvh]' : 'h-[148px]'
          }`}
        >
          {/* Sheet handle & summary header */}
          <button
            type="button"
            onClick={() => setMobileSheetExpanded((prev) => !prev)}
            className="w-full px-4 pt-2.5 pb-2.5 flex flex-col items-center border-b border-[var(--ra-border-soft)] shrink-0"
          >
            <div className="w-10 h-1 rounded-full bg-[var(--ra-border)] mb-2" />
            <div className="w-full flex items-center justify-between gap-2">
              <div className="text-left min-w-0">
                <p className="text-sm font-bold text-[var(--ra-ink)] truncate">
                  {listHeaderTitle}
                </p>
                <p className="text-[11px] text-[var(--ra-ink-muted)] truncate">
                  {isLoadingServices
                    ? 'Updating live OpenStreetMap stops...'
                    : hasServiceErrorState
                    ? downloadableMissingPacks.length > 0
                      ? `Live query failed · ${downloadableMissingPacks
                          .map((p) => p.regionCode)
                          .join(', ')} offline dataset available · Tap to expand`
                      : `Live query failed · Tap to ${mobileSheetExpanded ? 'collapse' : 'retry'}`
                    : activeRoute
                    ? `${displayedExits.length} exits · Tap to ${mobileSheetExpanded ? 'collapse' : 'expand'}`
                    : region
                    ? `${region.name} · Tap to ${mobileSheetExpanded ? 'collapse' : 'view all stops'}`
                    : `Canada · Tap to ${mobileSheetExpanded ? 'collapse' : 'select a region or route'}`}
                </p>
              </div>
              <span className="w-8 h-8 rounded-lg bg-[var(--ra-sage)] flex items-center justify-center text-[var(--ra-ink-muted)] shrink-0">
                {mobileSheetExpanded ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronUp className="w-4 h-4" />
                )}
              </span>
            </div>
          </button>

          <div className="flex-1 min-h-0 overflow-hidden">
            {renderPanelContent(!mobileSheetExpanded)}
          </div>
        </div>
      </div>
    </div>
  );
}
