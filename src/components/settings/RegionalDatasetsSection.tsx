import {
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  Info,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  regionalDatasetManager,
  type InstallProgressInfo,
  type ManagedRegionState,
  type StorageSummary,
} from '../../services/datasets/regionalDatasetManager';
import type { ProvinceTerritoryCode } from '../../types/roadahead';

interface RegionalDatasetsSectionProps {
  onDatasetChanged?: (
    regionCode: ProvinceTerritoryCode,
    action: 'installed' | 'deleted'
  ) => void;
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString([], {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function RegionalDatasetsSection({ onDatasetChanged }: RegionalDatasetsSectionProps) {
  const [regions, setRegions] = useState<ManagedRegionState[]>([]);
  const [storage, setStorage] = useState<StorageSummary>({
    installedPacksBytes: 0,
    browserUsageBytes: null,
    browserQuotaBytes: null,
    installedCount: 0,
  });
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [isLoadingState, setIsLoadingState] = useState<boolean>(true);
  const [isRefreshingManifest, setIsRefreshingManifest] = useState<boolean>(false);
  const [activeProgressByRegion, setActiveProgressByRegion] = useState<
    Partial<Record<ProvinceTerritoryCode, InstallProgressInfo>>
  >({});
  const [actionErrors, setActionErrors] = useState<
    Partial<Record<ProvinceTerritoryCode, string>>
  >({});
  const [confirmDeleteRegion, setConfirmDeleteRegion] =
    useState<ProvinceTerritoryCode | null>(null);

  const loadState = useCallback(async (refreshRemoteManifest = false) => {
    if (refreshRemoteManifest) {
      setIsRefreshingManifest(true);
    }
    try {
      const snapshot = await regionalDatasetManager.getManagedRegionsState({
        refreshRemoteManifest,
      });
      setRegions(snapshot.regions);
      setStorage(snapshot.storage);
      setManifestError(snapshot.manifestError);
    } finally {
      setIsLoadingState(false);
      setIsRefreshingManifest(false);
    }
  }, []);

  useEffect(() => {
    void loadState(true);
  }, [loadState]);

  const handleInstallOrUpdate = async (regionCode: ProvinceTerritoryCode) => {
    setConfirmDeleteRegion(null);
    setActionErrors((prev) => {
      const next = { ...prev };
      delete next[regionCode];
      return next;
    });

    try {
      await regionalDatasetManager.installRegion(regionCode, {
        onProgress: (info) => {
          setActiveProgressByRegion((prev) => ({
            ...prev,
            [regionCode]: info,
          }));
        },
      });
      await loadState(false);
      onDatasetChanged?.(regionCode, 'installed');
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Download cancelled.'
          : err instanceof Error
          ? err.message
          : 'Unable to install regional dataset.';
      setActionErrors((prev) => ({
        ...prev,
        [regionCode]: msg,
      }));
      await loadState(false);
    } finally {
      setActiveProgressByRegion((prev) => {
        const next = { ...prev };
        delete next[regionCode];
        return next;
      });
    }
  };

  const handleCancelDownload = (regionCode: ProvinceTerritoryCode) => {
    regionalDatasetManager.cancelInstall(regionCode);
  };

  const handleConfirmDelete = async (regionCode: ProvinceTerritoryCode) => {
    setConfirmDeleteRegion(null);
    setActionErrors((prev) => {
      const next = { ...prev };
      delete next[regionCode];
      return next;
    });
    try {
      await regionalDatasetManager.deleteRegion(regionCode);
      await loadState(false);
      onDatasetChanged?.(regionCode, 'deleted');
    } catch (err) {
      setActionErrors((prev) => ({
        ...prev,
        [regionCode]: err instanceof Error ? err.message : 'Unable to delete dataset.',
      }));
    }
  };

  return (
    <section
      aria-labelledby="regional-datasets-heading"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
    >
      {/* Header */}
      <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2
              id="regional-datasets-heading"
              className="text-sm font-bold text-slate-900 dark:text-slate-100"
            >
              Regional Datasets (Offline OpenStreetMap)
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl">
            Download verified OpenStreetMap snapshots by province or territory for offline highway
            discovery. Regional snapshots are periodic exports and may not contain the latest
            roadside changes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadState(true)}
          disabled={isRefreshingManifest}
          className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 shrink-0 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingManifest ? 'animate-spin' : ''}`} />
          <span>Check Updates</span>
        </button>
      </div>

      {/* Overall storage summary */}
      <div className="px-4 py-3 bg-slate-50/70 dark:bg-slate-800/40 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
          <HardDrive className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
          <span>
            Installed: <strong className="font-semibold">{storage.installedCount} / 13</strong>{' '}
            regions ({formatBytes(storage.installedPacksBytes)})
          </span>
        </div>

        <div className="text-slate-500 dark:text-slate-400">
          {storage.browserUsageBytes !== null && storage.browserQuotaBytes !== null
            ? `Browser storage: ${formatBytes(storage.browserUsageBytes)} of ${formatBytes(
                storage.browserQuotaBytes
              )}`
            : 'Stored locally in browser IndexedDB'}
        </div>
      </div>

      {/* Manifest / repository notice */}
      {manifestError && (
        <div className="mx-4 mt-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Dataset repository unreachable</p>
            <p className="mt-0.5">
              {manifestError} Installed datasets remain available offline.
            </p>
          </div>
        </div>
      )}

      {/* Region list (all 13 provinces and territories) */}
      {isLoadingState ? (
        <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading Canadian regional dataset status...</span>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {regions.map((row) => {
            const progress = activeProgressByRegion[row.regionCode] ?? row.activeProgress;
            const isDownloading = Boolean(progress && progress.stage !== 'completed');
            const isInstalled = row.installed.installStatus === 'installed';
            const errorMsg = actionErrors[row.regionCode] ?? row.lastError;
            const displaySize = isInstalled
              ? row.installed.byteSize
              : row.remoteEntry?.byteSize ?? null;
            const displayVersion =
              row.remoteEntry?.datasetVersion ?? row.installed.datasetVersion ?? null;
            const displaySnapshot =
              row.remoteEntry?.snapshotDate ?? row.installed.snapshotDate ?? null;

            return (
              <div
                key={row.regionCode}
                data-region-row={row.regionCode}
                className="p-4 space-y-2.5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {/* Left: Region info & badges */}
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-mono font-bold text-slate-800 dark:text-slate-200">
                        {row.regionCode}
                      </span>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {row.regionName}
                      </span>

                      {isInstalled ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Installed</span>
                        </span>
                      ) : isDownloading ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-[11px] font-semibold">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>Installing</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[11px] font-medium">
                          Not installed
                        </span>
                      )}

                      {row.hasUpdate && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold">
                          Update available
                        </span>
                      )}
                    </div>

                    {/* Metadata line */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        Availability:{' '}
                        <strong className="font-medium text-slate-700 dark:text-slate-300">
                          {row.availableForDownload ? 'Available' : 'Not published yet'}
                        </strong>
                      </span>
                      <span>
                        Size:{' '}
                        <strong className="font-medium text-slate-700 dark:text-slate-300">
                          {formatBytes(displaySize)}
                        </strong>
                      </span>
                      <span>
                        Version:{' '}
                        <strong className="font-mono font-medium text-slate-700 dark:text-slate-300">
                          {displayVersion || '—'}
                        </strong>
                      </span>
                      <span>
                        Snapshot:{' '}
                        <strong className="font-medium text-slate-700 dark:text-slate-300">
                          {displaySnapshot || '—'}
                        </strong>
                      </span>
                    </div>

                    {isInstalled && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          Records:{' '}
                          <strong className="font-medium text-slate-700 dark:text-slate-300">
                            {row.installed.recordCount} stops, {row.installed.exitCount} exits
                          </strong>
                        </span>
                        <span>
                          Installed size:{' '}
                          <strong className="font-medium text-slate-700 dark:text-slate-300">
                            {formatBytes(row.installed.byteSize)}
                          </strong>
                        </span>
                        <span>
                          Last updated:{' '}
                          <strong className="font-medium text-slate-700 dark:text-slate-300">
                            {formatDateTime(row.installed.updatedAt || row.installed.installedAt)}
                          </strong>
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Right: Action controls */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isDownloading ? (
                      <button
                        type="button"
                        onClick={() => handleCancelDownload(row.regionCode)}
                        className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    ) : isInstalled ? (
                      <>
                        {row.hasUpdate && row.availableForDownload && (
                          <button
                            type="button"
                            onClick={() => void handleInstallOrUpdate(row.regionCode)}
                            className="min-h-[38px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Update</span>
                          </button>
                        )}
                        {confirmDeleteRegion === row.regionCode ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleConfirmDelete(row.regionCode)}
                              className="min-h-[38px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRegion(null)}
                              className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRegion(row.regionCode)}
                            aria-label={`Delete ${row.regionName} dataset`}
                            className="min-h-[38px] px-3 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-semibold flex items-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </>
                    ) : row.availableForDownload ? (
                      <button
                        type="button"
                        onClick={() => void handleInstallOrUpdate(row.regionCode)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    ) : (
                      <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                        Live Overpass only
                      </span>
                    )}
                  </div>
                </div>

                {/* Progress bar */}
                {progress && progress.stage !== 'completed' && (
                  <div className="p-2.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-sky-900 dark:text-sky-200">
                      <span>{progress.message}</span>
                      {progress.percent !== null && (
                        <span className="font-mono font-semibold">{progress.percent}%</span>
                      )}
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-sky-200/70 dark:bg-sky-900 overflow-hidden">
                      <div
                        className="h-full bg-sky-600 dark:bg-sky-400 transition-all duration-150"
                        style={{
                          width: `${
                            progress.percent !== null ? Math.max(5, progress.percent) : 35
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Clear error message */}
                {errorMsg && (
                  <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 flex items-start gap-2 text-xs text-rose-800 dark:text-rose-300">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
