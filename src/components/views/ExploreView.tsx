import {
  AlertCircle,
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
    const wanted = ['calgary-banff', 'vancouver-kamloops', 'toronto-ottawa', 'halifax-moncton'];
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
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              {activeRoute
                ? `${activeRoute.origin.shortName} → ${activeRoute.destination.shortName}`
                : region
                ? region.name
                : scanAreaLabel || 'Selected Area'}
              {!isLoadingServices && locations.length > 0 && (
                <span className="ml-2 text-sm font-mono tabular-nums font-normal text-slate-500 dark:text-slate-400">
                  {filteredLocations.length.toLocaleString()}
                  {filteredLocations.length !== locations.length
                    ? ` of ${locations.length.toLocaleString()}`
                    : ''}{' '}
                  places
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {dataFromCache
                ? `Cached · OpenStreetMap${formattedCachedTime ? ` (${formattedCachedTime})` : ''} · may not be current`
                : dataSourceKind === 'regional_pack'
                ? `OSM-derived snapshot${dataSnapshotDate ? ` · ${dataSnapshotDate}` : ''} · not independently verified`
                : dataSourceKind === 'live_overpass'
                ? 'OSM-derived · Live Overpass query · not independently verified'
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
                className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-50"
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
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>All Canada</span>
            </button>
          </div>
        </div>
      )}

      {/* Optional missing offline pack banner */}
      {!isLoadingServices && downloadableMissingPacks.length > 0 && (
        <div className="p-3.5 rounded-2xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Database className="w-4 h-4 text-indigo-700 dark:text-indigo-400 shrink-0 mt-0.5" />
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-indigo-950 dark:text-indigo-100">
                Offline pack available for{' '}
                {downloadableMissingPacks.map((p) => p.regionName).join(', ')}
              </p>
              <p className="text-indigo-900/80 dark:text-indigo-200/80 mt-0.5">
                Download once to browse every mapped stop instantly with no GPS or live server wait.
              </p>
            </div>
          </div>
          {onDownloadRegionPack && downloadableMissingPacks[0] && (
            <button
              type="button"
              onClick={() => onDownloadRegionPack(downloadableMissingPacks[0].regionCode)}
              disabled={Boolean(packInstallProgress)}
              className="min-h-[40px] px-3.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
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
        <div className="py-16 px-4 text-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <Loader2 className="w-6 h-6 text-emerald-700 dark:text-emerald-400 animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Loading places in {scanAreaLabel || region?.name || 'Canada'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
            {scanProgress?.message || 'Querying OpenStreetMap discovery data...'}
          </p>
        </div>
      )}

      {/* Error State */}
      {!isLoadingServices && servicesError && locations.length === 0 && (
        <div className="py-10 px-5 text-center rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/25 space-y-3">
          <AlertCircle className="w-6 h-6 text-amber-700 dark:text-amber-400 mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Unable to load places for this area
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              {servicesError}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onRetryLoadServices}
              className="min-h-[40px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
            >
              Retry Query
            </button>
            {region && (
              <button
                type="button"
                onClick={onZoomInAndScan}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100"
              >
                Zoom In & Scan
              </button>
            )}
          </div>
        </div>
      )}

      {/* Zoom-in / hub chooser when selecting a large province without installed pack */}
      {!isLoadingServices && zoomRequiredMessage && locations.length === 0 && (
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ZoomIn className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Choose a starting point in {region?.name || 'this region'}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {zoomRequiredMessage}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onZoomInAndScan}
              className="min-h-[42px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Scan Map Center</span>
            </button>

            {region?.majorHubs.map((hub) => (
              <button
                key={hub}
                type="button"
                onClick={() => onQuickSelectHub(hub, region.code)}
                className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100"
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
          <div className="py-12 px-5 text-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <Compass className="w-6 h-6 text-slate-400 mx-auto" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                No mapped places found in this area
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                OpenStreetMap may have sparse coverage here. Try zooming out and scanning a wider
                area, refreshing live data, or picking a nearby Canadian hub.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onRefreshLive}
                className="min-h-[40px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
              >
                Refresh Live Query
              </button>
              <button
                type="button"
                onClick={() => {
                  handleClearFilters();
                  onResetCanadaView();
                }}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100"
              >
                Browse All Canada
              </button>
            </div>
          </div>
        )}

      {/* Idle Canada Discovery Landing (works immediately with NO GPS and NO route!) */}
      {isIdleCanada && (
        <div className="space-y-7">
          {installedRegions.length > 0 && (
            <section aria-label="Installed offline regions" className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Ready to explore offline
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Installed in this browser
                </span>
              </div>
              <div
                className={`grid gap-3 ${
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
                      className="text-left p-4 rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/25 hover:border-emerald-500 transition-colors space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {meta.name}
                        </span>
                        <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                          {meta.code}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                        {item.installed.recordCount.toLocaleString()} mapped places
                        {item.installed.snapshotDate ? ` · ${item.installed.snapshotDate}` : ''}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Featured Canadian Corridors */}
          <section aria-label="Featured Canadian corridors" className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Featured routes to explore
              </h2>
              <button
                type="button"
                onClick={onOpenRoutePlanner}
                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
              >
                <Route className="w-3.5 h-3.5" />
                <span>Plan custom route</span>
              </button>
            </div>
            <div
              className={`grid gap-3 ${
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
                  className="text-left p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-500 dark:hover:border-emerald-600 transition-colors space-y-1.5"
                >
                  <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {preset.highwayLabel} · {preset.provinceLabel}
                  </p>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {preset.originName} to {preset.destinationName}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {preset.title}
                  </p>
                </button>
              ))}
            </div>
          </section>

          {/* Provinces & Territories Discovery Grid */}
          <section aria-label="Explore by province and territory" className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Explore by province &amp; territory
                {searchQuery.trim() && (
                  <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                    ({filteredIdleRegions.length} matching)
                  </span>
                )}
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                No GPS or route required
              </span>
            </div>
            {filteredIdleRegions.length === 0 ? (
              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center space-y-2.5">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  No province or hub matches &ldquo;{searchQuery.trim()}&rdquo;
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tap <strong>Find Place</strong> to search any town, park, or landmark across Canada.
                </p>
                <button
                  type="button"
                  onClick={() => void handleSearchPlacesAcrossCanada()}
                  className="min-h-[38px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                >
                  Find &ldquo;{searchQuery.trim()}&rdquo; in Canada
                </button>
              </div>
            ) : (
            <div
              className={`grid gap-3 ${
                desktopMode === 'cards'
                  ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                  : 'grid-cols-1 sm:grid-cols-2'
              }`}
            >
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
                    className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectRegion(item)}
                        className="text-left group min-w-0"
                      >
                        <h3 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
                          {item.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {item.type} · Capital: {item.capital}
                          {recordCount ? ` · ${recordCount.toLocaleString()} places` : ''}
                        </p>
                      </button>
                      <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                        {item.code}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {item.majorHubs.slice(0, 3).map((hub) => (
                        <button
                          key={hub}
                          type="button"
                          onClick={() => onQuickSelectHub(hub, item.code)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-700 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                        >
                          {hub}
                        </button>
                      ))}
                    </div>

                    <div className="mt-auto pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                      <span
                        className={
                          isInstalled
                            ? 'font-medium text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {isInstalled
                          ? 'Offline pack ready'
                          : managed?.availableForDownload
                          ? `Pack available${packSize ? ` · ${packSize}` : ''}`
                          : 'Live OpenStreetMap'}
                      </span>

                      <button
                        type="button"
                        onClick={() => onSelectRegion(item)}
                        className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        Explore
                      </button>
                    </div>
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
            <div className="py-12 px-5 text-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                No places match your current filters
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                {activeFilterCount > 0
                  ? 'Only records with explicit OpenStreetMap tags match Free, Public access, Open 24/7, or Wheelchair accessible filters — unknown values are never assumed.'
                  : 'Try clearing a category or search term, or search for a Canadian town or park above.'}
              </p>
              {hasAnyFilter && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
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
                <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">
                    Showing {visibleCount.toLocaleString()} of{' '}
                    {filteredLocations.length.toLocaleString()} places
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleCount((c) => c + INITIAL_VISIBLE_CARDS)}
                    className="min-h-[42px] px-5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-100"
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
    <div className="w-full h-[calc(100dvh-4rem)] lg:h-dvh flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Top Discovery Header */}
      <header className="shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 pt-3.5 pb-3 space-y-3 z-20">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                <Compass className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-tight truncate">
                  Explore Canada
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate hidden sm:block">
                  Places worth stopping for — with or without a route
                </p>
              </div>
            </div>

            {/* Mobile List / Map toggle */}
            <div
              role="group"
              aria-label="Explore view mode"
              className="flex lg:hidden items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0"
            >
              <button
                type="button"
                onClick={() => setMobileMode('list')}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  mobileMode === 'list'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                <span>List</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileMode('map')}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  mobileMode === 'map'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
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
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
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
                  className="w-full min-h-[42px] pl-9 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white dark:focus:bg-slate-900"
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
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={searchQuery.trim().length < 2 || isSearchingPlaces}
                className="min-h-[42px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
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
              <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden max-h-72 overflow-y-auto">
                {isSearchingPlaces && (
                  <div className="p-3.5 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Searching OpenStreetMap across Canada...</span>
                  </div>
                )}
                {!isSearchingPlaces && placeSearchError && (
                  <p className="p-3.5 text-xs text-slate-600 dark:text-slate-400">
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
                      className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800 border-b last:border-b-0 border-slate-100 dark:border-slate-800 flex items-start gap-2.5"
                    >
                      <MapPin className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {place.shortName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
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
                  ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
            </button>

            <div
              role="group"
              aria-label="Desktop layout mode"
              className="hidden lg:flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800"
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
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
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

        {/* Desktop-pinned Region strip + Discovery Groups + Category bar (on mobile these scroll inside the list pane to keep sticky chrome compact) */}
        <div className="hidden lg:flex flex-col gap-2">
          <div
            role="group"
            aria-label="Filter by Canadian province or territory"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          >
            <button
              type="button"
              onClick={() => onSelectRegion(null)}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                !selectedRegion
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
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
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                    active
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : isInstalled
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {item.code}
                </button>
              );
            })}
          </div>

          {/* Visible Discovery Groups + All 16 supported categories */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            <div
              role="group"
              aria-label="Category groups"
              className="flex items-center gap-1 pr-2 border-r border-slate-200 dark:border-slate-700 shrink-0"
            >
              <button
                type="button"
                onClick={() => {
                  handleSelectGroup('all');
                  onSelectCategory('all');
                }}
                className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  selectedGroup === 'all' && selectedCategory === 'all'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                All{locations.length > 0 ? ` (${categoryCounts.all.toLocaleString()})` : ''}
              </button>
              {EXPLORE_CATEGORY_GROUPS.map((group) => {
                const active = selectedGroup === group.id;
                const count = categoryCounts.byGroup[group.id];
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => handleSelectGroup(active ? 'all' : group.id)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                      active
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {group.label}
                    {locations.length > 0 ? ` (${count.toLocaleString()})` : ''}
                  </button>
                );
              })}
            </div>

            <div role="group" aria-label="Filter by place category" className="flex items-center gap-1.5">
              {visibleCategoryButtons.map((cat) => {
                const active = selectedCategory === cat;
                const count = categoryCounts.byCategory[cat];
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => onSelectCategory(active ? 'all' : cat)}
                    className={`min-h-[34px] px-2.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border inline-flex items-center gap-1.5 transition-colors ${
                      active
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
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
        </div>

        {/* Expandable quick attribute filters (with explicit-tag counts) & sort */}
        {showFilters && (
          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2">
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
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {opt.label}
                    {locations.length > 0 ? ` (${opt.count.toLocaleString()})` : ''}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Sort
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as ExploreSortMode)}
                  aria-label="Sort places"
                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-100"
                >
                  <option value="featured">Most detailed</option>
                  <option value="name">Name (A–Z)</option>
                  {hasDistanceData && <option value="distance">Nearest</option>}
                </select>
                {hasAnyFilter && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline px-1"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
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
                ? 'lg:block lg:w-[54%] xl:w-[52%] lg:border-r lg:border-slate-200 lg:dark:border-slate-800'
                : 'lg:block lg:w-full'
              : 'lg:hidden'
          } w-full h-full overflow-y-auto px-4 sm:px-6 pt-3`}
        >
          {/* Mobile-only scrolling Region, Group & Category strips so sticky mobile chrome stays minimal */}
          <div className="lg:hidden space-y-2 pb-3 mb-3 border-b border-slate-200 dark:border-slate-800">
            <div
              role="group"
              aria-label="Filter by province or territory"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
            >
              <button
                type="button"
                onClick={() => onSelectRegion(null)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border ${
                  !selectedRegion
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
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
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border ${
                      active
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : isInstalled
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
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
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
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
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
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
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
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
              <p className="inline-block px-3 py-1.5 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-sm text-[11px] font-medium text-slate-700 dark:text-slate-200">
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
