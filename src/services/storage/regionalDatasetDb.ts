import { CANADIAN_REGIONS, REGION_BY_CODE } from '../../data/canadianRegions';
import type {
  ProvinceTerritoryCode,
  RegionalDatasetManifestEntry,
  RegionalDatasetMetadata,
  RegionalDatasetPack,
} from '../../types/roadahead';

export const REGIONAL_DATASET_DB_NAME = 'roadahead_regional_datasets_v1';
export const REGIONAL_DATASET_DB_VERSION = 1;

export const REGIONAL_DB_STORES = {
  REGION_METADATA: 'region_metadata',
  DATASET_MANIFEST: 'dataset_manifest',
  REGIONAL_RECORDS: 'regional_records',
} as const;

export function createDefaultRegionMetadata(
  regionCode: ProvinceTerritoryCode
): RegionalDatasetMetadata {
  const region = REGION_BY_CODE[regionCode];
  return {
    regionCode,
    regionName: region?.name ?? regionCode,
    installStatus: 'not_installed',
    datasetVersion: null,
    snapshotDate: null,
    recordCount: 0,
    exitCount: 0,
    byteSize: 0,
    installedAt: null,
    updatedAt: null,
    errorMessage: null,
  };
}

function idbRequestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function idbTransactionComplete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
}

export class RegionalDatasetDatabase {
  private readonly dbName: string;
  private readonly dbVersion: number;
  private dbPromise: Promise<IDBDatabase> | null = null;

  // In-memory fallback strictly for environments where window.indexedDB is unavailable (e.g. Node unit tests)
  private fallbackMetadata = new Map<ProvinceTerritoryCode, RegionalDatasetMetadata>();
  private fallbackManifest = new Map<ProvinceTerritoryCode, RegionalDatasetManifestEntry>();
  private fallbackPacks = new Map<ProvinceTerritoryCode, RegionalDatasetPack>();

  constructor(dbName = REGIONAL_DATASET_DB_NAME, dbVersion = REGIONAL_DATASET_DB_VERSION) {
    this.dbName = dbName;
    this.dbVersion = dbVersion;
  }

  isSupported(): boolean {
    return typeof indexedDB !== 'undefined';
  }

  async openDatabase(): Promise<IDBDatabase | null> {
    if (!this.isSupported()) {
      return null;
    }
    if (this.dbPromise) {
      return this.dbPromise;
    }

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.dbVersion);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(REGIONAL_DB_STORES.REGION_METADATA)) {
          db.createObjectStore(REGIONAL_DB_STORES.REGION_METADATA, {
            keyPath: 'regionCode',
          });
        }
        if (!db.objectStoreNames.contains(REGIONAL_DB_STORES.DATASET_MANIFEST)) {
          db.createObjectStore(REGIONAL_DB_STORES.DATASET_MANIFEST, {
            keyPath: 'regionCode',
          });
        }
        if (!db.objectStoreNames.contains(REGIONAL_DB_STORES.REGIONAL_RECORDS)) {
          db.createObjectStore(REGIONAL_DB_STORES.REGIONAL_RECORDS, {
            keyPath: 'regionCode',
          });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        this.dbPromise = null;
        reject(request.error ?? new Error('Unable to open RegionalDatasetDatabase'));
      };
    });

    return this.dbPromise;
  }

  async getRegionMetadata(regionCode: ProvinceTerritoryCode): Promise<RegionalDatasetMetadata> {
    const db = await this.openDatabase();
    if (!db) {
      return this.fallbackMetadata.get(regionCode) ?? createDefaultRegionMetadata(regionCode);
    }

    const tx = db.transaction(REGIONAL_DB_STORES.REGION_METADATA, 'readonly');
    const store = tx.objectStore(REGIONAL_DB_STORES.REGION_METADATA);
    const result = await idbRequestToPromise<RegionalDatasetMetadata | undefined>(
      store.get(regionCode)
    );
    await idbTransactionComplete(tx);
    return result ?? createDefaultRegionMetadata(regionCode);
  }

  async getAllRegionMetadata(): Promise<RegionalDatasetMetadata[]> {
    const db = await this.openDatabase();
    const byCode = new Map<ProvinceTerritoryCode, RegionalDatasetMetadata>();

    if (!db) {
      for (const [code, meta] of this.fallbackMetadata.entries()) {
        byCode.set(code, meta);
      }
    } else {
      const tx = db.transaction(REGIONAL_DB_STORES.REGION_METADATA, 'readonly');
      const store = tx.objectStore(REGIONAL_DB_STORES.REGION_METADATA);
      const rows = await idbRequestToPromise<RegionalDatasetMetadata[]>(store.getAll());
      await idbTransactionComplete(tx);
      for (const row of rows) {
        byCode.set(row.regionCode, row);
      }
    }

    return CANADIAN_REGIONS.map(
      (region) => byCode.get(region.code) ?? createDefaultRegionMetadata(region.code)
    );
  }

  async putRegionMetadata(metadata: RegionalDatasetMetadata): Promise<void> {
    const db = await this.openDatabase();
    if (!db) {
      this.fallbackMetadata.set(metadata.regionCode, metadata);
      return;
    }

    const tx = db.transaction(REGIONAL_DB_STORES.REGION_METADATA, 'readwrite');
    tx.objectStore(REGIONAL_DB_STORES.REGION_METADATA).put(metadata);
    await idbTransactionComplete(tx);
  }

  async getManifestEntry(
    regionCode: ProvinceTerritoryCode
  ): Promise<RegionalDatasetManifestEntry | null> {
    const db = await this.openDatabase();
    if (!db) {
      return this.fallbackManifest.get(regionCode) ?? null;
    }

    const tx = db.transaction(REGIONAL_DB_STORES.DATASET_MANIFEST, 'readonly');
    const row = await idbRequestToPromise<RegionalDatasetManifestEntry | undefined>(
      tx.objectStore(REGIONAL_DB_STORES.DATASET_MANIFEST).get(regionCode)
    );
    await idbTransactionComplete(tx);
    return row ?? null;
  }

  async getAllManifestEntries(): Promise<RegionalDatasetManifestEntry[]> {
    const db = await this.openDatabase();
    if (!db) {
      return Array.from(this.fallbackManifest.values());
    }

    const tx = db.transaction(REGIONAL_DB_STORES.DATASET_MANIFEST, 'readonly');
    const rows = await idbRequestToPromise<RegionalDatasetManifestEntry[]>(
      tx.objectStore(REGIONAL_DB_STORES.DATASET_MANIFEST).getAll()
    );
    await idbTransactionComplete(tx);
    return rows;
  }

  async putManifestEntries(entries: RegionalDatasetManifestEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const db = await this.openDatabase();
    if (!db) {
      for (const entry of entries) {
        this.fallbackManifest.set(entry.regionCode, entry);
      }
      return;
    }

    const tx = db.transaction(REGIONAL_DB_STORES.DATASET_MANIFEST, 'readwrite');
    const store = tx.objectStore(REGIONAL_DB_STORES.DATASET_MANIFEST);
    for (const entry of entries) {
      store.put(entry);
    }
    await idbTransactionComplete(tx);
  }

  async getRegionalPack(regionCode: ProvinceTerritoryCode): Promise<RegionalDatasetPack | null> {
    const db = await this.openDatabase();
    if (!db) {
      return this.fallbackPacks.get(regionCode) ?? null;
    }

    const tx = db.transaction(REGIONAL_DB_STORES.REGIONAL_RECORDS, 'readonly');
    const pack = await idbRequestToPromise<RegionalDatasetPack | undefined>(
      tx.objectStore(REGIONAL_DB_STORES.REGIONAL_RECORDS).get(regionCode)
    );
    await idbTransactionComplete(tx);
    return pack ?? null;
  }

  async putRegionalPack(pack: RegionalDatasetPack, byteSize = 0): Promise<RegionalDatasetMetadata> {
    return this.installRegionalDataset({ pack, byteSize });
  }

  async installRegionalDataset(params: {
    pack: RegionalDatasetPack;
    manifestEntry?: RegionalDatasetManifestEntry | null;
    byteSize: number;
  }): Promise<RegionalDatasetMetadata> {
    const { pack, manifestEntry, byteSize } = params;
    const now = new Date().toISOString();
    const existingMeta = await this.getRegionMetadata(pack.regionCode);

    const metadata: RegionalDatasetMetadata = {
      regionCode: pack.regionCode,
      regionName: REGION_BY_CODE[pack.regionCode]?.name ?? pack.regionCode,
      installStatus: 'installed',
      datasetVersion: pack.datasetVersion,
      snapshotDate: pack.snapshotDate,
      recordCount: pack.locations.length,
      exitCount: pack.exits.length,
      byteSize,
      installedAt: existingMeta.installedAt ?? now,
      updatedAt: pack.updatedAt || now,
      errorMessage: null,
    };

    const db = await this.openDatabase();
    if (!db) {
      this.fallbackPacks.set(pack.regionCode, pack);
      this.fallbackMetadata.set(pack.regionCode, metadata);
      if (manifestEntry) {
        this.fallbackManifest.set(pack.regionCode, manifestEntry);
      }
      return metadata;
    }

    try {
      const tx = db.transaction(
        [
          REGIONAL_DB_STORES.REGIONAL_RECORDS,
          REGIONAL_DB_STORES.REGION_METADATA,
          REGIONAL_DB_STORES.DATASET_MANIFEST,
        ],
        'readwrite'
      );
      tx.objectStore(REGIONAL_DB_STORES.REGIONAL_RECORDS).put(pack);
      tx.objectStore(REGIONAL_DB_STORES.REGION_METADATA).put(metadata);
      if (manifestEntry) {
        tx.objectStore(REGIONAL_DB_STORES.DATASET_MANIFEST).put(manifestEntry);
      }
      await idbTransactionComplete(tx);
      return metadata;
    } catch (err) {
      if (
        err instanceof DOMException &&
        (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
      ) {
        throw new Error(
          `Not enough browser storage space to install ${metadata.regionName}. Remove unused datasets or free browser storage and retry.`
        );
      }
      throw err;
    }
  }

  async reconcileInterruptedInstalls(): Promise<RegionalDatasetMetadata[]> {
    const allMeta = await this.getAllRegionMetadata();
    for (const meta of allMeta) {
      if (meta.installStatus === 'downloading') {
        const existingPack = await this.getRegionalPack(meta.regionCode);
        if (existingPack) {
          await this.putRegionMetadata({
            ...meta,
            installStatus: 'installed',
            datasetVersion: existingPack.datasetVersion,
            snapshotDate: existingPack.snapshotDate,
            recordCount: existingPack.locations.length,
            exitCount: existingPack.exits.length,
            errorMessage: null,
          });
        } else {
          await this.putRegionMetadata(createDefaultRegionMetadata(meta.regionCode));
        }
      }
    }
    return this.getAllRegionMetadata();
  }

  async getStorageUsageEstimate(): Promise<{
    installedPacksBytes: number;
    browserUsageBytes: number | null;
    browserQuotaBytes: number | null;
  }> {
    const allMeta = await this.getAllRegionMetadata();
    const installedPacksBytes = allMeta.reduce(
      (sum, m) => (m.installStatus === 'installed' ? sum + (m.byteSize || 0) : sum),
      0
    );

    let browserUsageBytes: number | null = null;
    let browserQuotaBytes: number | null = null;

    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (typeof est.usage === 'number') browserUsageBytes = est.usage;
        if (typeof est.quota === 'number') browserQuotaBytes = est.quota;
      } catch {
        // Ignore StorageManager permission errors cleanly
      }
    }

    return {
      installedPacksBytes,
      browserUsageBytes,
      browserQuotaBytes,
    };
  }

  async deleteRegionalPack(regionCode: ProvinceTerritoryCode): Promise<void> {
    const db = await this.openDatabase();
    if (!db) {
      this.fallbackPacks.delete(regionCode);
      this.fallbackMetadata.set(regionCode, createDefaultRegionMetadata(regionCode));
      return;
    }

    const tx = db.transaction(
      [REGIONAL_DB_STORES.REGIONAL_RECORDS, REGIONAL_DB_STORES.REGION_METADATA],
      'readwrite'
    );
    tx.objectStore(REGIONAL_DB_STORES.REGIONAL_RECORDS).delete(regionCode);
    tx.objectStore(REGIONAL_DB_STORES.REGION_METADATA).put(
      createDefaultRegionMetadata(regionCode)
    );
    await idbTransactionComplete(tx);
  }

  async clearAll(): Promise<void> {
    this.fallbackMetadata.clear();
    this.fallbackManifest.clear();
    this.fallbackPacks.clear();

    const db = await this.openDatabase();
    if (!db) return;

    const tx = db.transaction(
      [
        REGIONAL_DB_STORES.REGION_METADATA,
        REGIONAL_DB_STORES.DATASET_MANIFEST,
        REGIONAL_DB_STORES.REGIONAL_RECORDS,
      ],
      'readwrite'
    );
    tx.objectStore(REGIONAL_DB_STORES.REGION_METADATA).clear();
    tx.objectStore(REGIONAL_DB_STORES.DATASET_MANIFEST).clear();
    tx.objectStore(REGIONAL_DB_STORES.REGIONAL_RECORDS).clear();
    await idbTransactionComplete(tx);
  }
}

export const regionalDatasetDb = new RegionalDatasetDatabase();
