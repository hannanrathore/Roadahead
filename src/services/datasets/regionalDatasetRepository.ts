import { REGION_BY_CODE } from '../../data/canadianRegions';
import type {
  ProvinceTerritoryCode,
  RegionalDatasetManifest,
  RegionalDatasetManifestEntry,
} from '../../types/roadahead';

export interface RegionalDatasetRepositoryConfig {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface DownloadProgressEvent {
  loadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export interface RegionAvailabilityCheck {
  regionCode: ProvinceTerritoryCode;
  available: boolean;
  entry: RegionalDatasetManifestEntry | null;
  reason: string | null;
}

export interface RegionVersionCheck {
  regionCode: ProvinceTerritoryCode;
  installedVersion: string | null;
  latestVersion: string | null;
  hasUpdate: boolean;
  entry: RegionalDatasetManifestEntry | null;
}

function getDefaultBaseUrl(): string {
  try {
    const envUrl =
      typeof import.meta !== 'undefined' &&
      import.meta.env &&
      typeof import.meta.env.VITE_REGIONAL_DATASET_BASE_URL === 'string'
        ? import.meta.env.VITE_REGIONAL_DATASET_BASE_URL.trim()
        : '';
    return (envUrl || '/datasets').replace(/\/+$/, '');
  } catch {
    return '/datasets';
  }
}

function createAbortError(): DOMException {
  return new DOMException('Download cancelled', 'AbortError');
}

export function resolveRepositoryAssetUrl(baseUrl: string, assetPath: string): string {
  const trimmed = assetPath.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const cleanAsset = trimmed.replace(/^\.\//, '').replace(/^\/+/, '');
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `${cleanBase}/${cleanAsset}`;
}

export class RegionalDatasetRepository {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private cachedManifest: RegionalDatasetManifest | null = null;

  constructor(config: RegionalDatasetRepositoryConfig = {}) {
    this.baseUrl = (config.baseUrl ?? getDefaultBaseUrl()).replace(/\/+$/, '');
    this.fetchImpl = config.fetchImpl ?? ((...args) => fetch(...args));
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getCachedManifest(): RegionalDatasetManifest | null {
    return this.cachedManifest;
  }

  async fetchManifest(options?: {
    signal?: AbortSignal;
    forceRefresh?: boolean;
  }): Promise<RegionalDatasetManifest> {
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    if (this.cachedManifest && !options?.forceRefresh) {
      return this.cachedManifest;
    }

    const manifestUrl = resolveRepositoryAssetUrl(this.baseUrl, 'manifest.json');
    let res: Response;
    try {
      res = await this.fetchImpl(manifestUrl, {
        method: 'GET',
        cache: 'no-cache',
        signal: options?.signal,
      });
    } catch (err) {
      if (options?.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw createAbortError();
      }
      throw new Error(
        `Unable to reach dataset repository (${
          err instanceof Error ? err.message : 'network error'
        }).`
      );
    }

    if (!res.ok) {
      throw new Error(
        `Dataset manifest unavailable from ${this.baseUrl} (HTTP ${res.status}).`
      );
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text();
    const trimmed = rawText.trimStart();
    if (contentType.includes('text/html') || trimmed.startsWith('<')) {
      throw new Error(
        `Dataset repository returned HTML instead of JSON at ${manifestUrl}.`
      );
    }

    let parsed: RegionalDatasetManifest;
    try {
      parsed = JSON.parse(trimmed) as RegionalDatasetManifest;
    } catch {
      throw new Error('Dataset manifest is not valid JSON.');
    }

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.regions)) {
      throw new Error('Dataset manifest is missing a valid regions list.');
    }

    const validRegions = parsed.regions.filter(
      (entry) =>
        entry &&
        typeof entry.regionCode === 'string' &&
        entry.regionCode in REGION_BY_CODE &&
        typeof entry.datasetVersion === 'string' &&
        typeof entry.downloadUrl === 'string' &&
        entry.status !== 'unavailable' &&
        entry.status !== 'failed'
    );

    const normalizedManifest: RegionalDatasetManifest = {
      ...parsed,
      regions: validRegions,
    };

    this.cachedManifest = normalizedManifest;
    return normalizedManifest;
  }

  async getRegionManifestEntry(
    regionCode: ProvinceTerritoryCode,
    options?: { signal?: AbortSignal; forceRefresh?: boolean }
  ): Promise<RegionalDatasetManifestEntry | null> {
    const manifest = await this.fetchManifest(options);
    return manifest.regions.find((r) => r.regionCode === regionCode) ?? null;
  }

  async checkAvailability(
    regionCode: ProvinceTerritoryCode,
    options?: { signal?: AbortSignal; forceRefresh?: boolean }
  ): Promise<RegionAvailabilityCheck> {
    try {
      const entry = await this.getRegionManifestEntry(regionCode, options);
      if (!entry) {
        return {
          regionCode,
          available: false,
          entry: null,
          reason: `${REGION_BY_CODE[regionCode]?.name ?? regionCode} regional dataset is not published yet.`,
        };
      }
      return {
        regionCode,
        available: true,
        entry,
        reason: null,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      return {
        regionCode,
        available: false,
        entry: null,
        reason: err instanceof Error ? err.message : 'Unable to check dataset availability.',
      };
    }
  }

  async checkVersion(
    regionCode: ProvinceTerritoryCode,
    installedVersion: string | null,
    options?: { signal?: AbortSignal; forceRefresh?: boolean }
  ): Promise<RegionVersionCheck> {
    const entry = await this.getRegionManifestEntry(regionCode, options);
    const latestVersion = entry?.datasetVersion ?? null;
    const hasUpdate = Boolean(
      entry &&
        installedVersion &&
        latestVersion &&
        installedVersion !== latestVersion
    );

    return {
      regionCode,
      installedVersion,
      latestVersion,
      hasUpdate,
      entry,
    };
  }

  async downloadRegionArchive(
    entry: RegionalDatasetManifestEntry,
    options?: {
      signal?: AbortSignal;
      onProgress?: (progress: DownloadProgressEvent) => void;
    }
  ): Promise<Uint8Array> {
    const signal = options?.signal;
    if (signal?.aborted) {
      throw createAbortError();
    }

    const assetUrl = resolveRepositoryAssetUrl(this.baseUrl, entry.downloadUrl);
    let res: Response;
    try {
      res = await this.fetchImpl(assetUrl, {
        method: 'GET',
        cache: 'no-cache',
        signal,
      });
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw createAbortError();
      }
      throw new Error(
        `Interrupted while downloading ${entry.regionCode} dataset (${
          err instanceof Error ? err.message : 'network error'
        }).`
      );
    }

    if (!res.ok) {
      throw new Error(
        `Dataset download unavailable for ${entry.regionCode} (HTTP ${res.status}).`
      );
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      throw new Error(
        `Dataset download for ${entry.regionCode} returned an HTML error page instead of an archive.`
      );
    }

    const contentEncoding = (res.headers.get('content-encoding') || '').toLowerCase();
    if (contentEncoding.includes('gzip')) {
      throw new Error(
        `Server sent Content-Encoding: gzip on ${entry.fileName || entry.regionCode}, causing browser auto-decompression before SHA-256 verification. Host .json.gz as application/gzip without Content-Encoding.`
      );
    }

    const headerTotal = Number(res.headers.get('content-length') || 0);
    const expectedTotal =
      Number.isFinite(headerTotal) && headerTotal > 0
        ? headerTotal
        : entry.byteSize > 0
        ? entry.byteSize
        : null;

    if (!res.body) {
      const buffer = new Uint8Array(await res.arrayBuffer());
      options?.onProgress?.({
        loadedBytes: buffer.byteLength,
        totalBytes: expectedTotal ?? buffer.byteLength,
        percent: 100,
      });
      return buffer;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;

    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => undefined);
          throw createAbortError();
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          loadedBytes += value.byteLength;
          options?.onProgress?.({
            loadedBytes,
            totalBytes: expectedTotal,
            percent: expectedTotal
              ? Math.min(100, Math.round((loadedBytes / expectedTotal) * 100))
              : null,
          });
        }
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw createAbortError();
      }
      throw new Error(
        `Download interrupted for ${entry.regionCode} after ${loadedBytes.toLocaleString()} bytes (${
          err instanceof Error ? err.message : 'stream error'
        }).`
      );
    }

    const combined = new Uint8Array(loadedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    if (combined.byteLength === 0) {
      throw new Error(`Downloaded ${entry.regionCode} archive was empty.`);
    }

    return combined;
  }
}

export const regionalDatasetRepository = new RegionalDatasetRepository();
