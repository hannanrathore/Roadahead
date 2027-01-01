import { AlertTriangle, CheckCircle2, ChevronRight } from 'lucide-react';
import { formatDistance } from '../../services/geoUtils';
import type { DistanceUnit, HighwayServiceLocation } from '../../types/roadahead';
import { CATEGORY_META, CategoryIcon } from '../common/CategoryIcon';

interface ServiceListItemProps {
  location: HighwayServiceLocation;
  distanceUnit: DistanceUnit;
  isSelected?: boolean;
  onSelect: (location: HighwayServiceLocation) => void;
}

export function ServiceListItem({
  location,
  distanceUnit,
  isSelected = false,
  onSelect,
}: ServiceListItemProps) {
  const meta = CATEGORY_META[location.category];
  const isSample = location.verificationStatus === 'sample_preview';
  const isRegionalSnapshot = location.verificationStatus === 'osm_regional_snapshot';
  const isCached = Boolean(location.isCached);
  const ri = location.routeIntelligence;

  const distanceValue = ri
    ? `${formatDistance(ri.distanceFromOriginKm, distanceUnit)} ahead`
    : location.routeProgressKm !== undefined
    ? `${formatDistance(location.routeProgressKm, distanceUnit)} along route`
    : location.distanceFromReferenceKm !== undefined
    ? `${formatDistance(location.distanceFromReferenceKm, distanceUnit)}`
    : null;

  const exitDisplay = ri
    ? ri.exitAssociation.status === 'explicit_osm' ||
      ri.exitAssociation.status === 'corridor_match'
      ? ri.exitAssociation.exitNumber
        ? `Exit ${ri.exitAssociation.exitNumber}`
        : null
      : ri.exitAssociation.status === 'uncertain'
      ? ri.exitAssociation.exitNumber
        ? `Near Exit ${ri.exitAssociation.exitNumber} (unconfirmed)`
        : 'Near junction (unconfirmed)'
      : null
    : location.highwayInfo.exitNumber
    ? `Exit ${location.highwayInfo.exitNumber}`
    : null;

  const highwayLabel = location.highwayInfo.highwayRef || location.highwayInfo.highwayName;

  const subcategoryLabel =
    location.subcategory === 'caravan_site'
      ? 'RV / Caravan'
      : location.subcategory === 'picnic_table'
      ? 'Picnic Table'
      : location.subcategory === 'picnic_shelter'
      ? 'Picnic Shelter'
      : location.subcategory === 'nature_reserve'
      ? 'Nature Reserve'
      : location.subcategory === 'national_park'
      ? 'National Park'
      : location.subcategory === 'beach_resort'
      ? 'Beach Resort'
      : location.subcategory === 'water_tap'
      ? 'Water Tap'
      : null;

  const secondaryParts = [
    subcategoryLabel ?? meta.shortLabel,
    highwayLabel,
    exitDisplay,
    location.municipality || location.provinceCode,
  ].filter(Boolean);

  const detourToneClass = !ri
    ? ''
    : ri.relevanceTier === 'direct_highway' ||
      ri.accessStatus === 'direct' ||
      ri.relevanceTier === 'exit_associated'
    ? 'text-[var(--ra-forest-text)]'
    : ri.relevanceTier === 'too_far' ||
      ri.relevanceTier === 'unknown_access' ||
      ri.detourCategory === 'significant_detour' ||
      ri.detourCategory === 'unknown_access'
    ? 'text-[var(--ra-amber)]'
    : 'text-[var(--ra-ink-muted)]';

  const detailTokens: string[] = [];
  if (location.accessType === 'private') detailTokens.push('Private');
  else if (location.accessType === 'restricted') detailTokens.push('Restricted');
  else if (location.accessType === 'customers') detailTokens.push('Customers only');
  else if (location.accessType === 'public') detailTokens.push('Public');

  if (location.feeStatus === 'free') detailTokens.push('Free');
  else if (location.feeStatus === 'paid') detailTokens.push('Paid');

  if (location.seasonalStatus === 'seasonal') detailTokens.push('Seasonal');
  else if (location.seasonalStatus === 'year_round') detailTokens.push('Year-round');

  if (location.amenities.washrooms === 'available' && location.category !== 'washroom') {
    detailTokens.push('Washrooms');
  }
  if (location.amenities.drinkingWater === 'available' && location.category !== 'drinking_water') {
    detailTokens.push('Water');
  }
  if (location.amenities.showers === 'available' && location.category !== 'shower') {
    detailTokens.push('Showers');
  }
  if (location.amenities.diesel === 'available') {
    detailTokens.push('Diesel');
  }
  if (location.amenities.evCharging === 'available' && location.category !== 'ev_charging') {
    detailTokens.push('EV');
  }
  if (location.amenities.open24Hours === 'available') {
    detailTokens.push('24/7');
  }

  return (
    <button
      type="button"
      onClick={() => onSelect(location)}
      className={`w-full text-left px-4 py-4 flex items-center gap-3.5 transition-colors border-b border-[var(--ra-border-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ra-forest)] ${
        isSelected
          ? 'bg-[var(--ra-forest-soft)]'
          : 'hover:bg-[var(--ra-sage)]/65 active:bg-[var(--ra-sage)]'
      }`}
    >
      <div
        className={`w-10 h-10 rounded-xl shrink-0 flex items-center justify-center ${meta.bgClass} ${meta.textClass}`}
      >
        <CategoryIcon category={location.category} className="w-[18px] h-[18px]" />
      </div>

      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-baseline justify-between gap-2.5">
          <h3 className="text-[14px] sm:text-[15px] font-semibold text-[var(--ra-ink)] truncate">
            {location.name}
          </h3>
          {distanceValue && (
            <span className="text-xs font-mono tabular-nums font-semibold text-[var(--ra-forest-text)] whitespace-nowrap shrink-0">
              {distanceValue}
            </span>
          )}
        </div>

        <p className="text-xs text-[var(--ra-ink-muted)] truncate">
          {secondaryParts.join(' · ')}
        </p>

        {ri && (
          <p className="text-[11px] flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-0.5">
            <span className={`font-semibold ${detourToneClass}`}>
              {ri.detourLabel}
            </span>
            <span aria-hidden="true" className="text-[var(--ra-ink-subtle)]">·</span>
            <span className="font-mono tabular-nums text-[var(--ra-ink-subtle)]">
              {Math.round(ri.routeProgressPercent)}% ·{' '}
              {formatDistance(ri.distanceRemainingKm, distanceUnit)} left
            </span>
          </p>
        )}

        <div className="flex items-center gap-x-2 gap-y-0.5 pt-0.5 text-[11px] flex-wrap">
          {isSample ? (
            <span className="inline-flex items-center gap-1 font-medium text-[var(--ra-amber)]">
              <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
              Unverified (Sample preview)
            </span>
          ) : isRegionalSnapshot ? (
            <span className="inline-flex items-center gap-1 font-medium text-[var(--ra-forest-text)]">
              <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
              OSM{location.snapshotDate ? ` · ${location.snapshotDate}` : ''}
            </span>
          ) : isCached ? (
            <span className="inline-flex items-center gap-1 text-[var(--ra-ink-subtle)]">
              Cached · OSM
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[var(--ra-ink-subtle)]">
              OSM (Live)
            </span>
          )}

          {detailTokens.length > 0 && (
            <span className="text-[var(--ra-ink-subtle)] truncate">
              · {detailTokens.join(' · ')}
            </span>
          )}
        </div>
      </div>

      <ChevronRight className="w-4 h-4 text-[var(--ra-ink-subtle)] shrink-0" aria-hidden="true" />
    </button>
  );
}
