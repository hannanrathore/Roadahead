import type {
  BoundingBox,
  GeoPoint,
  HighwayExitNode,
  HighwayServiceLocation,
  ProviderStatus,
  ServiceQueryOptions,
  ServiceQueryResult,
} from '../../types/roadahead';
import type { IHighwayServiceProvider } from './providerTypes';
import type { RegionalCoverageCheck, RegionalDatasetProvider } from './regionalDatasetProvider';

export interface CompositeProviderConfig {
  regionalProvider?: RegionalDatasetProvider;
  liveProvider?: IHighwayServiceProvider;
  supplementWithLiveByDefault?: boolean;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function normalizeDedupKey(item: {
  id: string;
  coordinates: GeoPoint;
  name?: string | null;
}): string {
  if (/^(osm|exit)-(node|way|relation)-\d+$/.test(item.id)) {
    return item.id;
  }
  const cleanName = (item.name ?? '').trim().toLowerCase();
  return `${item.coordinates.lat.toFixed(4)},${item.coordinates.lng.toFixed(4)}:${cleanName}`;
}

function deduplicateLocations(
  primary: HighwayServiceLocation[],
  supplemental: HighwayServiceLocation[]
): HighwayServiceLocation[] {
  const byKey = new Map<string, HighwayServiceLocation>();
  for (const loc of primary) {
    byKey.set(normalizeDedupKey(loc), loc);
  }
  for (const loc of supplemental) {
    const key = normalizeDedupKey(loc);
    if (!byKey.has(key)) {
      byKey.set(key, loc);
    }
  }
  return Array.from(byKey.values());
}

function deduplicateExits(
  primary: HighwayExitNode[],
  supplemental: HighwayExitNode[]
): HighwayExitNode[] {
  const byKey = new Map<string, HighwayExitNode>();
  for (const ex of primary) {
    byKey.set(normalizeDedupKey({ id: ex.id, coordinates: ex.coordinates, name: ex.exitRef || ex.name }), ex);
  }
  for (const ex of supplemental) {
    const key = normalizeDedupKey({
      id: ex.id,
      coordinates: ex.coordinates,
      name: ex.exitRef || ex.name,
    });
    if (!byKey.has(key)) {
      byKey.set(key, ex);
    }
  }
  return Array.from(byKey.values());
}

export class CompositeServiceProvider implements IHighwayServiceProvider {
  readonly id = 'composite_highway_provider';
  readonly name = 'RoadAhead Multi-Source Highway Provider';

  private readonly regionalProvider?: RegionalDatasetProvider;
  private readonly liveProvider?: IHighwayServiceProvider;
  private readonly supplementWithLiveByDefault: boolean;

  constructor(config: CompositeProviderConfig) {
    this.regionalProvider = config.regionalProvider;
    this.liveProvider = config.liveProvider;
    this.supplementWithLiveByDefault = Boolean(config.supplementWithLiveByDefault);
  }

  async getProviderStatus(): Promise<ProviderStatus> {
    const checks = await Promise.all([
      this.regionalProvider?.getProviderStatus().catch((err): ProviderStatus => ({
        id: 'regional_dataset',
        name: 'Regional OpenStreetMap Dataset',
        kind: 'regional_pack',
        available: false,
        reason: err instanceof Error ? err.message : 'Status check failed',
        checkedAt: new Date().toISOString(),
      })),
      this.liveProvider?.getProviderStatus().catch((err): ProviderStatus => ({
        id: 'overpass_live',
        name: 'OpenStreetMap Overpass (Live)',
        kind: 'live_overpass',
        available: false,
        reason: err instanceof Error ? err.message : 'Status check failed',
        checkedAt: new Date().toISOString(),
      })),
    ]);

    const regionalStatus = checks[0];
    const liveStatus = checks[1];
    const available = Boolean(regionalStatus?.available || liveStatus?.available);

    const reasons = [regionalStatus?.reason, liveStatus?.reason].filter(Boolean).join(' · ');

    return {
      id: this.id,
      name: this.name,
      kind: regionalStatus?.available ? 'regional_pack' : 'live_overpass',
      available,
      installedRegions: regionalStatus?.installedRegions ?? [],
      healthyEndpoints: liveStatus?.healthyEndpoints,
      totalEndpoints: liveStatus?.totalEndpoints,
      reason: reasons || 'No providers configured',
      checkedAt: new Date().toISOString(),
    };
  }

  async fetchInBounds(
    bounds: BoundingBox,
    options?: ServiceQueryOptions
  ): Promise<ServiceQueryResult> {
    let coverage: RegionalCoverageCheck = {
      detectedRegions: [],
      installedRegions: [],
      missingRegions: [],
    };
    let regionalCheckError: unknown = null;

    if (this.regionalProvider) {
      try {
        coverage = await this.regionalProvider.checkBoundsCoverage(bounds, options);
      } catch (err) {
        if (isAbortError(err)) throw err;
        regionalCheckError = err;
      }
    }

    return this.executeWithPriority(
      coverage,
      (opts) => this.regionalProvider!.fetchInBounds(bounds, opts),
      (opts) => this.liveProvider!.fetchInBounds(bounds, opts),
      options,
      regionalCheckError
    );
  }

  async fetchAlongRoute(
    routePoints: GeoPoint[],
    options?: ServiceQueryOptions
  ): Promise<ServiceQueryResult> {
    let coverage: RegionalCoverageCheck = {
      detectedRegions: [],
      installedRegions: [],
      missingRegions: [],
    };
    let regionalCheckError: unknown = null;

    if (this.regionalProvider) {
      try {
        coverage = await this.regionalProvider.checkRouteCoverage(routePoints, options);
      } catch (err) {
        if (isAbortError(err)) throw err;
        regionalCheckError = err;
      }
    }

    return this.executeWithPriority(
      coverage,
      (opts) => this.regionalProvider!.fetchAlongRoute(routePoints, opts),
      (opts) => this.liveProvider!.fetchAlongRoute(routePoints, opts),
      options,
      regionalCheckError
    );
  }

  private async executeWithPriority(
    coverage: RegionalCoverageCheck,
    runRegional: (opts?: ServiceQueryOptions) => Promise<ServiceQueryResult>,
    runLive: (opts?: ServiceQueryOptions) => Promise<ServiceQueryResult>,
    options?: ServiceQueryOptions,
    regionalPrecheckError?: unknown
  ): Promise<ServiceQueryResult> {
    if (options?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const hasInstalledCoverage =
      Boolean(this.regionalProvider) &&
      !regionalPrecheckError &&
      coverage.installedRegions.length > 0;
    const hasMissingCoverage = coverage.missingRegions.length > 0;
    const forceLiveFirst = Boolean(options?.preferLive || options?.forceRefresh);
    const shouldSupplement = Boolean(
      options?.supplementWithLive ?? this.supplementWithLiveByDefault
    );

    // 1. Live-preferred mode (explicit user "Refresh Live" or preferLive option)
    if (forceLiveFirst && this.liveProvider) {
      try {
        const liveResult = await runLive(options);
        if (!hasInstalledCoverage || !this.regionalProvider) {
          return liveResult;
        }
        // Supplement live results with installed regional snapshot records not returned by Overpass
        const regionalResult = await runRegional(options).catch((err) => {
          if (isAbortError(err)) throw err;
          return null;
        });
        if (!regionalResult || regionalResult.locations.length === 0) {
          return liveResult;
        }
        return this.mergeResults(liveResult, regionalResult);
      } catch (liveErr) {
        if (isAbortError(liveErr)) throw liveErr;
        if (hasInstalledCoverage && this.regionalProvider) {
          const fallback = await runRegional(options);
          return {
            ...fallback,
            diagnostics: {
              ...fallback.diagnostics,
              note: `Live Overpass failed (${
                liveErr instanceof Error ? liveErr.message : 'unavailable'
              }); served from installed regional dataset.`,
            },
          };
        }
        throw liveErr;
      }
    }

    // 2. Priority 1: Regional dataset(s) when installed for the area/route
    if (hasInstalledCoverage && this.regionalProvider) {
      let regionalResult: ServiceQueryResult;
      try {
        regionalResult = await runRegional(options);
      } catch (regionalErr) {
        if (isAbortError(regionalErr)) throw regionalErr;
        if (this.liveProvider) {
          const liveFallback = await runLive(options);
          return {
            ...liveFallback,
            diagnostics: {
              ...liveFallback.diagnostics,
              note: `Regional dataset unavailable (${
                regionalErr instanceof Error ? regionalErr.message : 'read error'
              }); served from live Overpass.`,
            },
          };
        }
        throw regionalErr;
      }

      const isBrowserOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;

      if (isBrowserOffline) {
        return {
          ...regionalResult,
          diagnostics: {
            ...regionalResult.diagnostics,
            note: `Offline mode: served from installed regional pack(s) (${coverage.installedRegions.join(
              ', '
            )}).`,
          },
        };
      }

      // Query Overpass as a supplemental source only if region coverage is partial or supplementation is requested
      if (this.liveProvider && (hasMissingCoverage || shouldSupplement)) {
        try {
          const liveResult = await runLive(options);
          return this.mergeResults(regionalResult, liveResult);
        } catch (liveErr) {
          if (isAbortError(liveErr)) throw liveErr;
          return {
            ...regionalResult,
            diagnostics: {
              ...regionalResult.diagnostics,
              note: `Regional pack served (${coverage.installedRegions.join(
                ', '
              )}); supplemental live Overpass skipped (${
                liveErr instanceof Error ? liveErr.message : 'unavailable'
              }).`,
            },
          };
        }
      }

      return regionalResult;
    }

    // 3. Priority 2: Live Overpass provider when no regional pack covers the area (or regional storage failed)
    if (this.liveProvider) {
      const liveResult = await runLive(options);
      if (regionalPrecheckError) {
        return {
          ...liveResult,
          diagnostics: {
            ...liveResult.diagnostics,
            note: `Regional dataset unavailable (${
              regionalPrecheckError instanceof Error
                ? regionalPrecheckError.message
                : 'read error'
            }); served from live Overpass.`,
          },
        };
      }
      return liveResult;
    }

    // 4. Fallback: empty regional result with diagnostics if only regional provider is configured
    if (this.regionalProvider) {
      return runRegional(options);
    }

    const now = new Date().toISOString();
    return {
      locations: [],
      exits: [],
      sourceKind: 'regional_pack',
      sourceLabel: 'No Data Provider Available',
      datasetVersion: null,
      snapshotDate: null,
      fromCache: false,
      cachedAt: null,
      verificationStatus: 'osm_regional_snapshot',
      queryTimestamp: now,
      diagnostics: {
        queryKey: 'none',
        areaLabel: options?.areaLabel || 'Unknown area',
        fromCache: false,
        cachedAt: null,
        attempts: [],
        totalDurationMs: 0,
        resultCount: 0,
        sourceKind: 'regional_pack',
        note: 'No highway service providers configured.',
      },
    };
  }

  private mergeResults(
    primary: ServiceQueryResult,
    supplemental: ServiceQueryResult
  ): ServiceQueryResult {
    // Prefer fresh live records over snapshot/cached records when the same OSM object appears in both
    const liveIsPrimary =
      supplemental.sourceKind === 'live_overpass' && !supplemental.fromCache;

    const mergedLocations = liveIsPrimary
      ? deduplicateLocations(supplemental.locations, primary.locations)
      : deduplicateLocations(primary.locations, supplemental.locations);

    const mergedExits = liveIsPrimary
      ? deduplicateExits(supplemental.exits, primary.exits)
      : deduplicateExits(primary.exits, supplemental.exits);

    return {
      ...primary,
      locations: mergedLocations,
      exits: mergedExits,
      sourceLabel:
        supplemental.locations.length > 0
          ? `${primary.sourceLabel} + ${supplemental.sourceLabel}`
          : primary.sourceLabel,
      diagnostics: {
        ...primary.diagnostics,
        attempts: [
          ...primary.diagnostics.attempts,
          ...supplemental.diagnostics.attempts,
        ],
        totalDurationMs:
          primary.diagnostics.totalDurationMs + supplemental.diagnostics.totalDurationMs,
        resultCount: mergedLocations.length + mergedExits.length,
        note: [primary.diagnostics.note, supplemental.diagnostics.note]
          .filter(Boolean)
          .join(' | ') || null,
      },
    };
  }
}
