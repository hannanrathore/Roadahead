import { Bookmark, MapPin, Navigation } from 'lucide-react';
import { useState } from 'react';
import { REGION_BY_CODE } from '../../data/canadianRegions';
import {
  getLocationDescription,
  getLocationFacilitySummary,
  getLocationPhotoUrl,
  getLocationProvenance,
  getSubcategoryLabel,
} from '../../services/exploreHelpers';
import { formatDistance } from '../../services/geoUtils';
import type { DistanceUnit, HighwayServiceLocation } from '../../types/roadahead';
import { CATEGORY_META, CategoryIcon } from '../common/CategoryIcon';

interface ExplorePlaceCardProps {
  location: HighwayServiceLocation;
  distanceUnit: DistanceUnit;
  isSaved: boolean;
  isSelected?: boolean;
  showDistance?: boolean;
  onSelect: (location: HighwayServiceLocation) => void;
  onToggleSave: (location: HighwayServiceLocation) => void;
  onRouteHere: (location: HighwayServiceLocation) => void;
}

const PROVENANCE_TONE_CLASS = {
  emerald: 'text-emerald-700 dark:text-emerald-400',
  sky: 'text-sky-700 dark:text-sky-400',
  amber: 'text-amber-700 dark:text-amber-400',
  slate: 'text-slate-500 dark:text-slate-400',
} as const;

export function ExplorePlaceCard({
  location,
  distanceUnit,
  isSaved,
  isSelected = false,
  showDistance = false,
  onSelect,
  onToggleSave,
  onRouteHere,
}: ExplorePlaceCardProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const meta = CATEGORY_META[location.category];
  const provenance = getLocationProvenance(location);
  const description = getLocationDescription(location);
  const photoUrl = getLocationPhotoUrl(location);
  const hasVisiblePhoto = Boolean(photoUrl && !imageFailed);
  const subcategoryLabel = getSubcategoryLabel(location.subcategory);
  const facilities = getLocationFacilitySummary(location);

  const regionLabel = location.provinceCode
    ? REGION_BY_CODE[location.provinceCode]?.code ?? location.provinceCode
    : null;

  const highwayLabel = location.highwayInfo.highwayRef || location.highwayInfo.highwayName;
  const exitLabel = location.highwayInfo.exitNumber ? `Exit ${location.highwayInfo.exitNumber}` : null;

  const metadataParts = [
    subcategoryLabel ?? meta.label,
    location.municipality || regionLabel,
    highwayLabel,
    exitLabel,
  ].filter((part): part is string => Boolean(part));

  const statusParts: string[] = [];
  if (location.accessType === 'public') statusParts.push('Public');
  else if (location.accessType === 'customers') statusParts.push('Customers only');
  else if (location.accessType === 'private') statusParts.push('Private');
  else if (location.accessType === 'restricted') statusParts.push('Restricted');

  if (location.feeStatus === 'free') statusParts.push('Free');
  else if (location.feeStatus === 'paid') statusParts.push('Paid');

  if (location.seasonalStatus === 'seasonal') statusParts.push('Seasonal');
  else if (location.seasonalStatus === 'year_round') statusParts.push('Year-round');

  const distanceText =
    showDistance && location.distanceFromReferenceKm !== undefined
      ? formatDistance(location.distanceFromReferenceKm, distanceUnit)
      : null;

  return (
    <article
      className={`group flex flex-col rounded-2xl border overflow-hidden transition-colors bg-white dark:bg-slate-900 ${
        isSelected
          ? 'border-emerald-600 dark:border-emerald-500 ring-1 ring-emerald-600/30'
          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect(location)}
        className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600"
      >
        <div
          className={`relative h-28 w-full overflow-hidden flex items-center justify-center ${
            hasVisiblePhoto ? 'bg-slate-100 dark:bg-slate-800' : meta.bgClass
          }`}
        >
          {hasVisiblePhoto && photoUrl ? (
            <img
              src={photoUrl}
              alt={location.name}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className={`flex flex-col items-center justify-center gap-1.5 px-4 text-center ${meta.textClass}`}>
              <CategoryIcon category={location.category} className="w-7 h-7" />
              <span className="text-[11px] font-medium opacity-80">
                {meta.label}
              </span>
            </div>
          )}
        </div>

        <div className="p-4 pb-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100 leading-snug line-clamp-2 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
              {location.name}
            </h3>
            {distanceText && (
              <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0 pt-0.5">
                {distanceText}
              </span>
            )}
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1 min-w-0">
            <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="truncate">{metadataParts.join(' · ')}</span>
          </p>

          {description && (
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
              {description}
            </p>
          )}

          {(facilities.length > 0 || statusParts.length > 0) && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
              {[...statusParts, ...facilities.slice(0, 4)].join(' · ')}
              {facilities.length > 4 ? ` · +${facilities.length - 4} more` : ''}
            </p>
          )}
        </div>
      </button>

      <div className="mt-auto px-4 pb-3.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
        <span className={`text-[11px] font-medium truncate ${PROVENANCE_TONE_CLASS[provenance.tone]}`}>
          {provenance.shortLabel}
        </span>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onToggleSave(location)}
            aria-label={isSaved ? `Remove ${location.name} from saved` : `Save ${location.name}`}
            aria-pressed={isSaved}
            className={`min-w-[36px] min-h-[36px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
              isSaved
                ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" fill={isSaved ? 'currentColor' : 'none'} aria-hidden="true" />
            <span className="hidden sm:inline">{isSaved ? 'Saved' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={() => onRouteHere(location)}
            aria-label={`Route to ${location.name}`}
            className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 inline-flex items-center gap-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
          >
            <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Route</span>
          </button>
        </div>
      </div>
    </article>
  );
}
