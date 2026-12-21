import { CANADIAN_REGIONS, REGION_BY_CODE } from '../../data/canadianRegions';
import {
  checkCoordinateWithinRegionBounds,
  REGION_BOUNDS_TOLERANCE_DEG,
} from '../../data/regionBoundsValidation';
import type {
  ProvinceTerritoryCode,
  RegionalDatasetManifest,
  RegionalDatasetManifestEntry,
  RegionalDatasetMetadata,
  RegionalDatasetPack,
  ServiceCategory,
} from '../../types/roadahead';
import { regionalDatasetDb, type RegionalDatasetDatabase } from '../storage/regionalDatasetDb';
import {
  regionalDatasetRepository,
  type DownloadProgressEvent,
  type RegionalDatasetRepository,
} from './regionalDatasetRepository';

const VALID_SERVICE_CATEGORIES = new Set<ServiceCategory>([
  'fuel',
  'restaurant',
  'hotel',
  'rest_area',
  'washroom',
  'ev_charging',
  'truck_stop',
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

export type InstallPipelineStage =
  | 'fetching_manifest'
  | 'validating_metadata'
  | 'downloading'
  | 'verifying_checksum'
  | 'decompressing'
  | 'validating_records'
  | 'installing_db'
  | 'completed';

export interface InstallProgressInfo {
  regionCode: ProvinceTerritoryCode;
  stage: InstallPipelineStage;
  message: string;
  loadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export interface ManagedRegionState {
  regionCode: ProvinceTerritoryCode;
  regionName: string;
  regionType: 'Province' | 'Territory';
  installed: RegionalDatasetMetadata;
  remoteEntry: RegionalDatasetManifestEntry | null;
  availableForDownload: boolean;
  hasUpdate: boolean;
  activeProgress: InstallProgressInfo | null;
  lastError: string | null;
}

export interface StorageSummary {
  installedPacksBytes: number;
  browserUsageBytes: number | null;
  browserQuotaBytes: number | null;
  installedCount: number;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto SHA-256 verification is not supported in this browser.');
  }
  // Copy into a plain ArrayBuffer so SharedArrayBuffer views never fail SubtleCrypto
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  const view = new Uint8Array(digest);
  return Array.from(view)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function decompressGzipBytesToText(bytes: Uint8Array): Promise<string> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser DecompressionStream API is required to extract regional datasets.');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const gzStream = new Blob([copy.buffer]).stream();
  const decompressedStream = gzStream.pipeThrough(new DecompressionStream('gzip'));
  try {
    return await new Response(decompressedStream).text();
  } catch (err) {
    throw new Error(
      `Corrupted or invalid gzip archive (${err instanceof Error ? err.message : 'decompression failed'}).`
    );
  }
}

export function validateDecompressedPack(params: {
  pack: unknown;
  expectedRegionCode: ProvinceTerritoryCode;
  manifestEntry: RegionalDatasetManifestEntry;
}): RegionalDatasetPack {
  const { pack, expectedRegionCode, manifestEntry } = params;
  if (!pack || typeof pack !== 'object') {
    throw new Error('Downloaded dataset JSON is not an object.');
  }

  const candidate = pack as RegionalDatasetPack;
  if (candidate.regionCode !== expectedRegionCode) {
    throw new Error(
      `Dataset regionCode mismatch: expected ${expectedRegionCode}, received ${String(candidate.regionCode)}.`
    );
  }
  if (!candidate.datasetVersion || !candidate.snapshotDate) {
    throw new Error('Dataset pack is missing version or snapshot date.');
  }
  if (candidate.datasetVersion !== manifestEntry.datasetVersion) {
    throw new Error(
      `Dataset version mismatch: expected ${manifestEntry.datasetVersion}, received ${candidate.datasetVersion}.`
    );
  }
  if (!Array.isArray(candidate.locations) || !Array.isArray(candidate.exits)) {
    throw new Error('Dataset pack is missing locations or exits arrays.');
  }
  if (candidate.locations.length !== manifestEntry.recordCount) {
    throw new Error(
      `Record count mismatch: expected ${manifestEntry.recordCount} services, got ${candidate.locations.length}.`
    );
  }
  if (candidate.exits.length !== manifestEntry.exitCount) {
    throw new Error(
      `Exit count mismatch: expected ${manifestEntry.exitCount} exits, got ${candidate.exits.length}.`
    );
  }

  const regionBounds = REGION_BY_CODE[expectedRegionCode]?.bounds;
  const seenIds = new Set<string>();
  const seenOsmKeys = new Set<string>();

  for (const loc of candidate.locations) {
    if (!loc || typeof loc.id !== 'string' || loc.id.trim().length === 0) {
      throw new Error('Dataset contains a service record with a missing identifier.');
    }
    if (seenIds.has(loc.id)) {
      throw new Error(`Dataset contains duplicate service ID: ${loc.id}`);
    }
    seenIds.add(loc.id);

    if (loc.osmElementType && loc.osmElementId !== undefined) {
      const osmKey = `loc:${loc.osmElementType}/${loc.osmElementId}`;
      if (seenOsmKeys.has(osmKey)) {
        throw new Error(`Dataset contains duplicate OSM element: ${osmKey}`);
      }
      seenOsmKeys.add(osmKey);
    }

    if (!VALID_SERVICE_CATEGORIES.has(loc.category)) {
      throw new Error(`Dataset contains unsupported service category: ${String(loc.category)}`);
    }

    if (
      !loc.coordinates ||
      !Number.isFinite(loc.coordinates.lat) ||
      !Number.isFinite(loc.coordinates.lng)
    ) {
      throw new Error(`Dataset record ${loc.id} has invalid coordinates.`);
    }

    if (regionBounds) {
      const boundsCheck = checkCoordinateWithinRegionBounds(
        loc.coordinates.lat,
        loc.coordinates.lng,
        regionBounds,
        REGION_BOUNDS_TOLERANCE_DEG
      );
      if (!boundsCheck.valid) {
        throw new Error(
          `Dataset record ${loc.id} lies outside ${expectedRegionCode} bounds: ${boundsCheck.reason}`
        );
      }
    }
  }

  for (const ex of candidate.exits) {
    if (!ex || typeof ex.id !== 'string' || ex.id.trim().length === 0) {
      throw new Error('Dataset contains an exit record with a missing identifier.');
    }
    if (seenIds.has(ex.id)) {
      throw new Error(`Dataset contains duplicate exit ID: ${ex.id}`);
    }
    seenIds.add(ex.id);

    if (ex.osmElementType && ex.osmElementId !== undefined) {
      const osmKey = `exit:${ex.osmElementType}/${ex.osmElementId}`;
      if (seenOsmKeys.has(osmKey)) {
        throw new Error(`Dataset contains duplicate OSM exit element: ${osmKey}`);
      }
      seenOsmKeys.add(osmKey);
    }

    if (
      !ex.coordinates ||
      !Number.isFinite(ex.coordinates.lat) ||
      !Number.isFinite(ex.coordinates.lng)
    ) {
      throw new Error(`Dataset exit ${ex.id} has invalid coordinates.`);
    }

    if (regionBounds) {
      const boundsCheck = checkCoordinateWithinRegionBounds(
        ex.coordinates.lat,
        ex.coordinates.lng,
        regionBounds,
        REGION_BOUNDS_TOLERANCE_DEG
      );
      if (!boundsCheck.valid) {
        throw new Error(
          `Dataset exit ${ex.id} lies outside ${expectedRegionCode} bounds: ${boundsCheck.reason}`
        );
      }
    }
  }

  return candidate;
}

export class RegionalDatasetManager {
  private readonly db: RegionalDatasetDatabase;
  private readonly repository: RegionalDatasetRepository;
  private activeControllers = new Map<ProvinceTerritoryCode, AbortController>();
  private activeProgress = new Map<ProvinceTerritoryCode, InstallProgressInfo>();
  private regionErrors = new Map<ProvinceTerritoryCode, string>();
  private manifest: RegionalDatasetManifest | null = null;
  private manifestError: string | null = null;
  private reconciled = false;

  constructor(
    db: RegionalDatasetDatabase = regionalDatasetDb,
    repository: RegionalDatasetRepository = regionalDatasetRepository
  ) {
    this.db = db;
    this.repository = repository;
  }

  getRepositoryBaseUrl(): string {
    return this.repository.getBaseUrl();
  }

  getLastManifestError(): string | null {
    return this.manifestError;
  }

  getLastManifest(): RegionalDatasetManifest | null {
    return this.manifest;
  }

  isInstallInFlight(regionCode: ProvinceTerritoryCode): boolean {
    return this.activeControllers.has(regionCode);
  }

  cancelInstall(regionCode: ProvinceTerritoryCode): boolean {
    const controller = this.activeControllers.get(regionCode);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  async refreshManifest(forceRefresh = true): Promise<RegionalDatasetManifest | null> {
    try {
      const m = await this.repository.fetchManifest({ forceRefresh });
      this.manifest = m;
      this.manifestError = null;
      return m;
    } catch (err) {
      this.manifestError =
        err instanceof Error ? err.message : 'Unable to check dataset repository.';
      return this.manifest;
    }
  }

  async getManagedRegionsState(options?: {
    refreshRemoteManifest?: boolean;
  }): Promise<{
    regions: ManagedRegionState[];
    storage: StorageSummary;
    manifestError: string | null;
    manifest: RegionalDatasetManifest | null;
  }> {
    if (!this.reconciled) {
      await this.db.reconcileInterruptedInstalls();
      this.reconciled = true;
    }

    if (options?.refreshRemoteManifest) {
      await this.refreshManifest(true);
    } else if (!this.manifest && !this.manifestError) {
      await this.refreshManifest(false);
    }

    const [installedList, storageEst] = await Promise.all([
      this.db.getAllRegionMetadata(),
      this.db.getStorageUsageEstimate(),
    ]);

    const installedByCode = new Map<ProvinceTerritoryCode, RegionalDatasetMetadata>();
    for (const item of installedList) {
      installedByCode.set(item.regionCode, item);
    }

    const remoteByCode = new Map<ProvinceTerritoryCode, RegionalDatasetManifestEntry>();
    for (const entry of this.manifest?.regions ?? []) {
      remoteByCode.set(entry.regionCode, entry);
    }

    const regions: ManagedRegionState[] = CANADIAN_REGIONS.map((region) => {
      const installed = installedByCode.get(region.code)!;
      const remoteEntry = remoteByCode.get(region.code) ?? null;
      const hasUpdate = Boolean(
        installed.installStatus === 'installed' &&
          remoteEntry &&
          installed.datasetVersion &&
          installed.datasetVersion !== remoteEntry.datasetVersion
      );

      return {
        regionCode: region.code,
        regionName: region.name,
        regionType: region.type,
        installed,
        remoteEntry,
        availableForDownload: Boolean(remoteEntry),
        hasUpdate,
        activeProgress: this.activeProgress.get(region.code) ?? null,
        lastError: this.regionErrors.get(region.code) ?? installed.errorMessage ?? null,
      };
    });

    const installedCount = regions.filter(
      (r) => r.installed.installStatus === 'installed'
    ).length;

    return {
      regions,
      storage: {
        ...storageEst,
        installedCount,
      },
      manifestError: this.manifestError,
      manifest: this.manifest,
    };
  }

  /**
   * Executes the full 12-step download, checksum, decompression, validation, and atomic IDB install.
   * Never overwrites an existing working pack unless the new download passes every validation check.
   */
  async installRegion(
    regionCode: ProvinceTerritoryCode,
    options?: {
      signal?: AbortSignal;
      onProgress?: (info: InstallProgressInfo) => void;
    }
  ): Promise<RegionalDatasetMetadata> {
    if (this.activeControllers.has(regionCode)) {
      throw new Error(
        `A dataset download for ${REGION_BY_CODE[regionCode]?.name ?? regionCode} is already in progress.`
      );
    }

    const internalController = new AbortController();
    this.activeControllers.set(regionCode, internalController);
    this.regionErrors.delete(regionCode);

    const onExternalAbort = () => internalController.abort();
    if (options?.signal) {
      if (options.signal.aborted) {
        this.activeControllers.delete(regionCode);
        throw new DOMException('Download cancelled', 'AbortError');
      }
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const emit = (info: Omit<InstallProgressInfo, 'regionCode'>) => {
      const payload: InstallProgressInfo = { regionCode, ...info };
      this.activeProgress.set(regionCode, payload);
      options?.onProgress?.(payload);
    };

    try {
      // 1. Fetch manifest.json
      emit({
        stage: 'fetching_manifest',
        message: 'Checking dataset manifest...',
        loadedBytes: 0,
        totalBytes: null,
        percent: null,
      });
      const manifest = await this.repository.fetchManifest({
        signal: internalController.signal,
        forceRefresh: true,
      });
      this.manifest = manifest;
      this.manifestError = null;

      // 2. Validate region and dataset metadata
      emit({
        stage: 'validating_metadata',
        message: 'Validating dataset metadata...',
        loadedBytes: 0,
        totalBytes: null,
        percent: null,
      });
      const entry = manifest.regions.find((r) => r.regionCode === regionCode);
      if (!entry) {
        throw new Error(
          `${REGION_BY_CODE[regionCode]?.name ?? regionCode} dataset is not published in the repository yet.`
        );
      }
      if (!entry.downloadUrl || !entry.datasetVersion || !entry.snapshotDate) {
        throw new Error(`Manifest entry for ${regionCode} is incomplete.`);
      }
      if (!entry.sha256 || !/^[a-f0-9]{64}$/i.test(entry.sha256)) {
        throw new Error(`Manifest entry for ${regionCode} is missing a valid SHA-256 checksum.`);
      }

      // 3 & 4. Download .json.gz with streaming progress
      emit({
        stage: 'downloading',
        message: `Downloading ${entry.fileName || `${regionCode.toLowerCase()}.json.gz`}...`,
        loadedBytes: 0,
        totalBytes: entry.byteSize || null,
        percent: 0,
      });
      const compressedBytes = await this.repository.downloadRegionArchive(entry, {
        signal: internalController.signal,
        onProgress: (p: DownloadProgressEvent) => {
          emit({
            stage: 'downloading',
            message: `Downloading (${(p.loadedBytes / 1024).toFixed(1)} KB${
              p.totalBytes ? ` / ${(p.totalBytes / 1024).toFixed(1)} KB` : ''
            })...`,
            loadedBytes: p.loadedBytes,
            totalBytes: p.totalBytes,
            percent: p.percent,
          });
        },
      });

      if (internalController.signal.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }

      // 5 & 6. Calculate SHA-256 and compare with manifest checksum
      emit({
        stage: 'verifying_checksum',
        message: 'Verifying SHA-256 checksum...',
        loadedBytes: compressedBytes.byteLength,
        totalBytes: compressedBytes.byteLength,
        percent: 100,
      });
      const actualSha256 = await computeSha256Hex(compressedBytes);
      if (actualSha256.toLowerCase() !== entry.sha256.toLowerCase()) {
        throw new Error(
          `SHA-256 checksum verification failed for ${regionCode}. Existing installed data was preserved.`
        );
      }

      if (internalController.signal.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }

      // 7. Decompress using browser DecompressionStream
      emit({
        stage: 'decompressing',
        message: 'Decompressing OpenStreetMap archive...',
        loadedBytes: compressedBytes.byteLength,
        totalBytes: compressedBytes.byteLength,
        percent: 100,
      });
      const jsonText = await decompressGzipBytesToText(compressedBytes);

      // 8 & 9. Validate JSON, record structure, region bounds, and duplicate OSM identifiers
      emit({
        stage: 'validating_records',
        message: 'Validating records and region boundaries...',
        loadedBytes: compressedBytes.byteLength,
        totalBytes: compressedBytes.byteLength,
        percent: 100,
      });
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(jsonText);
      } catch {
        throw new Error(`Decompressed ${regionCode} archive does not contain valid JSON.`);
      }

      const validatedPack = validateDecompressedPack({
        pack: parsedJson,
        expectedRegionCode: regionCode,
        manifestEntry: entry,
      });

      if (internalController.signal.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }

      // 10, 11 & 12. Atomically install records, manifest, and metadata into IndexedDB
      emit({
        stage: 'installing_db',
        message: 'Saving dataset to IndexedDB offline storage...',
        loadedBytes: compressedBytes.byteLength,
        totalBytes: compressedBytes.byteLength,
        percent: 100,
      });
      const installedMeta = await this.db.installRegionalDataset({
        pack: validatedPack,
        manifestEntry: entry,
        byteSize: compressedBytes.byteLength,
      });

      emit({
        stage: 'completed',
        message: `Installed ${installedMeta.recordCount + installedMeta.exitCount} records.`,
        loadedBytes: compressedBytes.byteLength,
        totalBytes: compressedBytes.byteLength,
        percent: 100,
      });

      return installedMeta;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        this.regionErrors.set(regionCode, 'Download cancelled.');
        throw err;
      }
      const message =
        err instanceof Error ? err.message : `Failed to install ${regionCode} dataset.`;
      this.regionErrors.set(regionCode, message);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      options?.signal?.removeEventListener('abort', onExternalAbort);
      this.activeControllers.delete(regionCode);
      this.activeProgress.delete(regionCode);
    }
  }

  async deleteRegion(regionCode: ProvinceTerritoryCode): Promise<void> {
    if (this.activeControllers.has(regionCode)) {
      this.cancelInstall(regionCode);
    }
    this.regionErrors.delete(regionCode);
    await this.db.deleteRegionalPack(regionCode);
  }
}

export const regionalDatasetManager = new RegionalDatasetManager();
