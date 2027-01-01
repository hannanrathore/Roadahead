import {
  AlertCircle,
  ArrowRight,
  Columns2,
  Compass,
  Database,
  Download,
  LayoutGrid,
  Loader2,
  Map as MapIcon,
  MapPin,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  SlidersHorizontal,
  X,
  ZoomIn,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CANADIAN_REGIONS,
  PAN_CANADIAN_CORRIDOR_PRESETS,
  REGION_BY_CODE,
} from '../../data/canadianRegions';
import {
  regionalDatasetManager,
  type InstallProgressInfo,
  type ManagedRegionState,
} from '../../services/datasets/regionalDatasetManager';
import {
  EXPLORE_CATEGORY_GROUPS,
  EXPLORE_CATEGORY_LABELS,
  EXPLORE_CATEGORY_ORDER,
  filterAndSortExploreLocations,
  filterRegionsByQuery,
  getExplicitFilterCounts,
  getExploreCategoryCounts,
  MAP_MARKER_DISPLAY_LIMIT,
  type ExploreCategoryGroup,
} from '../../services/exploreHelpers';
import { osmGeocodingService } from '../../services/providers/osmGeocodingService';
import type {
  CanadianRegion,
  CorridorPreset,
  DataSourceKind,
  DistanceUnit,
  GeocodeResult,
  GeoPoint,
  HighwayExitNode,
  HighwayServiceLocation,
  MissingRegionPackInfo,
  OverpassProgressInfo,
  ProvinceTerritoryCode,
  RouteData,
  ServiceCategory,
  UserLocationState,
} from '../../types/roadahead';
import { CategoryIcon } from '../common/CategoryIcon';
import { ExplorePlaceCard } from '../explore/ExplorePlaceCard';
import { CanadaMap, type MapViewportSnapshot } from '../map/CanadaMap';

interface ExploreViewProps {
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
  userLocation: UserLocationState;
  savedLocations: HighwayServiceLocation[];
  isLoadingServices: boolean;
  servicesError: string | null;
  missingRegionPacks?: MissingRegionPackInfo[];
  packInstallProgress?: InstallProgressInfo | null;
  packInstallError?: string | null;
  distanceUnit: DistanceUnit;
  onSelectCategory: (category: ServiceCategory | 'all') => void;
  onSelectRegion: (region: CanadianRegion | null) => void;
  onSelectLocation: (loc: HighwayServiceLocation) => void;
  onToggleSaveLocation: (loc: HighwayServiceLocation) => void;
  onRouteToService: (loc: HighwayServiceLocation) => void;
  onOpenRoutePlanner: () => void;
  onDownloadRegionPack?: (regionCode: ProvinceTerritoryCode) => void;
  onRequestUserLocation: () => void;
  onResetCanadaView: () => void;
  onRetryLoadServices: () => void;
  onRefreshLive: () => void;
  onZoomInAndScan: () => void;
  onQuickSelectHub: (hubName: string, provinceCode: ProvinceTerritoryCode) => void;
  onJumpToPlace: (place: GeocodeResult) => void;
  onScanArea: (viewport: MapViewportSnapshot) => void;
  onViewportChange?: (viewport: MapViewportSnapshot) => void;
  onLaunchCorridor: (preset: CorridorPreset) => void;
}

type DesktopViewMode = 'split' | 'cards' | 'map';
type MobileViewMode = 'list' | 'map';
type ExploreSortMode = 'featured' | 'name' | 'distance';

const INITIAL_VISIBLE_CARDS = 48;

function formatPackSize(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function ExploreView({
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
  userLocation,
  savedLocations,
  isLoadingServices,
  servicesError,
  missingRegionPacks = [],
  packInstallProgress = null,
  packInstallError = null,
  distanceUnit,
  onSelectCategory,
  onSelectRegion,
  onSelectLocation,
  onToggleSaveLocation,
  onRouteToService,
  onOpenRoutePlanner,
  onDownloadRegionPack,
  onRequestUserLocation,
  onResetCanadaView,
  onRetryLoadServices,
  onRefreshLive,
  onZoomInAndScan,
  onQuickSelectHub,
  onJumpToPlace,
  onScanArea,
  onViewportChange,
  onLaunchCorridor,
}: ExploreViewProps) {
  const [desktopMode, setDesktopMode] = useState<DesktopViewMode>('split');
  const [mobileMode, setMobileMode] = useState<MobileViewMode>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<ExploreCategoryGroup | 'all'>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [publicOnly, setPublicOnly] = useState(false);
  const [freeOnly, setFreeOnly] = useState(false);
  const [open24Only, setOpen24Only] = useState(false);
  const [wheelchairOnly, setWheelchairOnly] = useState(false);
  const [sortBy, setSortBy] = useState<ExploreSortMode>('featured');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_CARDS);

  // Canada-wide Nominatim place search
  const [placeResults, setPlaceResults] = useState<GeocodeResult[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [placeSearchError, setPlaceSearchError] = useState<string | null>(null);
  const [showPlaceDropdown, setShowPlaceDropdown] = useState(false);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  // Local offline dataset availability (no external calls beyond local manifest)
  const [managedRegions, setManagedRegions] = useState<ManagedRegionState[]>([]);

  useEffect(() => {
    let cancelled = false;
    regionalDatasetManager
      .getManagedRegionsState({ refreshRemoteManifest: false })
      .then((res) => {
        if (!cancelled) setManagedRegions(res.regions);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [packInstallProgress]);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_CARDS);
  }, [
    locations,
    selectedCategory,
    selectedGroup,
    searchQuery,
    publicOnly,
    freeOnly,
    open24Only,
    wheelchairOnly,
    sortBy,
  ]);

  // Close place search dropdown on outside click
  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(event.target as Node)) {
        setShowPlaceDropdown(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const savedIdSet = useMemo(
    () => new Set(savedLocations.map((loc) => loc.id)),
    [savedLocations]
  );

  const installedRegions = useMemo(
    () => managedRegions.filter((r) => r.installed.installStatus === 'installed'),
    [managedRegions]
  );

  const managedByCode = useMemo(
    () => new Map(managedRegions.map((r) => [r.regionCode, r])),
    [managedRegions]
  );

  const categoryCounts = useMemo(
    () => getExploreCategoryCounts(locations),
    [locations]
  );

  const explicitFilterCounts = useMemo(
    () => getExplicitFilterCounts(locations),
    [locations]
  );

  const filteredIdleRegions = useMemo(
    () => filterRegionsByQuery(CANADIAN_REGIONS, searchQuery),
    [searchQuery]
  );

  const hasDistanceData = useMemo(
    () => locations.some((l) => l.distanceFromReferenceKm !== undefined),
    [locations]
  );

  const filteredLocations = useMemo(
    () =>
      filterAndSortExploreLocations(locations, {
        category: selectedCategory,
        categoryGroup: selectedGroup,
        query: searchQuery,
        publicOnly,
        freeOnly,
        open24Only,
        wheelchairOnly,
        sortBy: sortBy === 'distance' && !hasDistanceData ? 'featured' : sortBy,
      }),
    [
      locations,
      selectedCategory,
      selectedGroup,
      searchQuery,
      publicOnly,
      freeOnly,
      open24Only,
      wheelchairOnly,
      sortBy,
      hasDistanceData,
    ]
  );

  const visibleLocations = useMemo(
    () => filteredLocations.slice(0, visibleCount),
    [filteredLocations, visibleCount]
  );

  const visibleCategoryButtons = useMemo(() => {
    if (selectedGroup === 'all') return EXPLORE_CATEGORY_ORDER;
    const groupMeta = EXPLORE_CATEGORY_GROUPS.find((g) => g.id === selectedGroup);
    return groupMeta ? groupMeta.categories : EXPLORE_CATEGORY_ORDER;
  }, [selectedGroup]);

  const activeFilterCount =
    (publicOnly ? 1 : 0) +
    (freeOnly ? 1 : 0) +
    (open24Only ? 1 : 0) +
    (wheelchairOnly ? 1 : 0);

  const hasAnyFilter =
    selectedCategory !== 'all' ||
    selectedGroup !== 'all' ||
    searchQuery.trim().length > 0 ||
    activeFilterCount > 0;

  const region = selectedRegion ? REGION_BY_CODE[selectedRegion] : null;
  const isIdleCanada =
    !activeRoute &&
    !region &&
    !hasActiveAreaQuery &&
    !isLoadingServices &&
    !servicesError &&
    !zoomRequiredMessage &&
    locations.length === 0;

  const downloadableMissingPacks = useMemo(
    () => missingRegionPacks.filter((pack) => pack.availableForDownload),
    [missingRegionPacks]
  );

  const featuredCorridors = useMemo(() => {
    const wanted = [
      'ab-calgary-banff',
      'bc-vancouver-kamloops',
      'qc-montreal-quebec',
      'ns-nb-halifax-moncton',
    ];
    const byId = new Map(PAN_CANADIAN_CORRIDOR_PRESETS.map((p) => [p.id, p]));
    const picked = wanted
      .map((id) => byId.get(id))
      .filter((p): p is CorridorPreset => Boolean(p));
    return picked.length > 0 ? picked : PAN_CANADIAN_CORRIDOR_PRESETS.slice(0, 4);
  }, []);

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

  const handleSelectGroup = (group: ExploreCategoryGroup | 'all') => {
    setSelectedGroup(group);
    if (group !== 'all' && selectedCategory !== 'all') {
      const groupMeta = EXPLORE_CATEGORY_GROUPS.find((g) => g.id === group);
      if (groupMeta && !groupMeta.categories.includes(selectedCategory)) {
        onSelectCategory('all');
      }
    }
  };

  const handleClearFilters = () => {
    setSelectedGroup('all');
    onSelectCategory('all');
    setSearchQuery('');
    setPublicOnly(false);
    setFreeOnly(false);
    setOpen24Only(false);
    setWheelchairOnly(false);
    setSortBy('featured');
    setPlaceResults([]);
    setPlaceSearchError(null);
    setShowPlaceDropdown(false);
  };

  const handleSearchPlacesAcrossCanada = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) return;

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setIsSearchingPlaces(true);
    setPlaceSearchError(null);
    setShowPlaceDropdown(true);

    try {
      const results = await osmGeocodingService.searchCanada(trimmed, controller.signal);
      setPlaceResults(results);
      if (results.length === 0) {
        setPlaceSearchError(`No Canadian places found matching "${trimmed}".`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPlaceSearchError('Place lookup failed. Check your connection and try again.');
    } finally {
      setIsSearchingPlaces(false);
    }
  };

  const showMapOnDesktop = desktopMode === 'split' || desktopMode === 'map';
  const showListOnDesktop = desktopMode === 'split' || desktopMode === 'cards';
  const showDistanceOnCards =
    hasDistanceData &&
    (userLocation.status === 'granted' || hasActiveAreaQuery || Boolean(activeRoute));

  const renderDiscoveryContent = () => (
    <div className="space-y-5 pb-24 lg:pb-10">
      {/* Compact active dataset / source bar */}
      {(hasActiveAreaQuery || region || activeRoute) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-[var(--ra-border)]">
          <div className="min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-semibold text-[var(--ra-ink)] truncate">
              {activeRoute
                ? `${activeRoute.origin.shortName} → ${activeRoute.destination.shortName}`
                : region
                ? region.name
                : scanAreaLabel || 'Selected Area'}
              {!isLoadingServices && locations.length > 0 && (
                <span className="ml-2 font-sans text-sm font-mono tabular-nums font-normal text-[var(--ra-ink-muted)]">
                  {filteredLocations.length.toLocaleString()}
                  {filteredLocations.length !== locations.length
                    ? ` of ${locations.length.toLocaleString()}`
                    : ''}{' '}
                  places
                </span>
              )}
            </h2>
            <p className="text-xs text-[var(--ra-ink-muted)] mt-0.5 truncate">
              {dataFromCache
                ? `Cached OpenStreetMap data${formattedCachedTime ? ` (${formattedCachedTime})` : ''} · may not be current`
                : dataSourceKind === 'regional_pack'
                ? `Offline OSM snapshot${dataSnapshotDate ? ` · ${dataSnapshotDate}` : ''} · community-maintained`
                : dataSourceKind === 'live_overpass'
                ? 'Live OpenStreetMap query · community-maintained'
                : region
                ? `Primary highways: ${region.primaryHighways.slice(0, 4).join(', ')}`
                : 'OpenStreetMap (ODbL 1.0)'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(hasActiveAreaQuery || activeRoute) && !zoomRequiredMessage && (
              <button
                type="button"
                onClick={onRefreshLive}
                disabled={isLoadingServices}
                className="min-h-[38px] px-3 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface)] text-xs font-medium text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingServices ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                handleClearFilters();
                onResetCanadaView();
              }}
              className="min-h-[38px] px-3 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface)] text-xs font-medium text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] inline-flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>All Canada</span>
            </button>
          </div>
        </div>
      )}

      {/* Optional missing offline pack banner */}
      {!isLoadingServices && downloadableMissingPacks.length > 0 && (
        <div className="p-4 rounded-2xl border border-[var(--ra-teal)]/30 bg-[var(--ra-teal-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Database className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 mt-0.5" />
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-[var(--ra-ink)]">
                Offline pack available for{' '}
                {downloadableMissingPacks.map((p) => p.regionName).join(', ')}
              </p>
              <p className="text-[var(--ra-ink-muted)] mt-0.5">
                Download once to browse mapped stops instantly without waiting on live servers.
              </p>
            </div>
          </div>
          {onDownloadRegionPack && downloadableMissingPacks[0] && (
            <button
              type="button"
              onClick={() => onDownloadRegionPack(downloadableMissingPacks[0].regionCode)}
              disabled={Boolean(packInstallProgress)}
              className="min-h-[44px] sm:min-h-[40px] px-3.5 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {packInstallProgress?.regionCode === downloadableMissingPacks[0].regionCode ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    Installing
                    {packInstallProgress.percent !== null
                      ? ` (${Math.round(packInstallProgress.percent)}%)`
                      : '...'}
                  </span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Download {downloadableMissingPacks[0].regionCode}
                    {formatPackSize(downloadableMissingPacks[0].byteSize)
                      ? ` (${formatPackSize(downloadableMissingPacks[0].byteSize)})`
                      : ''}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      )}

      {packInstallError && (
        <p className="text-xs text-red-700 dark:text-red-300 px-1">{packInstallError}</p>
      )}

      {/* Loading State */}
      {isLoadingServices && (
        <div className="py-16 px-4 text-center rounded-2xl border border-[var(--ra-border)] bg-[var(--ra-surface)]">
          <Loader2 className="w-6 h-6 text-[var(--ra-forest-text)] animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-[var(--ra-ink)]">
            Loading places in {scanAreaLabel || region?.name || 'Canada'}
          </p>
          <p className="text-xs text-[var(--ra-ink-muted)] mt-1 max-w-sm mx-auto">
            {scanProgress?.message || 'Querying OpenStreetMap discovery data...'}
          </p>
        </div>
      )}

      {/* Error State */}
      {!isLoadingServices && servicesError && locations.length === 0 && (
        <div className="py-10 px-5 text-center rounded-2xl border border-[var(--ra-amber)]/35 bg-[var(--ra-amber-soft)] space-y-3">
          <AlertCircle className="w-6 h-6 text-[var(--ra-amber)] mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[var(--ra-ink)]">
              Unable to load places for this area
            </p>
            <p className="text-xs text-[var(--ra-ink-muted)] max-w-md mx-auto">
              {servicesError}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onRetryLoadServices}
              className="min-h-[40px] px-4 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold transition-colors"
            >
              Retry Query
            </button>
            {region && (
              <button
                type="button"
                onClick={onZoomInAndScan}
                className="min-h-[40px] px-4 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface)] text-xs font-semibold text-[var(--ra-ink)]"
              >
                Zoom In &amp; Scan
              </button>
            )}
          </div>
        </div>
      )}

      {/* Zoom-in / hub chooser when selecting a large province without installed pack */}
      {!isLoadingServices && zoomRequiredMessage && locations.length === 0 && (
        <div className="p-6 rounded-2xl border border-[var(--ra-border)] bg-[var(--ra-surface)] space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--ra-forest-soft)] text-[var(--ra-forest-text)] flex items-center justify-center shrink-0">
              <ZoomIn className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-[var(--ra-ink)]">
                Choose a starting point in {region?.name || 'this region'}
              </h3>
              <p className="text-xs text-[var(--ra-ink-muted)] leading-relaxed">
                {zoomRequiredMessage}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onZoomInAndScan}
              className="min-h-[42px] px-4 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Scan Map Center</span>
            </button>

            {region?.majorHubs.map((hub) => (
              <button
                key={hub}
                type="button"
                onClick={() => onQuickSelectHub(hub, region.code)}
                className="min-h-[42px] px-3.5 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface-soft)] hover:bg-[var(--ra-sage)] text-xs font-semibold text-[var(--ra-ink)] transition-colors"
              >
                {hub}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Empty Area State (fixes blank screen when a scanned area or pack returns 0 stops) */}
      {!isLoadingServices &&
        !servicesError &&
        !zoomRequiredMessage &&
        !isIdleCanada &&
        locations.length === 0 && (
          <div className="py-12 px-5 text-center rounded-2xl border border-[var(--ra-border)] bg-[var(--ra-surface)] space-y-3">
            <Compass className="w-6 h-6 text-[var(--ra-ink-subtle)] mx-auto" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[var(--ra-ink)]">
                No mapped places found in this area
              </p>
              <p className="text-xs text-[var(--ra-ink-muted)] max-w-sm mx-auto leading-relaxed">
                OpenStreetMap may have sparse coverage here. Try zooming out and scanning a wider
                area, refreshing live data, or picking a nearby Canadian hub.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onRefreshLive}
                className="min-h-[40px] px-4 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold transition-colors"
              >
                Refresh Live Query
              </button>
              <button
                type="button"
                onClick={() => {
                  handleClearFilters();
                  onResetCanadaView();
                }}
                className="min-h-[40px] px-4 rounded-xl border border-[var(--ra-border)] text-xs font-semibold text-[var(--ra-ink)] hover:bg-[var(--ra-sage)]"
              >
                Browse All Canada
              </button>
            </div>
          </div>
        )}

      {/* Idle Canada Discovery Home (works immediately with NO GPS and NO route) */}
      {isIdleCanada && (
        <div className="space-y-10 pt-1 pb-4">
          {/* Editorial Travel Banner */}
          <div className="relative rounded-2xl overflow-hidden bg-[#0B1224] min-h-[220px] sm:min-h-[260px] flex items-end">
            <img
              src="/src/assets/images/hero_canadian_highway_1797651142261.jpg"
              alt="Canadian divided highway curving through pine forests toward snow-dusted mountains"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover object-center"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#070C18]/92 via-[#0B1224]/55 to-[#0B1224]/20"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#070C18]/80 via-[#0B1224]/30 to-transparent"
            />
            <div className="relative z-10 w-full p-6 sm:p-8 flex flex-col md:flex-row md:items-end justify-between gap-5">
              <div className="space-y-2 max-w-xl">
                <p className="text-xs font-medium text-[#BFDBFE] tracking-wide">
                  Canadian road-trip discovery
                </p>
                <h2
                  className="font-display text-2xl sm:text-4xl font-medium text-white leading-[1.08]"
                  style={{ textWrap: 'balance' }}
                >
                  Find somewhere worth{' '}
                  <span className="font-display italic font-normal text-[#60A5FA]">
                    stopping
                  </span>{' '}
                  across Canada
                </h2>
                <p className="text-sm text-[#E2E8F0] leading-relaxed">
                  Explore by province or territory, launch a classic highway corridor, or jump
                  straight to any town or park.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenRoutePlanner}
                className="w-full sm:w-auto min-h-[46px] px-5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA]"
              >
                <Route className="w-4 h-4" aria-hidden="true" />
                <span>Plan a Route</span>
              </button>
            </div>
          </div>

          {installedRegions.length > 0 && (
            <section aria-label="Installed offline regions" className="space-y-3">
              <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-[var(--ra-border)]">
                <h3 className="text-sm font-semibold text-[var(--ra-ink)]">
                  Ready offline on this device
                </h3>
                <span className="text-xs text-[var(--ra-ink-subtle)]">
                  Installed regional packs
                </span>
              </div>
              <div
                className={`grid gap-x-8 gap-y-2 divide-y sm:divide-y-0 divide-[var(--ra-border-soft)] ${
                  desktopMode === 'cards'
                    ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                    : 'grid-cols-1 sm:grid-cols-2'
                }`}
              >
                {installedRegions.map((item) => {
                  const meta = REGION_BY_CODE[item.regionCode];
                  if (!meta) return null;
                  return (
                    <button
                      key={item.regionCode}
                      type="button"
                      onClick={() => onSelectRegion(meta)}
                      className="text-left py-3 sm:py-3.5 sm:border-b border-[var(--ra-border-soft)] flex items-center justify-between gap-3 group hover:opacity-90 transition-opacity"
                    >
                      <div className="min-w-0">
                        <span className="text-sm font-semibold text-[var(--ra-ink)] group-hover:text-[var(--ra-forest-text)] transition-colors block truncate">
                          {meta.name}
                        </span>
                        <span className="text-xs text-[var(--ra-ink-muted)] font-mono tabular-nums">
                          {item.installed.recordCount.toLocaleString()} mapped services
                        </span>
                      </div>
                      <span className="text-xs font-mono font-semibold text-[var(--ra-forest-text)] shrink-0">
                        {meta.code} →
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Featured Canadian Corridors (clean editorial top-rule columns) */}
          <section aria-label="Featured Canadian corridors" className="space-y-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display text-xl sm:text-2xl font-medium text-[var(--ra-ink)]">
                Classic highway corridors
              </h3>
              <button
                type="button"
                onClick={onOpenRoutePlanner}
                className="text-xs font-semibold text-[var(--ra-forest-text)] hover:underline inline-flex items-center gap-1 shrink-0"
              >
                <span>Custom route</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <div
              className={`grid gap-x-6 gap-y-6 ${
                desktopMode === 'cards'
                  ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                  : 'grid-cols-1 sm:grid-cols-2'
              }`}
            >
              {featuredCorridors.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onLaunchCorridor(preset)}
                  className="text-left pt-4 border-t border-[var(--ra-border)] hover:border-[var(--ra-forest)] transition-colors space-y-1.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] rounded-sm"
                >
                  <p className="text-[11px] font-mono font-semibold text-[var(--ra-forest-text)]">
                    {preset.highwayLabel} · {preset.provinceLabel}
                  </p>
                  <p className="font-display text-lg font-medium text-[var(--ra-ink)] group-hover:text-[var(--ra-forest-text)] transition-colors leading-snug">
                    {preset.originName} → {preset.destinationName}
                  </p>
                  <p className="text-xs text-[var(--ra-ink-muted)] leading-relaxed">
                    {preset.title}
                  </p>
                </button>
              ))}
            </div>
          </section>

          {/* Provinces & Territories Editorial Index (no nested boxed pills) */}
          <section aria-label="Explore by province and territory" className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-[var(--ra-border)]">
              <h3 className="font-display text-xl sm:text-2xl font-medium text-[var(--ra-ink)]">
                Browse by province &amp; territory
                {searchQuery.trim() && (
                  <span className="ml-2 font-sans text-xs font-normal text-[var(--ra-ink-muted)]">
                    ({filteredIdleRegions.length} matching)
                  </span>
                )}
              </h3>
              <span className="text-xs text-[var(--ra-ink-subtle)]">
                No GPS or route required
              </span>
            </div>

            {filteredIdleRegions.length === 0 ? (
              <div className="py-10 text-center space-y-3">
                <p className="font-display text-lg font-medium text-[var(--ra-ink)]">
                  No province or hub matches &ldquo;{searchQuery.trim()}&rdquo;
                </p>
                <p className="text-xs text-[var(--ra-ink-muted)]">
                  Tap <strong>Find Place</strong> above to search any town, park, or landmark across Canada.
                </p>
                <button
                  type="button"
                  onClick={() => void handleSearchPlacesAcrossCanada()}
                  className="min-h-[42px] px-5 rounded-lg bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold transition-colors"
                >
                  Find &ldquo;{searchQuery.trim()}&rdquo; in Canada
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[var(--ra-border-soft)]">
                {filteredIdleRegions.map((item) => {
                  const managed = managedByCode.get(item.code);
                  const isInstalled = managed?.installed.installStatus === 'installed';
                  const packSize = formatPackSize(managed?.remoteEntry?.byteSize);
                  const recordCount = isInstalled
                    ? managed?.installed.recordCount
                    : managed?.remoteEntry?.recordCount;

                  return (
                    <div
                      key={item.code}
                      className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <button
                            type="button"
                            onClick={() => onSelectRegion(item)}
                            className="font-display text-lg font-medium text-[var(--ra-ink)] hover:text-[var(--ra-forest-text)] transition-colors text-left"
                          >
                            {item.name}
                          </button>
                          <span className="text-xs font-mono text-[var(--ra-ink-subtle)]">
                            {item.code}
                          </span>
                          <span className="text-xs text-[var(--ra-ink-muted)]">
                            · {recordCount ? `${recordCount.toLocaleString()} places` : item.type}
                          </span>
                          <span
                            className={`text-xs ${
                              isInstalled
                                ? 'font-medium text-[var(--ra-forest-text)]'
                                : 'text-[var(--ra-ink-subtle)]'
                            }`}
                          >
                            ·{' '}
                            {isInstalled
                              ? 'Offline ready'
                              : managed?.availableForDownload
                              ? `Pack${packSize ? ` ${packSize}` : ''}`
                              : 'Online OSM'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ra-ink-muted)]">
                          {item.majorHubs.slice(0, 3).map((hub, idx) => (
                            <span key={hub} className="inline-flex items-center gap-2">
                              {idx > 0 && (
                                <span aria-hidden="true" className="text-[var(--ra-ink-subtle)]">
                                  ·
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => onQuickSelectHub(hub, item.code)}
                                className="hover:text-[var(--ra-forest-text)] hover:underline underline-offset-4 transition-colors"
                              >
                                {hub}
                              </button>
                            </span>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectRegion(item)}
                        className="self-start sm:self-center text-xs font-semibold text-[var(--ra-forest-text)] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 min-h-[36px]"
                      >
                        <span>Explore</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Results Grid when places are loaded */}
      {!isLoadingServices && locations.length > 0 && (
        <>
          {filteredLocations.length === 0 ? (
            <div className="py-12 px-5 text-center rounded-2xl border border-[var(--ra-border)] bg-[var(--ra-surface)] space-y-3">
              <p className="text-sm font-semibold text-[var(--ra-ink)]">
                No places match your current filters
              </p>
              <p className="text-xs text-[var(--ra-ink-muted)] max-w-md mx-auto leading-relaxed">
                {activeFilterCount > 0
                  ? 'Only records with explicit OpenStreetMap tags match Free, Public access, Open 24/7, or Wheelchair accessible filters — unknown values are never assumed.'
                  : 'Try clearing a category or search term, or search for a Canadian town or park above.'}
              </p>
              {hasAnyFilter && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="min-h-[40px] px-4 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold transition-colors"
                >
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                className={`grid gap-4 ${
                  desktopMode === 'cards'
                    ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                    : 'grid-cols-1 sm:grid-cols-2'
                }`}
              >
                {visibleLocations.map((loc) => (
                  <ExplorePlaceCard
                    key={loc.id}
                    location={loc}
                    distanceUnit={distanceUnit}
                    isSaved={savedIdSet.has(loc.id)}
                    isSelected={loc.id === selectedLocationId}
                    showDistance={showDistanceOnCards}
                    onSelect={onSelectLocation}
                    onToggleSave={onToggleSaveLocation}
                    onRouteHere={onRouteToService}
                  />
                ))}
              </div>

              {filteredLocations.length > visibleCount && (
                <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[var(--ra-ink-muted)]">
                  <span className="font-mono tabular-nums">
                    Showing {visibleCount.toLocaleString()} of{' '}
                    {filteredLocations.length.toLocaleString()} places
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleCount((c) => c + INITIAL_VISIBLE_CARDS)}
                    className="min-h-[42px] px-5 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface)] hover:bg-[var(--ra-sage)] font-semibold text-[var(--ra-ink)] transition-colors"
                  >
                    Show {Math.min(INITIAL_VISIBLE_CARDS, filteredLocations.length - visibleCount)} more
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className="w-full h-[calc(100dvh-4rem)] lg:h-dvh flex flex-col bg-[var(--ra-canvas)] overflow-hidden">
      {/* Top Discovery Header */}
      <header className="shrink-0 bg-[var(--ra-surface)] border-b border-[var(--ra-border)] px-4 sm:px-6 pt-3.5 pb-3 space-y-3 z-20">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[var(--ra-forest)] text-white flex items-center justify-center shrink-0">
                <Compass className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-lg font-semibold tracking-tight text-[var(--ra-ink)] leading-tight truncate">
                  Explore <span className="editorial-accent">Canada</span>
                </h1>
                <p className="text-xs text-[var(--ra-ink-muted)] truncate hidden sm:block">
                  Places worth stopping for — with or without a route
                </p>
              </div>
            </div>

            {/* Mobile List / Map toggle */}
            <div
              role="group"
              aria-label="Explore view mode"
              className="flex lg:hidden items-center p-0.5 rounded-xl bg-[var(--ra-sage)] border border-[var(--ra-border-soft)] shrink-0"
            >
              <button
                type="button"
                onClick={() => setMobileMode('list')}
                className={`min-h-[44px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  mobileMode === 'list'
                    ? 'bg-[var(--ra-surface)] text-[var(--ra-ink)] shadow-xs'
                    : 'text-[var(--ra-ink-muted)]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                <span>List</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileMode('map')}
                className={`min-h-[44px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  mobileMode === 'map'
                    ? 'bg-[var(--ra-surface)] text-[var(--ra-ink)] shadow-xs'
                    : 'text-[var(--ra-ink-muted)]'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Map</span>
              </button>
            </div>
          </div>

          {/* Search input: filters loaded places AND searches Canada via Nominatim */}
          <div ref={searchWrapRef} className="relative flex-1 min-w-0 max-w-2xl">
            <form onSubmit={(e) => void handleSearchPlacesAcrossCanada(e)} className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="w-4 h-4 text-[var(--ra-ink-subtle)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (e.target.value.trim().length < 2) {
                      setShowPlaceDropdown(false);
                      setPlaceResults([]);
                      setPlaceSearchError(null);
                    }
                  }}
                  placeholder="Filter loaded stops or search any city, park, or landmark..."
                  aria-label="Search places in Canada"
                  className="w-full min-h-[42px] pl-9 pr-9 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface-soft)] text-sm text-[var(--ra-ink)] placeholder:text-[var(--ra-ink-subtle)] focus:outline-none focus:ring-2 focus:ring-[var(--ra-forest)] focus:bg-[var(--ra-surface)] transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setShowPlaceDropdown(false);
                      setPlaceResults([]);
                      setPlaceSearchError(null);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-[var(--ra-ink-subtle)] hover:text-[var(--ra-ink)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={searchQuery.trim().length < 2 || isSearchingPlaces}
                className="min-h-[42px] px-3.5 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors"
              >
                {isSearchingPlaces ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <MapPin className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">Find Place</span>
              </button>
            </form>

            {showPlaceDropdown && (placeResults.length > 0 || placeSearchError || isSearchingPlaces) && (
              <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border border-[var(--ra-border)] bg-[var(--ra-surface)] shadow-xl overflow-hidden max-h-72 overflow-y-auto">
                {isSearchingPlaces && (
                  <div className="p-3.5 text-xs text-[var(--ra-ink-muted)] flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--ra-forest-text)]" />
                    <span>Searching OpenStreetMap across Canada...</span>
                  </div>
                )}
                {!isSearchingPlaces && placeSearchError && (
                  <p className="p-3.5 text-xs text-[var(--ra-ink-muted)]">
                    {placeSearchError}
                  </p>
                )}
                {!isSearchingPlaces &&
                  placeResults.map((place) => (
                    <button
                      key={place.id}
                      type="button"
                      onClick={() => {
                        setShowPlaceDropdown(false);
                        // Clear place query text so loaded stops in that city are never filtered out by the city name
                        setSearchQuery('');
                        setPlaceResults([]);
                        setPlaceSearchError(null);
                        onJumpToPlace(place);
                      }}
                      className="w-full text-left px-4 py-3 hover:bg-[var(--ra-sage)] border-b last:border-b-0 border-[var(--ra-border-soft)] flex items-start gap-2.5 transition-colors"
                    >
                      <MapPin className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--ra-ink)] truncate">
                          {place.shortName}
                        </p>
                        <p className="text-xs text-[var(--ra-ink-muted)] truncate">
                          {place.displayName}
                        </p>
                      </div>
                    </button>
                  ))}
              </div>
            )}
          </div>

          {/* Desktop view mode toggle + Filters button */}
          <div className="flex items-center justify-between lg:justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              aria-expanded={showFilters}
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                showFilters || activeFilterCount > 0
                  ? 'border-[var(--ra-forest)] bg-[var(--ra-forest-soft)] text-[var(--ra-forest-text)]'
                  : 'border-[var(--ra-border)] bg-[var(--ra-surface)] text-[var(--ra-ink)] hover:bg-[var(--ra-sage)]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
            </button>

            <div
              role="group"
              aria-label="Desktop layout mode"
              className="hidden lg:flex items-center p-0.5 rounded-xl bg-[var(--ra-sage)] border border-[var(--ra-border-soft)]"
            >
              {(
                [
                  { id: 'split', label: 'Split', icon: Columns2 },
                  { id: 'cards', label: 'Cards', icon: LayoutGrid },
                  { id: 'map', label: 'Map', icon: MapIcon },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = desktopMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDesktopMode(opt.id)}
                    className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                      active
                        ? 'bg-[var(--ra-surface)] text-[var(--ra-ink)] shadow-xs'
                        : 'text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Desktop-pinned Region strip + Discovery Groups + Category underline tabs */}
        <div className="hidden lg:flex flex-col gap-1.5">
          <div
            role="group"
            aria-label="Filter by Canadian province or territory"
            className="flex items-center gap-4 overflow-x-auto no-scrollbar border-b border-[var(--ra-border-soft)]"
          >
            <button
              type="button"
              onClick={() => onSelectRegion(null)}
              className={`min-h-[36px] pb-2 pt-0.5 text-xs font-semibold whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors ${
                !selectedRegion
                  ? 'border-[var(--ra-ink)] text-[var(--ra-ink)]'
                  : 'border-transparent text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]'
              }`}
            >
              All Canada
            </button>
            {CANADIAN_REGIONS.map((item) => {
              const active = selectedRegion === item.code;
              const isInstalled = managedByCode.get(item.code)?.installed.installStatus === 'installed';
              return (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => onSelectRegion(item)}
                  title={`${item.name}${isInstalled ? ' (offline pack installed)' : ''}`}
                  className={`min-h-[36px] pb-2 pt-0.5 text-xs whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors ${
                    active
                      ? 'border-[var(--ra-forest)] text-[var(--ra-forest-text)] font-semibold'
                      : isInstalled
                      ? 'border-transparent text-[var(--ra-forest-text)]/85 hover:text-[var(--ra-forest-text)] font-medium'
                      : 'border-transparent text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)] font-medium'
                  }`}
                >
                  {item.code}
                </button>
              );
            })}
          </div>

          {/* Discovery Groups + Categories as clean underline tabs */}
          <div className="flex items-center gap-5 overflow-x-auto no-scrollbar">
            <div
              role="group"
              aria-label="Category groups"
              className="flex items-center gap-4 pr-4 border-r border-[var(--ra-border)] shrink-0"
            >
              <button
                type="button"
                onClick={() => {
                  handleSelectGroup('all');
                  onSelectCategory('all');
                }}
                className={`min-h-[38px] pb-1.5 pt-1 text-xs font-semibold whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  selectedGroup === 'all' && selectedCategory === 'all'
                    ? 'border-[var(--ra-ink)] text-[var(--ra-ink)]'
                    : 'border-transparent text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]'
                }`}
              >
                All
                {locations.length > 0 && (
                  <span className="ml-1 font-mono tabular-nums text-[11px] text-[var(--ra-ink-subtle)]">
                    {categoryCounts.all.toLocaleString()}
                  </span>
                )}
              </button>
              {EXPLORE_CATEGORY_GROUPS.map((group) => {
                const active = selectedGroup === group.id;
                const count = categoryCounts.byGroup[group.id];
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => handleSelectGroup(active ? 'all' : group.id)}
                    className={`min-h-[38px] pb-1.5 pt-1 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                      active
                        ? 'border-[var(--ra-forest)] text-[var(--ra-forest-text)] font-semibold'
                        : 'border-transparent text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]'
                    }`}
                  >
                    {group.label}
                    {locations.length > 0 && (
                      <span className="ml-1 font-mono tabular-nums text-[11px] text-[var(--ra-ink-subtle)]">
                        {count.toLocaleString()}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div role="group" aria-label="Filter by place category" className="flex items-center gap-4">
              {visibleCategoryButtons.map((cat) => {
                const active = selectedCategory === cat;
                const count = categoryCounts.byCategory[cat];
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => onSelectCategory(active ? 'all' : cat)}
                    className={`min-h-[38px] pb-1.5 pt-1 text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 border-b-2 transition-colors ${
                      active
                        ? 'border-[var(--ra-forest)] text-[var(--ra-forest-text)] font-semibold'
                        : 'border-transparent text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)] font-medium'
                    }`}
                  >
                    <CategoryIcon category={cat} className="w-3.5 h-3.5 shrink-0" />
                    <span>{EXPLORE_CATEGORY_LABELS[cat]}</span>
                    {locations.length > 0 && count !== undefined && (
                      <span className="font-mono tabular-nums text-[11px] text-[var(--ra-ink-subtle)]">
                        {count.toLocaleString()}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Expandable quick attribute filters (with explicit-tag counts) & sort */}
        {showFilters && (
          <div className="pt-2.5 border-t border-[var(--ra-border-soft)] flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  {
                    id: 'public',
                    label: 'Public access',
                    count: explicitFilterCounts.publicOnly,
                    active: publicOnly,
                    toggle: () => setPublicOnly((v) => !v),
                  },
                  {
                    id: 'free',
                    label: 'Free',
                    count: explicitFilterCounts.freeOnly,
                    active: freeOnly,
                    toggle: () => setFreeOnly((v) => !v),
                  },
                  {
                    id: 'open24',
                    label: 'Open 24/7',
                    count: explicitFilterCounts.open24Only,
                    active: open24Only,
                    toggle: () => setOpen24Only((v) => !v),
                  },
                  {
                    id: 'wheelchair',
                    label: 'Wheelchair accessible',
                    count: explicitFilterCounts.wheelchairOnly,
                    active: wheelchairOnly,
                    toggle: () => setWheelchairOnly((v) => !v),
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={opt.active}
                    onClick={opt.toggle}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                      opt.active
                        ? 'bg-[var(--ra-forest)] text-white border-[var(--ra-forest)]'
                        : 'bg-[var(--ra-surface-soft)] border-[var(--ra-border)] text-[var(--ra-ink-muted)] hover:bg-[var(--ra-sage)] hover:text-[var(--ra-ink)]'
                    }`}
                  >
                    {opt.label}
                    {locations.length > 0 ? ` (${opt.count.toLocaleString()})` : ''}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-[11px] font-medium text-[var(--ra-ink-muted)]">
                  Sort
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as ExploreSortMode)}
                  aria-label="Sort places"
                  className="min-h-[34px] px-2.5 rounded-lg border border-[var(--ra-border)] bg-[var(--ra-surface-soft)] text-xs font-medium text-[var(--ra-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--ra-forest)]"
                >
                  <option value="featured">Most detailed</option>
                  <option value="name">Name (A–Z)</option>
                  {hasDistanceData && <option value="distance">Nearest</option>}
                </select>
                {hasAnyFilter && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="text-xs font-semibold text-[var(--ra-forest-text)] hover:underline px-1"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-[var(--ra-ink-subtle)]">
              Attribute filters match explicit OpenStreetMap tags only — unknown values are never assumed.
            </p>
          </div>
        )}
      </header>

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Scrollable Discovery Cards / Region Browser */}
        <div
          className={`${
            mobileMode === 'map' ? 'hidden' : 'block'
          } ${
            showListOnDesktop
              ? desktopMode === 'split'
                ? 'lg:block lg:w-[54%] xl:w-[52%] lg:border-r lg:border-[var(--ra-border)]'
                : 'lg:block lg:w-full'
              : 'lg:hidden'
          } w-full h-full overflow-y-auto px-4 sm:px-6 pt-4`}
        >
          {/* Mobile-only scrolling Region, Group & Category strips so sticky mobile chrome stays minimal */}
          <div className="lg:hidden space-y-2 pb-3 mb-4 border-b border-[var(--ra-border)]">
            <div
              role="group"
              aria-label="Filter by province or territory"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
            >
              <button
                type="button"
                onClick={() => onSelectRegion(null)}
                className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border ${
                  !selectedRegion
                    ? 'bg-[var(--ra-ink)] text-[var(--ra-canvas)] border-[var(--ra-ink)]'
                    : 'bg-[var(--ra-surface)] text-[var(--ra-ink-muted)] border-[var(--ra-border)]'
                }`}
              >
                All Canada
              </button>
              {CANADIAN_REGIONS.map((item) => {
                const active = selectedRegion === item.code;
                const isInstalled = managedByCode.get(item.code)?.installed.installStatus === 'installed';
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => onSelectRegion(item)}
                    className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border ${
                      active
                        ? 'bg-[var(--ra-forest)] text-white border-[var(--ra-forest)]'
                        : isInstalled
                        ? 'bg-[var(--ra-forest-soft)] text-[var(--ra-forest-text)] border-[var(--ra-forest)]/30'
                        : 'bg-[var(--ra-surface)] text-[var(--ra-ink-muted)] border-[var(--ra-border)]'
                    }`}
                  >
                    {item.code}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => {
                  handleSelectGroup('all');
                  onSelectCategory('all');
                }}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border ${
                  selectedGroup === 'all' && selectedCategory === 'all'
                    ? 'bg-[var(--ra-ink)] text-[var(--ra-canvas)] border-[var(--ra-ink)]'
                    : 'bg-[var(--ra-surface)] text-[var(--ra-ink-muted)] border-[var(--ra-border)]'
                }`}
              >
                All
              </button>
              {EXPLORE_CATEGORY_GROUPS.map((group) => {
                const active = selectedGroup === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => handleSelectGroup(active ? 'all' : group.id)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border ${
                      active
                        ? 'bg-[var(--ra-forest)] text-white border-[var(--ra-forest)]'
                        : 'bg-[var(--ra-surface)] text-[var(--ra-ink-muted)] border-[var(--ra-border)]'
                    }`}
                  >
                    {group.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {visibleCategoryButtons.map((cat) => {
                const active = selectedCategory === cat;
                const count = categoryCounts.byCategory[cat];
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => onSelectCategory(active ? 'all' : cat)}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-[var(--ra-forest)] text-white border-[var(--ra-forest)]'
                        : 'bg-[var(--ra-surface)] text-[var(--ra-ink-muted)] border-[var(--ra-border)]'
                    }`}
                  >
                    <CategoryIcon category={cat} className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {EXPLORE_CATEGORY_LABELS[cat]}
                      {locations.length > 0 && count !== undefined ? ` (${count.toLocaleString()})` : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={desktopMode === 'cards' ? 'max-w-7xl mx-auto' : ''}>
            {renderDiscoveryContent()}
          </div>
        </div>

        {/* Interactive Leaflet Map (reused CanadaMap component) */}
        <div
          className={`${
            mobileMode === 'map' ? 'block' : 'hidden'
          } ${
            showMapOnDesktop
              ? desktopMode === 'split'
                ? 'lg:block lg:flex-1'
                : 'lg:block lg:w-full'
              : 'lg:hidden'
          } w-full h-full relative`}
        >
          {filteredLocations.length > MAP_MARKER_DISPLAY_LIMIT && (
            <div className="absolute top-3 left-3 right-3 lg:right-auto z-[410] pointer-events-none">
              <p className="inline-block px-3 py-1.5 rounded-xl bg-[var(--ra-surface)]/95 border border-[var(--ra-border)] shadow-sm text-[11px] font-medium text-[var(--ra-ink)]">
                Showing {MAP_MARKER_DISPLAY_LIMIT.toLocaleString()} of{' '}
                {filteredLocations.length.toLocaleString()} matches on map — zoom in or filter to narrow results.
              </p>
            </div>
          )}
          <CanadaMap
            center={mapCenter}
            zoom={mapZoom}
            locations={filteredLocations}
            exits={exits}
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
        </div>
      </div>
    </div>
  );
}
