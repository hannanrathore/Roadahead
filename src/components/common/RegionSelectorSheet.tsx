import { MapPin, X } from 'lucide-react';
import { CANADIAN_REGIONS } from '../../data/canadianRegions';
import type { CanadianRegion, ProvinceTerritoryCode } from '../../types/roadahead';

interface RegionSelectorSheetProps {
  selectedRegion: ProvinceTerritoryCode | null;
  onSelectRegion: (region: CanadianRegion | null) => void;
  onClose: () => void;
}

export function RegionSelectorSheet({
  selectedRegion,
  onSelectRegion,
  onClose,
}: RegionSelectorSheetProps) {
  const provinces = CANADIAN_REGIONS.filter((r) => r.type === 'Province');
  const territories = CANADIAN_REGIONS.filter((r) => r.type === 'Territory');

  const renderGroup = (title: string, items: CanadianRegion[]) => (
    <div>
      <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
        {title}
      </h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {items.map((region) => {
          const isCurrent = region.code === selectedRegion;
          return (
            <button
              key={region.code}
              type="button"
              onClick={() => {
                onSelectRegion(region);
                onClose();
              }}
              className={`p-3 rounded-xl border text-left transition-colors ${
                isCurrent
                  ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {region.name}
                </span>
                <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {region.code}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {region.primaryHighways.slice(0, 2).join(' · ')}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="region-selector-title"
      className="fixed inset-0 z-[700] bg-black/50 backdrop-blur-xs flex items-end lg:items-center justify-center"
      onClick={onClose}
    >
      <div
        className="w-full lg:max-w-2xl max-h-[88dvh] bg-white dark:bg-slate-900 rounded-t-3xl lg:rounded-3xl shadow-2xl border-t lg:border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lg:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <MapPin className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            <div>
              <h2
                id="region-selector-title"
                className="text-base font-bold text-slate-900 dark:text-slate-100"
              >
                Select Province or Territory
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Nationwide highway coverage across all 10 provinces & 3 territories
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close region selector"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <button
            type="button"
            onClick={() => {
              onSelectRegion(null);
              onClose();
            }}
            className={`w-full p-3 rounded-xl border text-left transition-colors flex items-center justify-between ${
              selectedRegion === null
                ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Canada (National Overview)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Reset regional filter and view all of Canada
              </p>
            </div>
            <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400">
              CA
            </span>
          </button>

          {renderGroup('Provinces (10)', provinces)}
          {renderGroup('Territories (3)', territories)}
        </div>
      </div>
    </div>
  );
}
