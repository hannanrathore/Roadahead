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
    ? `${formatDistance(location.distanceFromReferenceKm, distanceUnit)} away`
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
    location.provinceCode,
  ].filter(Boolean);

  const detourToneClass = !ri
    ? ''
    : ri.relevanceTier === 'direct_highway' || ri.accessStatus === 'direct'
    ? 'text-emerald-700 dark:text-emerald-400'
    : ri.relevanceTier === 'exit_associated'
    ? 'text-sky-700 dark:text-sky-400'
    : ri.relevanceTier === 'too_far' ||
      ri.relevanceTier === 'unknown_access' ||
      ri.detourCategory === 'significant_detour' ||
      ri.detourCategory === 'unknown_access'
    ? 'text-amber-700 dark:text-amber-400'
    : 'text-slate-600 dark:text-slate-300';

  const accessText =
    location.accessType === 'private'
      ? 'Private'
      : location.accessType === 'restricted'
      ? 'Restricted'
      : location.accessType === 'customers'
      ? 'Customers only'
      : location.accessType === 'public'
      ? 'Public'
      : null;

  const feeText =
    location.feeStatus === 'free' ? 'Free' : location.feeStatus === 'paid' ? 'Paid' : null;

  const seasonalText =
    location.seasonalStatus === 'seasonal'
      ? 'Seasonal'
      : location.seasonalStatus === 'year_round'
      ? 'Year-round'
      : null;

  return (
    <button
      type="button"
      onClick={() => onSelect(location)}
      className={`w-full text-left px-4 py-3.5 flex items-center gap-3.5 transition-colors border-b border-slate-100 dark:border-slate-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600 ${
        isSelected
          ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 active:bg-slate-100 dark:active:bg-slate-800'
      }`}
    >
      <div
        className={`w-10 h-10 rounded-full shrink-0 flex items-center justify-center ${meta.bgClass} ${meta.textClass}`}
      >
        <CategoryIcon category={location.category} className="w-5 h-5" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {location.name}
          </h3>
          {distanceValue && (
            <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
              {distanceValue}
            </span>
          )}
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
          {secondaryParts.join(' · ')}
        </p>

        {ri && (
          <p className="text-[11px] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className={`font-semibold ${detourToneClass}`}>
              {ri.detourLabel}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-mono text-slate-500 dark:text-slate-400">
              {Math.round(ri.routeProgressPercent)}% ·{' '}
              {formatDistance(ri.distanceRemainingKm, distanceUnit)} left
            </span>
          </p>
        )}

        <div className="flex items-center gap-1.5 mt-1 text-[11px] flex-wrap">
          {isSample ? (
            <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
              <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
              Unverified (Sample preview)
            </span>
          ) : isRegionalSnapshot ? (
            <span className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400">
              <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
              OpenStreetMap
              {location.snapshotDate ? ` · ${location.snapshotDate}` : ''}
            </span>
          ) : isCached ? (
            <span className="inline-flex items-center gap-1 font-medium text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="w-3 h-3 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              Cached · OpenStreetMap
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-medium text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              OpenStreetMap (Live)
            </span>
          )}
          {accessText && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span
                className={
                  location.accessType === 'private' || location.accessType === 'restricted'
                    ? 'font-semibold text-amber-700 dark:text-amber-400'
                    : location.accessType === 'customers'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }
              >
                {accessText}
              </span>
            </>
          )}
          {feeText && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-600 dark:text-slate-300">{feeText}</span>
            </>
          )}
          {seasonalText && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-500 dark:text-slate-400">{seasonalText}</span>
            </>
          )}
          {location.amenities.washrooms === 'available' && location.category !== 'washroom' && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-500 dark:text-slate-400">Washrooms</span>
            </>
          )}
          {location.amenities.drinkingWater === 'available' && location.category !== 'drinking_water' && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-500 dark:text-slate-400">Water</span>
            </>
          )}
          {location.amenities.showers === 'available' && location.category !== 'shower' && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-500 dark:text-slate-400">Showers</span>
            </>
          )}
          {location.amenities.diesel === 'available' && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-500 dark:text-slate-400">Diesel</span>
            </>
          )}
          {location.amenities.evCharging === 'available' && location.category !== 'ev_charging' && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-500 dark:text-slate-400">EV</span>
            </>
          )}
          {location.amenities.open24Hours === 'available' && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-500 dark:text-slate-400">24/7</span>
            </>
          )}
        </div>
      </div>

      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
    </button>
  );
}
