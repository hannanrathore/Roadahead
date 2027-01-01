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
import type {
  DistanceUnit,
  HighwayServiceLocation,
  ServiceCategory,
} from '../../types/roadahead';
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

const DISCOVERY_CATEGORIES = new Set<ServiceCategory>([
  'viewpoint',
  'beach',
  'park',
  'attraction',
  'picnic_site',
  'campsite',
  'hotel',
  'restaurant',
  'rest_area',
]);

const PROVENANCE_TONE_CLASS = {
  emerald: 'text-[var(--ra-forest-text)]',
  sky: 'text-[var(--ra-forest-text)]',
  amber: 'text-[var(--ra-amber)]',
  slate: 'text-[var(--ra-ink-subtle)]',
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
  const isDiscovery = DISCOVERY_CATEGORIES.has(location.category);
  const subcategoryLabel = getSubcategoryLabel(location.subcategory);
  const facilities = getLocationFacilitySummary(location);

  const regionLabel = location.provinceCode
    ? REGION_BY_CODE[location.provinceCode]?.code ?? location.provinceCode
    : null;

  const highwayLabel = location.highwayInfo.highwayRef || location.highwayInfo.highwayName;
  const exitLabel = location.highwayInfo.exitNumber
    ? `Exit ${location.highwayInfo.exitNumber}`
    : null;

  const locationParts = [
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

  const secondaryDetails = [...statusParts, ...facilities.slice(0, 4)];

  const cardShellClass = `group flex flex-col rounded-xl overflow-hidden transition-all bg-[var(--ra-surface)] border ${
    isSelected
      ? 'border-[var(--ra-forest)] ring-1 ring-[var(--ra-forest)]/25'
      : 'border-[var(--ra-border)] hover:border-[var(--ra-ink-subtle)]/50 hover:shadow-[0_10px_28px_-16px_rgba(11,18,36,0.18)]'
  }`;

  const actionFooter = (
    <div className="mt-auto px-4 py-2.5 border-t border-[var(--ra-border-soft)] flex items-center justify-between gap-2">
      <span
        className={`text-[11px] font-medium truncate ${PROVENANCE_TONE_CLASS[provenance.tone]}`}
      >
        {provenance.shortLabel}
      </span>

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={() => onToggleSave(location)}
          aria-label={isSaved ? `Remove ${location.name} from saved` : `Save ${location.name}`}
          aria-pressed={isSaved}
          className={`min-w-[38px] min-h-[38px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] ${
            isSaved
              ? 'text-[var(--ra-forest-text)] bg-[var(--ra-forest-soft)]'
              : 'text-[var(--ra-ink-muted)] hover:bg-[var(--ra-sage)] hover:text-[var(--ra-ink)]'
          }`}
        >
          <Bookmark
            className="w-3.5 h-3.5"
            fill={isSaved ? 'currentColor' : 'none'}
            aria-hidden="true"
          />
          <span className="hidden sm:inline">{isSaved ? 'Saved' : 'Save'}</span>
        </button>

        <button
          type="button"
          onClick={() => onRouteHere(location)}
          aria-label={`Route to ${location.name}`}
          className="min-h-[38px] px-2.5 rounded-lg text-xs font-semibold text-[var(--ra-forest-text)] hover:bg-[var(--ra-forest-soft)] inline-flex items-center gap-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)]"
        >
          <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Route</span>
        </button>
      </div>
    </div>
  );

  // Mode 1: Photographic Discovery Card (only when a genuine image exists)
  if (hasVisiblePhoto && photoUrl) {
    return (
      <article className={cardShellClass}>
        <button
          type="button"
          onClick={() => onSelect(location)}
          className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ra-forest)]"
        >
          <div className="relative aspect-[16/10] w-full overflow-hidden bg-[var(--ra-sage)]">
            <img
              src={photoUrl}
              alt={location.name}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(true)}
              className="w-full h-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
            />
          </div>

          <div className="p-4 pb-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className={`font-medium truncate ${meta.textClass}`}>
                {subcategoryLabel ?? meta.label}
              </span>
              {distanceText && (
                <span className="font-mono tabular-nums font-semibold text-[var(--ra-ink-muted)] whitespace-nowrap shrink-0">
                  {distanceText}
                </span>
              )}
            </div>

            <h3 className="font-display text-[17px] font-medium text-[var(--ra-ink)] leading-snug line-clamp-2 group-hover:text-[var(--ra-forest-text)] transition-colors">
              {location.name}
            </h3>

            {locationParts.length > 0 && (
              <p className="text-xs text-[var(--ra-ink-muted)] flex items-center gap-1.5 min-w-0">
                <MapPin className="w-3.5 h-3.5 shrink-0 text-[var(--ra-ink-subtle)]" aria-hidden="true" />
                <span className="truncate">{locationParts.join(' · ')}</span>
              </p>
            )}

            {description && (
              <p className="text-xs text-[var(--ra-ink-muted)] leading-relaxed line-clamp-2">
                {description}
              </p>
            )}

            {secondaryDetails.length > 0 && (
              <p className="text-[11px] text-[var(--ra-ink-subtle)] line-clamp-1 pt-0.5">
                {secondaryDetails.join(' · ')}
                {facilities.length > 4 ? ` · +${facilities.length - 4}` : ''}
              </p>
            )}
          </div>
        </button>

        {actionFooter}
      </article>
    );
  }

  // Mode 2: Editorial Discovery Card (no photo available — clean architectural plate, no fake empty image box)
  if (isDiscovery) {
    return (
      <article className={cardShellClass}>
        <button
          type="button"
          onClick={() => onSelect(location)}
          className="text-left flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ra-forest)]"
        >
          <div className="p-4 pb-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-7 h-7 rounded-lg shrink-0 inline-flex items-center justify-center ${meta.bgClass} ${meta.textClass}`}
                >
                  <CategoryIcon category={location.category} className="w-3.5 h-3.5" />
                </span>
                <span className={`text-xs font-medium truncate ${meta.textClass}`}>
                  {subcategoryLabel ?? meta.label}
                </span>
              </div>
              {distanceText && (
                <span className="text-xs font-mono tabular-nums font-semibold text-[var(--ra-ink)] whitespace-nowrap shrink-0">
                  {distanceText}
                </span>
              )}
            </div>

            <h3 className="font-display text-[17px] font-medium text-[var(--ra-ink)] leading-snug line-clamp-2 group-hover:text-[var(--ra-forest-text)] transition-colors">
              {location.name}
            </h3>

            {locationParts.length > 0 && (
              <p className="text-xs text-[var(--ra-ink-muted)] truncate">
                {locationParts.join(' · ')}
              </p>
            )}

            {description && (
              <p className="text-xs text-[var(--ra-ink-muted)] leading-relaxed line-clamp-2">
                {description}
              </p>
            )}

            {secondaryDetails.length > 0 && (
              <p className="text-[11px] text-[var(--ra-ink-subtle)] line-clamp-2 leading-relaxed">
                {secondaryDetails.join(' · ')}
                {facilities.length > 4 ? ` · +${facilities.length - 4}` : ''}
              </p>
            )}
          </div>
        </button>

        {actionFooter}
      </article>
    );
  }

  // Mode 3: Compact Practical Highway Service Card (fuel, EV, washroom, truck stop, water, shower, playground)
  return (
    <article className={cardShellClass}>
      <button
        type="button"
        onClick={() => onSelect(location)}
        className="text-left flex-1 p-4 pb-3 space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ra-forest)]"
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl shrink-0 flex items-center justify-center ${meta.bgClass} ${meta.textClass}`}
          >
            <CategoryIcon category={location.category} className="w-[18px] h-[18px]" />
          </div>

          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-[var(--ra-ink)] leading-snug truncate group-hover:text-[var(--ra-forest-text)] transition-colors">
                {location.name}
              </h3>
              {distanceText && (
                <span className="text-xs font-mono tabular-nums font-semibold text-[var(--ra-forest-text)] whitespace-nowrap shrink-0">
                  {distanceText}
                </span>
              )}
            </div>

            <p className="text-xs text-[var(--ra-ink-muted)] truncate">
              {[subcategoryLabel ?? meta.shortLabel, ...locationParts].join(' · ')}
            </p>
          </div>
        </div>

        {secondaryDetails.length > 0 && (
          <p className="text-[11px] text-[var(--ra-ink-subtle)] line-clamp-2 pl-[52px] leading-relaxed">
            {secondaryDetails.join(' · ')}
            {facilities.length > 4 ? ` · +${facilities.length - 4}` : ''}
          </p>
        )}
      </button>

      {actionFooter}
    </article>
  );
}
