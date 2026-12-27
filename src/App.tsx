import { LocateFixed, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OfflineIndicator } from './components/common/OfflineIndicator';
import { RegionSelectorSheet } from './components/common/RegionSelectorSheet';
import type { MapViewportSnapshot } from './components/map/CanadaMap';
import { BottomNav } from './components/navigation/BottomNav';
import { RoutePlannerSheet } from './components/route/RoutePlannerSheet';
import { LocationDetailSheet } from './components/services/LocationDetailSheet';
import { ExploreView } from './components/views/ExploreView';
import { LandingPage } from './components/views/LandingPage';
import { MapExploreView } from './components/views/MapExploreView';
import { SavedView } from './components/views/SavedView';
import { SearchView } from './components/views/SearchView';
import { SettingsView } from './components/views/SettingsView';
import {
  CANADA_NATIONAL_CENTER,
  CANADA_NATIONAL_ZOOM,
  findRegionsAlongPoints,
  findRegionsIntersectingBounds,
  REGION_BY_CODE,
} from './data/canadianRegions';
import { useUserGeolocation } from './hooks/useUserGeolocation';
import {
  buildLocalViewportBounds,
  isBoundingBoxScannable,
} from './services/geoUtils';
import {
  DEFAULT_ROUTE_CORRIDOR_KM,
  selectNextRelevantStop,
} from './services/routeIntelligence';
import {
  discoverHighwayServices,
  enrichLocationsWithContext,
  loadSavedLocations,
  loadSavedRoutes,
  loadSettings,
  saveSavedLocations,
  saveSavedRoutes,
  saveSettings,
} from './services/locationService';
import {
  regionalDatasetManager,
  type InstallProgressInfo,
} from './services/datasets/regionalDatasetManager';
import { osmGeocodingService } from './services/providers/osmGeocodingService';
import { osrmRoutingService } from './services/providers/osrmRoutingService';
import { regionalDatasetProvider } from './services/providers/regionalDatasetProvider';
import { liveJourneyService } from './services/liveJourneyService';
import type {
  AppSettings,
  BoundingBox,
  CanadianRegion,
  CorridorPreset,
  DataSourceKind,
  GeocodeResult,
  GeoPoint,
  HighwayExitNode,
  HighwayServiceLocation,
  MissingRegionPackInfo,
  NavTab,
  OverpassProgressInfo,
  ProvinceTerritoryCode,
  RouteData,
  RouteStopSortMode,
  SavedRoute,
  ServiceCategory,
} from './types/roadahead';

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [showLanding, setShowLanding] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('app') === '1' || window.location.hash === '#app') return false;
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    return !isStandalone;
  });
  const [activeTab, setActiveTab] = useState<NavTab>('explore');

  const [selectedRegion, setSelectedRegion] = useState<ProvinceTerritoryCode | null>(null);
  const [mapCenter, setMapCenter] = useState<GeoPoint>(CANADA_NATIONAL_CENTER);
  const [mapZoom, setMapZoom] = useState<number>(CANADA_NATIONAL_ZOOM);
  const [queryCenter, setQueryCenter] = useState<GeoPoint>(CANADA_NATIONAL_CENTER);
  const [scanBounds, setScanBounds] = useState<BoundingBox | null>(null);
  const [scanAreaLabel, setScanAreaLabel] = useState<string | null>(null);
  const [hasActiveAreaQuery, setHasActiveAreaQuery] = useState<boolean>(false);
  const [strictRegionQuery, setStrictRegionQuery] = useState<boolean>(false);
  const [zoomRequiredMessage, setZoomRequiredMessage] = useState<string | null>(null);

  const [selectedCategory, setSelectedCategory] = useState<ServiceCategory | 'all'>('all');
  const [rawOsmLocations, setRawOsmLocations] = useState<HighwayServiceLocation[]>([]);
  const [exits, setExits] = useState<HighwayExitNode[]>([]);
  const [isLoadingServices, setIsLoadingServices] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<OverpassProgressInfo | null>(null);
  const [servicesError, setServicesError] = useState<string | null>(null);
  const [dataFromCache, setDataFromCache] = useState<boolean>(false);
  const [dataCachedAt, setDataCachedAt] = useState<string | null>(null);
  const [dataSourceKind, setDataSourceKind] = useState<DataSourceKind | null>(null);
  const [dataSourceLabel, setDataSourceLabel] = useState<string | null>(null);
  const [dataSnapshotDate, setDataSnapshotDate] = useState<string | null>(null);
  const [missingRegionPacks, setMissingRegionPacks] = useState<MissingRegionPackInfo[]>([]);
  const [packInstallProgress, setPackInstallProgress] = useState<InstallProgressInfo | null>(null);
  const [packInstallError, setPackInstallError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const [activeRoute, setActiveRoute] = useState<RouteData | null>(null);
  const [routeCorridorKm, setRouteCorridorKm] = useState<number>(DEFAULT_ROUTE_CORRIDOR_KM);
  const [routeSortMode, setRouteSortMode] = useState<RouteStopSortMode>('progress');
  const [isRouting, setIsRouting] = useState<boolean>(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [prefillDestination, setPrefillDestination] = useState<GeocodeResult | null>(null);

  const [selectedLocation, setSelectedLocation] = useState<HighwayServiceLocation | null>(null);
  const [isRoutePlannerOpen, setIsRoutePlannerOpen] = useState<boolean>(false);
  const [isRegionSelectorOpen, setIsRegionSelectorOpen] = useState<boolean>(false);
  const [locationPromptDismissed, setLocationPromptDismissed] = useState<boolean>(false);
  const [outsideCanadaDismissed, setOutsideCanadaDismissed] = useState<boolean>(false);

  const [savedLocations, setSavedLocations] = useState<HighwayServiceLocation[]>(() =>
    loadSavedLocations()
  );
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>(() => loadSavedRoutes());

  const { locationState: userLocation, requestLocation } = useUserGeolocation();
  const abortControllerRef = useRef<AbortController | null>(null);
  const currentViewportRef = useRef<MapViewportSnapshot | null>(null);
  const forceNextFetchRef = useRef<boolean>(false);
  const scanAreaLabelRef = useRef<string | null>(scanAreaLabel);
  scanAreaLabelRef.current = scanAreaLabel;

  // Apply light/dark driving theme cleanly to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  const handleUpdateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const openApp = useCallback(() => {
    setShowLanding(false);
    if (typeof window !== 'undefined' && window.location.hash !== '#app') {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#app`);
    }
  }, []);

  const openLanding = useCallback(() => {
    setShowLanding(true);
    if (typeof window !== 'undefined' && window.location.hash === '#app') {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
  }, []);

  // Fetch live OpenStreetMap services only for a tight visible area or active route
  useEffect(() => {
    if (!activeRoute && (!hasActiveAreaQuery || !scanBounds)) {
      setIsLoadingServices(false);
      setScanProgress(null);
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const shouldForceRefresh = forceNextFetchRef.current;
    forceNextFetchRef.current = false;

    let isCurrent = true;
    setIsLoadingServices(true);
    setServicesError(null);
    setScanProgress({
      stage: 'querying',
      message: 'Querying highway service data...',
    });

    discoverHighwayServices({
      center: queryCenter,
      bounds: activeRoute ? null : scanBounds,
      activeRoute,
      includeSamplePreview: false, // Merged reactively below so toggling sample preview is instant
      regionCode: activeRoute ? null : selectedRegion,
      strictRegion: !activeRoute && strictRegionQuery,
      corridorKm: activeRoute ? routeCorridorKm : undefined,
      forceRefresh: shouldForceRefresh,
      preferLive: shouldForceRefresh,
      areaLabel: scanAreaLabelRef.current || undefined,
      onProgress: (info) => {
        if (isCurrent) {
          setScanProgress(info);
        }
      },
      signal: controller.signal,
    })
      .then((res) => {
        if (!isCurrent) return;
        setRawOsmLocations(res.locations);
        setExits(res.exits);
        setDataFromCache(res.fromCache);
        setDataCachedAt(res.cachedAt);
        setDataSourceKind(res.sourceKind);
        setDataSourceLabel(res.sourceLabel);
        setDataSnapshotDate(res.snapshotDate);
      })
      .catch((err) => {
        if (!isCurrent || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setDataFromCache(false);
        setDataCachedAt(null);
        setDataSourceKind(null);
        setDataSourceLabel(null);
        setDataSnapshotDate(null);
        setServicesError(
          err instanceof Error
            ? err.message
            : 'OpenStreetMap Overpass service did not respond in time.'
        );
      })
      .finally(() => {
        if (isCurrent) {
          setIsLoadingServices(false);
          setScanProgress(null);
        }
      });

    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [
    queryCenter,
    scanBounds,
    activeRoute,
    routeCorridorKm,
    selectedRegion,
    strictRegionQuery,
    hasActiveAreaQuery,
    reloadNonce,
  ]);

  const routeRegions = useMemo(
    () => (activeRoute ? findRegionsAlongPoints(activeRoute.geometry) : []),
    [activeRoute]
  );

  // Detect any provinces/territories for the active route, region, or scanned bounds that lack installed offline packs
  useEffect(() => {
    let cancelled = false;

    const resolveMissingPacks = async () => {
      try {
        let missingCodes: ProvinceTerritoryCode[] = [];
        if (activeRoute) {
          const coverage = await regionalDatasetProvider.checkRouteCoverage(
            activeRoute.geometry
          );
          missingCodes = coverage.missingRegions;
        } else if (hasActiveAreaQuery && scanBounds) {
          const coverage = await regionalDatasetProvider.checkBoundsCoverage(scanBounds, {
            regionCode: selectedRegion,
            strictRegion: strictRegionQuery,
          });
          missingCodes = coverage.missingRegions;
        } else if (selectedRegion) {
          const installed = await regionalDatasetProvider.isRegionInstalled(selectedRegion);
          missingCodes = installed ? [] : [selectedRegion];
        }

        if (cancelled) return;
        if (missingCodes.length === 0) {
          setMissingRegionPacks([]);
          return;
        }

        const manifest =
          regionalDatasetManager.getLastManifest() ??
          (await regionalDatasetManager.refreshManifest(false));
        if (cancelled) return;

        const manifestByCode = new Map(
          (manifest?.regions ?? []).map((entry) => [entry.regionCode, entry])
        );

        setMissingRegionPacks(
          missingCodes.map((code) => {
            const entry = manifestByCode.get(code);
            return {
              regionCode: code,
              regionName: REGION_BY_CODE[code]?.name ?? code,
              byteSize: entry?.byteSize ?? null,
              recordCount: entry?.recordCount ?? null,
              exitCount: entry?.exitCount ?? null,
              availableForDownload: Boolean(entry),
            };
          })
        );
      } catch {
        if (!cancelled) {
          setMissingRegionPacks([]);
        }
      }
    };

    void resolveMissingPacks();
    return () => {
      cancelled = true;
    };
  }, [activeRoute, hasActiveAreaQuery, scanBounds, selectedRegion, strictRegionQuery, reloadNonce]);

  // Combine live/regional OSM locations + optional sample UI preview + route intelligence reactively
  const locations = useMemo(() => {
    const referencePt =
      userLocation.status === 'granted' &&
      userLocation.coordinates &&
      !userLocation.isOutsideCanada
        ? userLocation.coordinates
        : queryCenter;

    return enrichLocationsWithContext(
      rawOsmLocations,
      referencePt,
      activeRoute,
      settings.includeSamplePreview,
      activeRoute ? null : selectedRegion,
      activeRoute
        ? {
            exits,
            selectedCategory,
            corridorKm: routeCorridorKm,
            sortMode: routeSortMode,
          }
        : undefined
    );
  }, [
    rawOsmLocations,
    exits,
    userLocation,
    queryCenter,
    activeRoute,
    settings.includeSamplePreview,
    selectedRegion,
    selectedCategory,
    routeCorridorKm,
    routeSortMode,
  ]);

  const nextRelevantStop = useMemo(
    () => (activeRoute ? selectNextRelevantStop(locations, selectedCategory) : null),
    [activeRoute, locations, selectedCategory]
  );

  // Keep liveJourneyService synced with latest route-enriched locations & unit preference
  useEffect(() => {
    liveJourneyService.updateLocations(locations);
  }, [locations]);

  useEffect(() => {
    liveJourneyService.setDistanceUnit(settings.distanceUnit);
  }, [settings.distanceUnit]);

  const handleRequestUserLocation = useCallback(async () => {
    const result = await requestLocation();
    if (result.status === 'granted' && result.coordinates) {
      if (result.isOutsideCanada) {
        // Keep map in Canada and never assign a false Canadian province
        setOutsideCanadaDismissed(false);
        return result;
      }
      setActiveRoute(null);
      setZoomRequiredMessage(null);
      setServicesError(null);
      setMapCenter(result.coordinates);
      setMapZoom(11);
      setQueryCenter(result.coordinates);
      setScanBounds(buildLocalViewportBounds(result.coordinates));
      setScanAreaLabel('Current GPS corridor');
      setHasActiveAreaQuery(true);

      const detectedProvince = await osmGeocodingService.reverseGeocodeCanada(result.coordinates);
      if (detectedProvince) {
        setSelectedRegion(detectedProvince);
      }
    }
    return result;
  }, [requestLocation]);

  const handleResetCanadaView = useCallback(() => {
    abortControllerRef.current?.abort();
    setActiveRoute(null);
    setSelectedRegion(null);
    setStrictRegionQuery(false);
    setHasActiveAreaQuery(false);
    setScanBounds(null);
    setScanAreaLabel(null);
    setZoomRequiredMessage(null);
    setServicesError(null);
    setScanProgress(null);
    setRawOsmLocations([]);
    setExits([]);
    setDataFromCache(false);
    setDataCachedAt(null);
    setDataSourceKind(null);
    setDataSourceLabel(null);
    setDataSnapshotDate(null);
    setMapCenter(CANADA_NATIONAL_CENTER);
    setMapZoom(CANADA_NATIONAL_ZOOM);
    setQueryCenter(CANADA_NATIONAL_CENTER);
  }, []);

  const handleSelectRegion = useCallback(
    async (region: CanadianRegion | null, options?: { stayOnTab?: boolean }) => {
      if (!region) {
        handleResetCanadaView();
        if (!options?.stayOnTab) {
          setActiveTab('map');
        }
        return;
      }
      abortControllerRef.current?.abort();
      setActiveRoute(null);
      setSelectedRegion(region.code);
      setMapCenter(region.center);
      setMapZoom(region.defaultZoom);
      setQueryCenter(region.center);
      setRawOsmLocations([]);
      setExits([]);
      setServicesError(null);
      setScanProgress(null);
      setDataFromCache(false);
      setDataCachedAt(null);
      setDataSourceKind(null);
      setDataSourceLabel(null);
      setDataSnapshotDate(null);

      const isInstalled = await regionalDatasetProvider
        .isRegionInstalled(region.code)
        .catch(() => false);

      if (isInstalled) {
        setStrictRegionQuery(true);
        setZoomRequiredMessage(null);
        setScanBounds(region.bounds);
        setScanAreaLabel(`${region.name} (Offline Snapshot)`);
        setHasActiveAreaQuery(true);
      } else {
        setStrictRegionQuery(false);
        setScanBounds(null);
        setHasActiveAreaQuery(false);
        setScanAreaLabel(`${region.name} corridor`);
        setZoomRequiredMessage(
          `${region.name} covers a wide area. Zoom in closer (zoom 10+) and tap Scan Area, or pick a city corridor below to query live OpenStreetMap services.`
        );
      }

      if (!options?.stayOnTab) {
        setActiveTab('map');
      }
    },
    [handleResetCanadaView]
  );

  const handleDatasetChanged = useCallback(
    (regionCode: ProvinceTerritoryCode, action: 'installed' | 'deleted') => {
      // If an active route traverses this province (or reload is needed), preserve the route and refresh route data
      if (activeRoute) {
        if (routeRegions.length === 0 || routeRegions.includes(regionCode)) {
          setServicesError(null);
          setReloadNonce((n) => n + 1);
        }
        return;
      }

      if (selectedRegion !== regionCode) {
        if (
          hasActiveAreaQuery &&
          scanBounds &&
          findRegionsIntersectingBounds(scanBounds).includes(regionCode)
        ) {
          setServicesError(null);
          setReloadNonce((n) => n + 1);
        }
        return;
      }

      const region = REGION_BY_CODE[regionCode];
      if (!region) return;

      if (action === 'installed') {
        setStrictRegionQuery(true);
        setZoomRequiredMessage(null);
        setServicesError(null);
        setScanBounds(region.bounds);
        setScanAreaLabel(`${region.name} (Offline Snapshot)`);
        setHasActiveAreaQuery(true);
        setReloadNonce((n) => n + 1);
      } else {
        setStrictRegionQuery(false);
        abortControllerRef.current?.abort();
        setRawOsmLocations([]);
        setExits([]);
        setDataFromCache(false);
        setDataCachedAt(null);
        setDataSourceKind(null);
        setDataSourceLabel(null);
        setDataSnapshotDate(null);
        setScanBounds(null);
        setHasActiveAreaQuery(false);
        setScanAreaLabel(`${region.name} corridor`);
        setZoomRequiredMessage(
          `${region.name} covers a wide area. Zoom in closer (zoom 10+) and tap Scan Area, or pick a city corridor below to query live OpenStreetMap services.`
        );
      }
    },
    [activeRoute, routeRegions, selectedRegion, hasActiveAreaQuery, scanBounds]
  );

  const handleInstallRegionPack = useCallback(
    async (regionCode: ProvinceTerritoryCode) => {
      if (regionalDatasetManager.isInstallInFlight(regionCode)) return;
      setPackInstallError(null);
      setServicesError(null);
      try {
        await regionalDatasetManager.installRegion(regionCode, {
          onProgress: (info) => {
            setPackInstallProgress(info);
          },
        });
        handleDatasetChanged(regionCode, 'installed');
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setPackInstallError(
            err instanceof Error
              ? err.message
              : `Failed to download ${REGION_BY_CODE[regionCode]?.name ?? regionCode} dataset.`
          );
        }
      } finally {
        setPackInstallProgress(null);
      }
    },
    [handleDatasetChanged]
  );

  const handleViewportChange = useCallback((viewport: MapViewportSnapshot) => {
    currentViewportRef.current = viewport;
  }, []);

  const handleScanArea = useCallback(
    async (viewport: MapViewportSnapshot) => {
      currentViewportRef.current = viewport;
      setActiveRoute(null);
      setMapCenter(viewport.center);
      setMapZoom(viewport.zoom);
      setQueryCenter(viewport.center);

      const coverage = await regionalDatasetProvider
        .checkBoundsCoverage(viewport.bounds, { regionCode: selectedRegion })
        .catch(() => ({ detectedRegions: [], installedRegions: [], missingRegions: [] }));
      const fullyCoveredByInstalledPack =
        coverage.installedRegions.length > 0 && coverage.missingRegions.length === 0;

      const check = isBoundingBoxScannable(viewport.bounds);
      if (!fullyCoveredByInstalledPack && (!check.ok || viewport.zoom < 9)) {
        abortControllerRef.current?.abort();
        setHasActiveAreaQuery(false);
        setScanBounds(null);
        setServicesError(null);
        setScanProgress(null);
        setZoomRequiredMessage(
          `Visible map area is ~${check.approxWidthKm} × ${check.approxHeightKm} km. Zoom in closer (zoom 10+) to scan live OpenStreetMap services without overloading the server.`
        );
        return;
      }

      setZoomRequiredMessage(null);
      setServicesError(null);
      setPackInstallError(null);
      setRawOsmLocations([]);
      setExits([]);

      const intersecting = findRegionsIntersectingBounds(viewport.bounds);
      if (intersecting.length === 1) {
        const onlyCode = intersecting[0];
        setSelectedRegion(onlyCode);
        setScanAreaLabel(`${REGION_BY_CODE[onlyCode].name} visible area`);
      } else {
        setScanAreaLabel(
          `visible area (${viewport.center.lat.toFixed(2)}, ${viewport.center.lng.toFixed(2)})`
        );
      }

      setScanBounds(viewport.bounds);
      setStrictRegionQuery(false);
      setHasActiveAreaQuery(true);

      if (!fullyCoveredByInstalledPack && intersecting.length !== 1) {
        osmGeocodingService
          .reverseGeocodeCanada(viewport.center)
          .then((code) => {
            if (code) {
              setSelectedRegion(code);
              setScanAreaLabel(`${REGION_BY_CODE[code].name} visible area`);
            }
          })
          .catch(() => null);
      }
    },
    [selectedRegion]
  );

  const handleZoomInAndScan = useCallback(() => {
    const center = currentViewportRef.current?.center ?? mapCenter;
    const localBounds = buildLocalViewportBounds(center);
    setActiveRoute(null);
    setZoomRequiredMessage(null);
    setServicesError(null);
    setPackInstallError(null);
    setRawOsmLocations([]);
    setExits([]);
    setMapCenter(center);
    setMapZoom(11);
    setQueryCenter(center);
    setScanBounds(localBounds);
    setStrictRegionQuery(false);
    setScanAreaLabel(
      selectedRegion
        ? `${REGION_BY_CODE[selectedRegion].name} corridor`
        : `area around ${center.lat.toFixed(2)}, ${center.lng.toFixed(2)}`
    );
    setHasActiveAreaQuery(true);
  }, [mapCenter, selectedRegion]);

  const handleQuickSelectHub = useCallback(
    async (hubName: string, provinceCode: ProvinceTerritoryCode) => {
      setActiveRoute(null);
      setStrictRegionQuery(false);
      setSelectedRegion(provinceCode);
      setZoomRequiredMessage(null);
      setServicesError(null);
      setIsLoadingServices(true);
      setScanAreaLabel(`${hubName}, ${provinceCode}`);
      setScanProgress({
        stage: 'querying',
        message: `Locating ${hubName}, ${provinceCode}...`,
      });

      try {
        const matches = await osmGeocodingService.searchCanada(`${hubName}, ${provinceCode}`);
        const target = matches[0]?.coordinates ?? REGION_BY_CODE[provinceCode].center;
        const localBounds = buildLocalViewportBounds(target);
        setMapCenter(target);
        setMapZoom(11);
        setQueryCenter(target);
        setScanBounds(localBounds);
        setScanAreaLabel(`${hubName}, ${provinceCode}`);
        setHasActiveAreaQuery(true);
      } catch {
        setIsLoadingServices(false);
        setScanProgress(null);
        setServicesError(`Unable to locate ${hubName}, ${provinceCode}. Zoom in manually on the map and tap Scan Area.`);
      }
    },
    []
  );

  const handleJumpToPlace = useCallback(
    (place: GeocodeResult, options?: { stayOnTab?: boolean }) => {
      setActiveRoute(null);
      setStrictRegionQuery(false);
      setSelectedRegion(place.provinceCode ?? null);
      setZoomRequiredMessage(null);
      setServicesError(null);
      setPackInstallError(null);
      setRawOsmLocations([]);
      setExits([]);
      setMapCenter(place.coordinates);
      setMapZoom(11);
      setQueryCenter(place.coordinates);
      setScanBounds(buildLocalViewportBounds(place.coordinates));
      setScanAreaLabel(place.shortName);
      setHasActiveAreaQuery(true);
      if (!options?.stayOnTab) {
        setActiveTab('map');
      }
    },
    []
  );

  const handleRefreshLive = useCallback(() => {
    if (!activeRoute && !scanBounds) {
      handleZoomInAndScan();
      return;
    }
    forceNextFetchRef.current = true;
    setReloadNonce((n) => n + 1);
  }, [activeRoute, scanBounds, handleZoomInAndScan]);

  const handleCalculateRoute = useCallback(
    async (origin: GeocodeResult, destination: GeocodeResult) => {
      setIsRouting(true);
      setRouteError(null);
      try {
        const route = await osrmRoutingService.calculateRoute(origin, destination);
        setActiveRoute(route);
        setStrictRegionQuery(false);
        setZoomRequiredMessage(null);
        setServicesError(null);
        setPackInstallError(null);
        setRawOsmLocations([]);
        setExits([]);
        setScanBounds(null);
        setScanAreaLabel(`${origin.shortName} → ${destination.shortName}`);
        setHasActiveAreaQuery(true);
        const crossedRegions = findRegionsAlongPoints(route.geometry);
        if (crossedRegions.length === 1) {
          setSelectedRegion(crossedRegions[0]);
        } else {
          setSelectedRegion(null);
        }
        setQueryCenter(origin.coordinates);
        setIsRoutePlannerOpen(false);
        setPrefillDestination(null);
        setActiveTab('map');
      } catch (err) {
        setRouteError(
          err instanceof Error
            ? err.message
            : 'Unable to calculate route between those locations.'
        );
      } finally {
        setIsRouting(false);
      }
    },
    []
  );

  const handleToggleSaveLocation = useCallback((loc: HighwayServiceLocation) => {
    setSavedLocations((prev) => {
      const exists = prev.some((item) => item.id === loc.id);
      const next = exists ? prev.filter((item) => item.id !== loc.id) : [loc, ...prev];
      saveSavedLocations(next);
      return next;
    });
  }, []);

  const handleSaveRoute = useCallback((route: RouteData) => {
    setSavedRoutes((prev) => {
      const label = `${route.origin.shortName} → ${route.destination.shortName}`;
      if (prev.some((r) => r.label === label)) return prev;
      const entry: SavedRoute = {
        id: route.id,
        label,
        origin: route.origin,
        destination: route.destination,
        distanceKm: route.distanceKm,
        durationMinutes: route.durationMinutes,
        savedAt: new Date().toISOString(),
      };
      const next = [entry, ...prev];
      saveSavedRoutes(next);
      return next;
    });
  }, []);

  const handleRemoveSavedLocation = useCallback((id: string) => {
    setSavedLocations((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveSavedLocations(next);
      return next;
    });
  }, []);

  const handleRemoveSavedRoute = useCallback((id: string) => {
    setSavedRoutes((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveSavedRoutes(next);
      return next;
    });
  }, []);

  const handleRouteToService = useCallback(
    (loc: HighwayServiceLocation) => {
      const dest: GeocodeResult = {
        id: `dest-${loc.id}`,
        displayName: loc.address ? `${loc.name}, ${loc.address}` : loc.name,
        shortName: loc.name,
        provinceCode: loc.provinceCode,
        coordinates: loc.coordinates,
        source: 'nominatim_osm',
      };

      setSelectedLocation(null);

      if (
        userLocation.status === 'granted' &&
        userLocation.coordinates &&
        !userLocation.isOutsideCanada
      ) {
        const gpsOrigin: GeocodeResult = {
          id: 'gps-current',
          displayName: 'Current GPS Location',
          shortName: 'Current Location',
          provinceCode: null,
          coordinates: userLocation.coordinates,
          source: 'nominatim_osm',
        };
        handleCalculateRoute(gpsOrigin, dest);
      } else {
        setPrefillDestination(dest);
        setIsRoutePlannerOpen(true);
      }
    },
    [userLocation, handleCalculateRoute]
  );

  const isSelectedLocationSaved = selectedLocation
    ? savedLocations.some((s) => s.id === selectedLocation.id)
    : false;

  const isCurrentRouteSaved = activeRoute
    ? savedRoutes.some(
        (r) =>
          r.origin.shortName === activeRoute.origin.shortName &&
          r.destination.shortName === activeRoute.destination.shortName
      )
    : false;

  const showLocationBanner =
    activeTab === 'map' &&
    !locationPromptDismissed &&
    userLocation.status === 'idle' &&
    !activeRoute;

  const showOutsideCanadaNotice =
    activeTab === 'map' &&
    !outsideCanadaDismissed &&
    userLocation.status === 'granted' &&
    Boolean(userLocation.isOutsideCanada);

  const handleLaunchLandingCorridor = useCallback(
    (preset: CorridorPreset) => {
      openApp();
      setActiveTab('map');
      void handleCalculateRoute(
        {
          id: `preset-orig-${preset.id}`,
          displayName: `${preset.originName}, ${preset.originProvince}`,
          shortName: preset.originName,
          provinceCode: preset.originProvince,
          coordinates: preset.originCoords,
          source: 'regional_hub',
        },
        {
          id: `preset-dest-${preset.id}`,
          displayName: `${preset.destinationName}, ${preset.destinationProvince}`,
          shortName: preset.destinationName,
          provinceCode: preset.destinationProvince,
          coordinates: preset.destinationCoords,
          source: 'regional_hub',
        }
      );
    },
    [openApp, handleCalculateRoute]
  );

  if (showLanding) {
    return (
      <LandingPage
        theme={settings.theme}
        onToggleTheme={() =>
          handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
        }
        onStartExploring={() => {
          openApp();
          setActiveTab('explore');
        }}
        onOpenRoutePlanner={() => {
          openApp();
          setActiveTab('map');
          setRouteError(null);
          setIsRoutePlannerOpen(true);
        }}
        onLaunchCorridor={handleLaunchLandingCorridor}
        onOpenOfflineSettings={() => {
          openApp();
          setActiveTab('settings');
        }}
      />
    );
  }

  return (
    <div className="min-h-dvh w-full flex flex-col lg:flex-row bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <BottomNav
        activeTab={activeTab}
        savedCount={savedLocations.length + savedRoutes.length}
        onSelectTab={setActiveTab}
        onOpenHome={openLanding}
      />

      <main className="flex-1 min-w-0 relative">
        {activeTab === 'explore' && (
          <ExploreView
            mapCenter={mapCenter}
            mapZoom={mapZoom}
            selectedRegion={selectedRegion}
            hasActiveAreaQuery={hasActiveAreaQuery}
            scanAreaLabel={scanAreaLabel}
            scanProgress={scanProgress}
            zoomRequiredMessage={zoomRequiredMessage}
            dataFromCache={dataFromCache}
            dataCachedAt={dataCachedAt}
            dataSourceKind={dataSourceKind}
            dataSourceLabel={dataSourceLabel}
            dataSnapshotDate={dataSnapshotDate}
            locations={locations}
            exits={exits}
            showExits={settings.showExitsOnMap}
            selectedCategory={selectedCategory}
            selectedLocationId={selectedLocation?.id ?? null}
            activeRoute={activeRoute}
            userLocation={userLocation}
            savedLocations={savedLocations}
            isLoadingServices={isLoadingServices}
            servicesError={servicesError}
            missingRegionPacks={missingRegionPacks}
            packInstallProgress={packInstallProgress}
            packInstallError={packInstallError}
            distanceUnit={settings.distanceUnit}
            onSelectCategory={setSelectedCategory}
            onSelectRegion={(r) => void handleSelectRegion(r, { stayOnTab: true })}
            onSelectLocation={setSelectedLocation}
            onToggleSaveLocation={handleToggleSaveLocation}
            onRouteToService={handleRouteToService}
            onOpenRoutePlanner={() => {
              setRouteError(null);
              setIsRoutePlannerOpen(true);
            }}
            onDownloadRegionPack={handleInstallRegionPack}
            onRequestUserLocation={handleRequestUserLocation}
            onResetCanadaView={handleResetCanadaView}
            onRetryLoadServices={handleRefreshLive}
            onRefreshLive={handleRefreshLive}
            onZoomInAndScan={handleZoomInAndScan}
            onQuickSelectHub={handleQuickSelectHub}
            onJumpToPlace={(place) => handleJumpToPlace(place, { stayOnTab: true })}
            onScanArea={handleScanArea}
            onViewportChange={handleViewportChange}
            onLaunchCorridor={handleLaunchLandingCorridor}
          />
        )}

        {activeTab === 'map' && (
          <>
            <MapExploreView
              mapCenter={mapCenter}
              mapZoom={mapZoom}
              selectedRegion={selectedRegion}
              hasActiveAreaQuery={hasActiveAreaQuery}
              scanAreaLabel={scanAreaLabel}
              scanProgress={scanProgress}
              zoomRequiredMessage={zoomRequiredMessage}
              dataFromCache={dataFromCache}
              dataCachedAt={dataCachedAt}
              dataSourceKind={dataSourceKind}
              dataSourceLabel={dataSourceLabel}
              dataSnapshotDate={dataSnapshotDate}
              locations={locations}
              exits={exits}
              showExits={settings.showExitsOnMap}
              selectedCategory={selectedCategory}
              selectedLocationId={selectedLocation?.id ?? null}
              activeRoute={activeRoute}
              routeRegions={routeRegions}
              routeCorridorKm={routeCorridorKm}
              routeSortMode={routeSortMode}
              nextRelevantStop={nextRelevantStop}
              isRouteSaved={isCurrentRouteSaved}
              userLocation={userLocation}
              isLoadingServices={isLoadingServices}
              servicesError={servicesError}
              missingRegionPacks={missingRegionPacks}
              packInstallProgress={packInstallProgress}
              packInstallError={packInstallError}
              distanceUnit={settings.distanceUnit}
              includeSamplePreview={settings.includeSamplePreview}
              onSelectCategory={setSelectedCategory}
              onSelectLocation={setSelectedLocation}
              onChangeRouteCorridorKm={setRouteCorridorKm}
              onChangeRouteSortMode={setRouteSortMode}
              onOpenRoutePlanner={() => {
                setRouteError(null);
                setIsRoutePlannerOpen(true);
              }}
              onOpenRegionSelector={() => setIsRegionSelectorOpen(true)}
              onDownloadRegionPack={handleInstallRegionPack}
              onOpenRegionalDatasets={() => setActiveTab('settings')}
              onClearRoute={() => {
                abortControllerRef.current?.abort();
                liveJourneyService.endJourney();
                setActiveRoute(null);
                setScanBounds(null);
                setHasActiveAreaQuery(false);
                setServicesError(null);
                setPackInstallError(null);
                setZoomRequiredMessage(null);
                setRawOsmLocations([]);
                setExits([]);
                setDataFromCache(false);
                setDataCachedAt(null);
                setDataSourceKind(null);
                setDataSourceLabel(null);
                setDataSnapshotDate(null);
              }}
              onSaveRoute={handleSaveRoute}
              onRequestUserLocation={handleRequestUserLocation}
              onResetCanadaView={handleResetCanadaView}
              onRetryLoadServices={handleRefreshLive}
              onRefreshLive={handleRefreshLive}
              onZoomInAndScan={handleZoomInAndScan}
              onQuickSelectHub={handleQuickSelectHub}
              onScanArea={handleScanArea}
              onViewportChange={handleViewportChange}
            />

            {/* Polite non-blocking geolocation prompt on Map view */}
            {showLocationBanner && (
              <div className="fixed bottom-[220px] lg:bottom-6 left-3 right-3 lg:left-auto lg:right-16 lg:w-96 z-[455] p-3 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 shadow-lg flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-sky-600/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                    <LocateFixed className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      Show stops near you
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      Allow GPS to locate your Canadian highway corridor
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleRequestUserLocation}
                    className="min-h-[36px] px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    Allow
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocationPromptDismissed(true)}
                    aria-label="Dismiss location prompt"
                    className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Notice when explicit GPS location is outside Canada */}
            {showOutsideCanadaNotice && (
              <div className="fixed bottom-[220px] lg:bottom-6 left-3 right-3 lg:left-auto lg:right-16 lg:w-96 z-[455] p-3 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-amber-300 dark:border-amber-700 shadow-lg flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Your location is outside Canada
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    RoadAhead stays focused on Canada. Select any province, territory, or route to explore Canadian highways.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOutsideCanadaDismissed(true)}
                  aria-label="Dismiss outside Canada notice"
                  className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </>
        )}

        {activeTab === 'search' && (
          <SearchView
            selectedRegion={selectedRegion}
            locations={locations}
            selectedCategory={selectedCategory}
            isLoadingServices={isLoadingServices}
            servicesError={servicesError}
            distanceUnit={settings.distanceUnit}
            onSelectRegion={(r) => void handleSelectRegion(r, { stayOnTab: true })}
            onSelectCategory={setSelectedCategory}
            onSelectLocation={setSelectedLocation}
            onJumpToPlace={handleJumpToPlace}
            onRetryLoadServices={handleRefreshLive}
          />
        )}

        {activeTab === 'saved' && (
          <SavedView
            savedLocations={savedLocations}
            savedRoutes={savedRoutes}
            distanceUnit={settings.distanceUnit}
            onSelectLocation={setSelectedLocation}
            onRemoveLocation={handleRemoveSavedLocation}
            onLoadSavedRoute={(saved) => handleCalculateRoute(saved.origin, saved.destination)}
            onRemoveSavedRoute={handleRemoveSavedRoute}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            userLocation={userLocation}
            onUpdateSettings={handleUpdateSettings}
            onRequestUserLocation={handleRequestUserLocation}
            onDatasetChanged={handleDatasetChanged}
            onOpenHome={openLanding}
          />
        )}
      </main>

      {/* Modals & Detail Sheets */}
      {selectedLocation && (
        <LocationDetailSheet
          location={selectedLocation}
          distanceUnit={settings.distanceUnit}
          isSaved={isSelectedLocationSaved}
          onClose={() => setSelectedLocation(null)}
          onToggleSave={handleToggleSaveLocation}
          onRouteHere={handleRouteToService}
        />
      )}

      {isRoutePlannerOpen && (
        <RoutePlannerSheet
          initialOrigin={activeRoute?.origin ?? null}
          initialDestination={prefillDestination ?? activeRoute?.destination ?? null}
          userLocation={userLocation}
          isRouting={isRouting}
          routeError={routeError}
          onRequestUserLocation={handleRequestUserLocation}
          onClose={() => {
            setIsRoutePlannerOpen(false);
            setPrefillDestination(null);
          }}
          onCalculateRoute={handleCalculateRoute}
        />
      )}

      {isRegionSelectorOpen && (
        <RegionSelectorSheet
          selectedRegion={selectedRegion}
          onSelectRegion={handleSelectRegion}
          onClose={() => setIsRegionSelectorOpen(false)}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
