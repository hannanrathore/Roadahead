import {
  CANADIAN_REGIONS,
  findRegionsAlongPoints,
  findRegionsIntersectingBounds,
  REGION_BY_CODE,
} from '../../data/canadianRegions';
import type {
  BoundingBox,
  GeoPoint,
  HighwayExitNode,
  HighwayServiceLocation,
  OverpassQueryDiagnostics,
  ProviderStatus,
  ProvinceTerritoryCode,
  RegionalDatasetMetadata,
  ServiceQueryOptions,
  ServiceQueryResult,
} from '../../types/roadahead';
import {
  buildRoutePolylineIndex,
  clampBoundingBox,
  isPointNearBounds,
  projectPointOntoIndexedRoute,
} from '../geoUtils';
import { normalizeCorridorKm } from '../routeIntelligence';
import { regionalDatasetDb, type RegionalDatasetDatabase } from '../storage/regionalDatasetDb';
import {
  resolveDeterministicProvinceOwnership,
  selectDeterministicLocationCopy,
  type AuthoritativeBoundaryLookup,
  type LocationPackCopy,
} from '../datasets/provinceOwnership';
import type { IHighwayServiceProvider } from './providerTypes';

export interface RegionalCoverageCheck {
  detectedRegions: ProvinceTerritoryCode[];
  installedRegions: ProvinceTerritoryCode[];
  missingRegions: ProvinceTerritoryCode[];
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
}

function isPointInBounds(pt: GeoPoint, bounds: BoundingBox): boolean {
  return (
    pt.lat >= bounds.south &&
    pt.lat <= bounds.north &&
    pt.lng >= bounds.west &&
    pt.lng <= bounds.east
  );
}

export class RegionalDatasetProvider implements IHighwayServiceProvider {
  readonly id = 'regional_dataset';
  readonly name = 'Regional OpenStreetMap Dataset';

  private readonly db: RegionalDatasetDatabase;
  private readonly routeCorridorKm: number;
  private readonly authoritativeBoundaryLookup?: AuthoritativeBoundaryLookup;

  constructor(
    db: RegionalDatasetDatabase = regionalDatasetDb,
    routeCorridorKm = 15,
    authoritativeBoundaryLookup?: AuthoritativeBoundaryLookup
  ) {
    this.db = db;
    this.routeCorridorKm = routeCorridorKm;
    this.authoritativeBoundaryLookup = authoritativeBoundaryLookup;
  }

  detectRegionsForBounds(
    bounds: BoundingBox,
    explicitRegion?: ProvinceTerritoryCode | null,
    strictRegion = false
  ): ProvinceTerritoryCode[] {
    if (strictRegion && explicitRegion && explicitRegion in REGION_BY_CODE) {
      return [explicitRegion];
    }
    const intersecting = findRegionsIntersectingBounds(clampBoundingBox(bounds));
    if (explicitRegion && explicitRegion in REGION_BY_CODE && !intersecting.includes(explicitRegion)) {
      return [explicitRegion, ...intersecting];
    }
    if (explicitRegion && explicitRegion in REGION_BY_CODE && intersecting.includes(explicitRegion)) {
      return [explicitRegion, ...intersecting.filter((r) => r !== explicitRegion)];
    }
    return intersecting;
  }

  detectRegionsForRoute(
    routePoints: GeoPoint[],
    explicitRegion?: ProvinceTerritoryCode | null
  ): ProvinceTerritoryCode[] {
    const along = findRegionsAlongPoints(routePoints);
    if (explicitRegion && explicitRegion in REGION_BY_CODE && !along.includes(explicitRegion)) {
      return [explicitRegion, ...along];
    }
    return along;
  }

  async getAllRegionStatuses(): Promise<RegionalDatasetMetadata[]> {
    return this.db.getAllRegionMetadata();
  }

  async isRegionInstalled(regionCode: ProvinceTerritoryCode): Promise<boolean> {
    const meta = await this.db.getRegionMetadata(regionCode);
    return meta.installStatus === 'installed';
  }

  async checkBoundsCoverage(
    bounds: BoundingBox,
    options?: ServiceQueryOptions
  ): Promise<RegionalCoverageCheck> {
    throwIfAborted(options?.signal);
    const detectedRegions = this.detectRegionsForBounds(
      bounds,
      options?.regionCode,
      Boolean(options?.strictRegion)
    );
    return this.evaluateCoverage(detectedRegions, options?.signal);
  }

  async checkRouteCoverage(
    routePoints: GeoPoint[],
    options?: ServiceQueryOptions
  ): Promise<RegionalCoverageCheck> {
    throwIfAborted(options?.signal);
    const detectedRegions = this.detectRegionsForRoute(routePoints, options?.regionCode);
    return this.evaluateCoverage(detectedRegions, options?.signal);
  }

  private async evaluateCoverage(
    detectedRegions: ProvinceTerritoryCode[],
    signal?: AbortSignal
  ): Promise<RegionalCoverageCheck> {
    const allMeta = await this.db.getAllRegionMetadata();
    throwIfAborted(signal);
    const installedSet = new Set(
      allMeta.filter((m) => m.installStatus === 'installed').map((m) => m.regionCode)
    );

    const installedRegions = detectedRegions.filter((code) => installedSet.has(code));
    const missingRegions = detectedRegions.filter((code) => !installedSet.has(code));
    return {
      detectedRegions,
      installedRegions,
      missingRegions,
    };
  }

  async getProviderStatus(): Promise<ProviderStatus> {
    const allMeta = await this.db.getAllRegionMetadata();
    const installedRegions = allMeta
      .filter((m) => m.installStatus === 'installed')
      .map((m) => m.regionCode);

    return {
      id: this.id,
      name: this.name,
      kind: 'regional_pack',
      available: installedRegions.length > 0,
      installedRegions,
      reason:
        installedRegions.length > 0
          ? `${installedRegions.length}/${CANADIAN_REGIONS.length} regional dataset(s) installed`
          : 'No offline regional datasets installed yet',
      checkedAt: new Date().toISOString(),
    };
  }

  async fetchInBounds(
    bounds: BoundingBox,
    options?: ServiceQueryOptions
  ): Promise<ServiceQueryResult> {
    const startMs = Date.now();
    const signal = options?.signal;
    throwIfAborted(signal);

    const clamped = clampBoundingBox(bounds);
    const areaLabel =
      options?.areaLabel ||
      `Regional bounds (${clamped.south.toFixed(2)}, ${clamped.west.toFixed(2)})`;
    const queryKey = `pack-bbox:${clamped.south.toFixed(2)},${clamped.west.toFixed(2)},${clamped.north.toFixed(2)},${clamped.east.toFixed(2)}`;

    const coverage = await this.checkBoundsCoverage(clamped, options);
    throwIfAborted(signal);

    if (coverage.installedRegions.length === 0) {
      return this.buildEmptyResult(queryKey, areaLabel, coverage.detectedRegions, startMs);
    }

    const locationCandidates = new Map<string, LocationPackCopy[]>();
    const matchedExits: HighwayExitNode[] = [];
    const seenExits = new Set<string>();
    const versions = new Set<string>();
    const snapshots = new Set<string>();

    for (const regionCode of coverage.installedRegions) {
      throwIfAborted(signal);
      const pack = await this.db.getRegionalPack(regionCode);
      throwIfAborted(signal);
      if (!pack) continue;

      if (pack.datasetVersion) versions.add(pack.datasetVersion);
      if (pack.snapshotDate) snapshots.add(pack.snapshotDate);
      const snapshotLabel = pack.snapshotDate
        ? `Regional OSM Snapshot (${pack.snapshotDate})`
        : 'Regional OSM Snapshot';

      const toleranceDeg =
        options?.strictRegion && options?.regionCode === regionCode ? 0.25 : 0;
      const effectiveBounds: BoundingBox =
        toleranceDeg > 0
          ? {
              south: clamped.south - toleranceDeg,
              west: clamped.west - toleranceDeg,
              north: clamped.north + toleranceDeg,
              east: clamped.east + toleranceDeg,
            }
          : clamped;

      for (const loc of pack.locations) {
        if (!isPointInBounds(loc.coordinates, effectiveBounds)) continue;
        const enrichedCopy: LocationPackCopy = {
          packRegionCode: regionCode,
          location: {
            ...loc,
            verificationStatus: 'osm_regional_snapshot',
            sourceLabel: snapshotLabel,
            datasetVersion: pack.datasetVersion,
            snapshotDate: pack.snapshotDate,
            isCached: false,
          },
        };
        const existingCopies = locationCandidates.get(loc.id);
        if (existingCopies) existingCopies.push(enrichedCopy);
        else locationCandidates.set(loc.id, [enrichedCopy]);
      }

      for (const exit of pack.exits) {
        if (!isPointInBounds(exit.coordinates, effectiveBounds)) continue;
        if (seenExits.has(exit.id)) continue;
        seenExits.add(exit.id);
        matchedExits.push({
          ...exit,
          verificationStatus: 'osm_regional_snapshot',
          sourceLabel: snapshotLabel,
          datasetVersion: pack.datasetVersion,
          snapshotDate: pack.snapshotDate,
        });
      }
    }

    const matchedLocations: HighwayServiceLocation[] = [];
    for (const copies of locationCandidates.values()) {
      const ownership = resolveDeterministicProvinceOwnership(
        copies,
        this.authoritativeBoundaryLookup
      );
      const winner = selectDeterministicLocationCopy(copies, ownership.provinceCode);
      matchedLocations.push({
        ...winner.location,
        provinceCode: ownership.provinceCode,
      });
    }

    const now = new Date().toISOString();
    const versionStr = versions.size > 0 ? Array.from(versions).join(', ') : null;
    const snapshotStr = snapshots.size > 0 ? Array.from(snapshots).sort().slice(-1)[0] : null;
    const sourceLabel = snapshotStr
      ? `Regional OSM Snapshot (${snapshotStr})`
      : 'Regional OSM Snapshot';

    const diagnostics: OverpassQueryDiagnostics = {
      queryKey,
      areaLabel,
      fromCache: false,
      cachedAt: null,
      attempts: [],
      totalDurationMs: Date.now() - startMs,
      resultCount: matchedLocations.length + matchedExits.length,
      sourceKind: 'regional_pack',
      note:
        coverage.missingRegions.length > 0
          ? `Installed packs queried: ${coverage.installedRegions.join(', ')}. Missing packs: ${coverage.missingRegions.join(', ')}.`
          : `Served from installed regional pack(s): ${coverage.installedRegions.join(', ')}.`,
    };

    return {
      locations: matchedLocations,
      exits: matchedExits,
      sourceKind: 'regional_pack',
      sourceLabel,
      datasetVersion: versionStr,
      snapshotDate: snapshotStr,
      fromCache: false,
      cachedAt: null,
      verificationStatus: 'osm_regional_snapshot',
      queryTimestamp: now,
      diagnostics,
    };
  }

  async fetchAlongRoute(
    routePoints: GeoPoint[],
    options?: ServiceQueryOptions
  ): Promise<ServiceQueryResult> {
    const startMs = Date.now();
    const signal = options?.signal;
    throwIfAborted(signal);

    const areaLabel = options?.areaLabel || 'Route corridor (Regional Dataset)';
    if (routePoints.length === 0) {
      return this.buildEmptyResult('pack-rt:empty', areaLabel, [], startMs);
    }

    const corridorKm = normalizeCorridorKm(options?.corridorKm ?? this.routeCorridorKm);
    const routeIndex = buildRoutePolylineIndex(routePoints);

    const first = routePoints[0];
    const last = routePoints[routePoints.length - 1];
    const queryKey = `pack-rt:${first.lat.toFixed(2)},${first.lng.toFixed(2)}->${last.lat.toFixed(2)},${last.lng.toFixed(2)}:c${corridorKm}`;

    const coverage = await this.checkRouteCoverage(routePoints, options);
    throwIfAborted(signal);

    if (coverage.installedRegions.length === 0) {
      return this.buildEmptyResult(queryKey, areaLabel, coverage.detectedRegions, startMs);
    }

    const locationCandidates = new Map<string, LocationPackCopy[]>();
    const matchedExits: HighwayExitNode[] = [];
    const seenExits = new Set<string>();
    const versions = new Set<string>();
    const snapshots = new Set<string>();

    for (const regionCode of coverage.installedRegions) {
      throwIfAborted(signal);
      const pack = await this.db.getRegionalPack(regionCode);
      throwIfAborted(signal);
      if (!pack) continue;

      if (pack.datasetVersion) versions.add(pack.datasetVersion);
      if (pack.snapshotDate) snapshots.add(pack.snapshotDate);
      const snapshotLabel = pack.snapshotDate
        ? `Regional OSM Snapshot (${pack.snapshotDate})`
        : 'Regional OSM Snapshot';

      for (const loc of pack.locations) {
        if (!isPointNearBounds(loc.coordinates, routeIndex.bounds, corridorKm)) continue;
        const projection = projectPointOntoIndexedRoute(loc.coordinates, routeIndex);
        if (projection.distanceOffRouteKm > corridorKm) continue;
        const enrichedCopy: LocationPackCopy = {
          packRegionCode: regionCode,
          location: {
            ...loc,
            distanceOffRouteKm: projection.distanceOffRouteKm,
            routeProgressKm: projection.polylineProgressKm,
            verificationStatus: 'osm_regional_snapshot',
            sourceLabel: snapshotLabel,
            datasetVersion: pack.datasetVersion,
            snapshotDate: pack.snapshotDate,
            isCached: false,
          },
        };
        const existingCopies = locationCandidates.get(loc.id);
        if (existingCopies) existingCopies.push(enrichedCopy);
        else locationCandidates.set(loc.id, [enrichedCopy]);
      }

      for (const exit of pack.exits) {
        if (!isPointNearBounds(exit.coordinates, routeIndex.bounds, corridorKm)) continue;
        const projection = projectPointOntoIndexedRoute(exit.coordinates, routeIndex);
        if (projection.distanceOffRouteKm > corridorKm) continue;
        if (seenExits.has(exit.id)) continue;
        seenExits.add(exit.id);
        matchedExits.push({
          ...exit,
          distanceOffRouteKm: projection.distanceOffRouteKm,
          routeProgressKm: projection.polylineProgressKm,
          verificationStatus: 'osm_regional_snapshot',
          sourceLabel: snapshotLabel,
          datasetVersion: pack.datasetVersion,
          snapshotDate: pack.snapshotDate,
        });
      }
    }

    const matchedLocations: HighwayServiceLocation[] = [];
    for (const copies of locationCandidates.values()) {
      const ownership = resolveDeterministicProvinceOwnership(
        copies,
        this.authoritativeBoundaryLookup
      );
      const winner = selectDeterministicLocationCopy(copies, ownership.provinceCode);
      matchedLocations.push({
        ...winner.location,
        provinceCode: ownership.provinceCode,
      });
    }

    matchedLocations.sort((a, b) => (a.routeProgressKm ?? 0) - (b.routeProgressKm ?? 0));
    matchedExits.sort((a, b) => (a.routeProgressKm ?? 0) - (b.routeProgressKm ?? 0));

    const now = new Date().toISOString();
    const versionStr = versions.size > 0 ? Array.from(versions).join(', ') : null;
    const snapshotStr = snapshots.size > 0 ? Array.from(snapshots).sort().slice(-1)[0] : null;
    const sourceLabel = snapshotStr
      ? `Regional OSM Snapshot (${snapshotStr})`
      : 'Regional OSM Snapshot';

    const diagnostics: OverpassQueryDiagnostics = {
      queryKey,
      areaLabel,
      fromCache: false,
      cachedAt: null,
      attempts: [],
      totalDurationMs: Date.now() - startMs,
      resultCount: matchedLocations.length + matchedExits.length,
      sourceKind: 'regional_pack',
      note:
        coverage.missingRegions.length > 0
          ? `Installed route packs: ${coverage.installedRegions.join(', ')} (${corridorKm} km corridor). Missing packs: ${coverage.missingRegions.join(', ')}.`
          : `Served route from installed regional pack(s): ${coverage.installedRegions.join(', ')} (${corridorKm} km corridor).`,
    };

    return {
      locations: matchedLocations,
      exits: matchedExits,
      sourceKind: 'regional_pack',
      sourceLabel,
      datasetVersion: versionStr,
      snapshotDate: snapshotStr,
      fromCache: false,
      cachedAt: null,
      verificationStatus: 'osm_regional_snapshot',
      queryTimestamp: now,
      diagnostics,
    };
  }

  private buildEmptyResult(
    queryKey: string,
    areaLabel: string,
    checkedRegions: ProvinceTerritoryCode[],
    startMs: number
  ): ServiceQueryResult {
    const now = new Date().toISOString();
    const regionNote =
      checkedRegions.length > 0
        ? `No regional pack installed for detected region(s): ${checkedRegions.join(', ')}.`
        : 'No regional pack installed for the queried Canadian area.';

    return {
      locations: [],
      exits: [],
      sourceKind: 'regional_pack',
      sourceLabel: 'Regional OSM Snapshot (Not Installed)',
      datasetVersion: null,
      snapshotDate: null,
      fromCache: false,
      cachedAt: null,
      verificationStatus: 'osm_regional_snapshot',
      queryTimestamp: now,
      diagnostics: {
        queryKey,
        areaLabel,
        fromCache: false,
        cachedAt: null,
        attempts: [],
        totalDurationMs: Date.now() - startMs,
        resultCount: 0,
        sourceKind: 'regional_pack',
        note: regionNote,
      },
    };
  }
}

export const regionalDatasetProvider = new RegionalDatasetProvider();
