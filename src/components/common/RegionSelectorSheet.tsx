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
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ra-ink-subtle)] mb-2.5">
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
              className={`min-h-[56px] p-3 rounded-xl border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] ${
                isCurrent
                  ? 'border-[var(--ra-forest)] bg-[var(--ra-forest-soft)]'
                  : 'border-[var(--ra-border)] bg-[var(--ra-surface-soft)] hover:bg-[var(--ra-sage)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[var(--ra-ink)]">
                  {region.name}
                </span>
                <span className="text-xs font-mono font-semibold text-[var(--ra-forest-text)]">
                  {region.code}
                </span>
              </div>
              <p className="text-[11px] text-[var(--ra-ink-muted)] mt-0.5 truncate">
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
        className="w-full lg:max-w-2xl max-h-[88dvh] bg-[var(--ra-surface)] rounded-t-3xl lg:rounded-2xl shadow-2xl border-t lg:border border-[var(--ra-border)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lg:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-[var(--ra-border)]" />
        </div>

        <div className="px-5 py-3.5 border-b border-[var(--ra-border-soft)] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[var(--ra-forest-soft)] text-[var(--ra-forest-text)] flex items-center justify-center shrink-0">
              <MapPin className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="region-selector-title"
                className="font-display text-lg font-medium text-[var(--ra-ink)] leading-tight"
              >
                Select Province or Territory
              </h2>
              <p className="text-xs text-[var(--ra-ink-muted)]">
                Coverage across all 10 provinces &amp; 3 territories
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close region selector"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--ra-ink-subtle)] hover:bg-[var(--ra-sage)] transition-colors"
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
            className={`w-full p-3.5 rounded-xl border text-left transition-colors flex items-center justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] ${
              selectedRegion === null
                ? 'border-[var(--ra-forest)] bg-[var(--ra-forest-soft)]'
                : 'border-[var(--ra-border)] bg-[var(--ra-surface-soft)] hover:bg-[var(--ra-sage)]'
            }`}
          >
            <div>
              <p className="text-sm font-semibold text-[var(--ra-ink)]">
                Canada (National Overview)
              </p>
              <p className="text-[11px] text-[var(--ra-ink-muted)] mt-0.5">
                Reset regional filter and view all of Canada
              </p>
            </div>
            <span className="text-xs font-mono font-semibold text-[var(--ra-forest-text)]">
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
