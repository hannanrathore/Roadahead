import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  ExternalLink,
  ImageOff,
  Navigation,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { REGION_BY_CODE } from '../../data/canadianRegions';
import {
  getLocationDescription,
  getLocationPhone,
  getLocationPhotoUrl,
  getLocationProvenance,
  getSafeWebsiteUrl,
} from '../../services/exploreHelpers';
import { formatDistance } from '../../services/geoUtils';
import type {
  AmenityAvailability,
  DistanceUnit,
  HighwayServiceLocation,
} from '../../types/roadahead';
import { CATEGORY_META, CategoryIcon } from '../common/CategoryIcon';

interface LocationDetailSheetProps {
  location: HighwayServiceLocation;
  distanceUnit: DistanceUnit;
  isSaved: boolean;
  onClose: () => void;
  onToggleSave: (location: HighwayServiceLocation) => void;
  onRouteHere: (location: HighwayServiceLocation) => void;
}

function renderAvailabilityText(status: AmenityAvailability): {
  text: string;
  className: string;
} {
  switch (status) {
    case 'available':
      return {
        text: 'Available',
        className: 'text-emerald-700 dark:text-emerald-400 font-semibold',
      };
    case 'not_available':
      return {
        text: 'No',
        className: 'text-slate-600 dark:text-slate-400 font-medium',
      };
    case 'unavailable':
      return {
        text: 'Unavailable',
        className: 'text-slate-400 dark:text-slate-500',
      };
  }
}

export function LocationDetailSheet({
  location,
  distanceUnit,
  isSaved,
  onClose,
  onToggleSave,
  onRouteHere,
}: LocationDetailSheetProps) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const meta = CATEGORY_META[location.category];
  const provenance = getLocationProvenance(location);
  const description = getLocationDescription(location);
  const photoUrl = getLocationPhotoUrl(location);
  const websiteUrl = getSafeWebsiteUrl(location);
  const phoneNumber = getLocationPhone(location);
  const hasVisiblePhoto = Boolean(photoUrl && !photoFailed);
  const regionName = location.provinceCode
    ? REGION_BY_CODE[location.provinceCode]?.name ?? location.provinceCode
    : 'Unavailable';

  useEffect(() => {
    setPhotoFailed(false);
  }, [location.id, photoUrl]);

  const confirmedSet = new Set(location.confirmedAttributes ?? []);
  const inferredSet = new Set(location.inferredAttributes ?? []);

  const amenityRows: Array<{ key: string; label: string; value: AmenityAvailability }> = [
    { key: 'washrooms', label: 'Washrooms', value: location.amenities.washrooms },
    { key: 'drinkingWater', label: 'Drinking Water', value: location.amenities.drinkingWater ?? 'unavailable' },
    { key: 'showers', label: 'Public Showers', value: location.amenities.showers ?? 'unavailable' },
    { key: 'picnicTables', label: 'Picnic Tables', value: location.amenities.picnicTables ?? 'unavailable' },
    { key: 'changingTable', label: 'Baby Changing Table', value: location.amenities.changingTable ?? 'unavailable' },
    { key: 'parking', label: 'Parking', value: location.amenities.parking ?? 'unavailable' },
    { key: 'fuel', label: 'Fuel', value: location.amenities.fuel },
    { key: 'diesel', label: 'Diesel', value: location.amenities.diesel },
    { key: 'evCharging', label: 'EV Charging', value: location.amenities.evCharging },
    { key: 'truckParking', label: 'Truck Parking', value: location.amenities.truckParking },
    { key: 'food', label: 'Food / Dining', value: location.amenities.food },
    { key: 'lodging', label: 'Lodging', value: location.amenities.lodging },
    { key: 'open24Hours', label: 'Open 24/7', value: location.amenities.open24Hours },
    { key: 'wheelchairAccessible', label: 'Wheelchair Access', value: location.amenities.wheelchairAccessible },
    { key: 'wifi', label: 'Wi-Fi', value: location.amenities.wifi },
  ];

  const accessSummary =
    location.accessType === 'public'
      ? `Public${location.accessRaw ? ` (${location.accessRaw})` : ''}`
      : location.accessType === 'customers'
      ? 'Customers only'
      : location.accessType === 'private'
      ? `Private${location.accessRaw ? ` (${location.accessRaw})` : ''}`
      : location.accessType === 'restricted'
      ? `Restricted${location.accessRaw ? ` (${location.accessRaw})` : ''}`
      : 'Unavailable';

  const feeSummary =
    location.feeStatus === 'free'
      ? 'Free'
      : location.feeStatus === 'paid'
      ? `Paid${location.feeRaw ? ` (${location.feeRaw})` : ''}`
      : 'Unavailable';

  const seasonalSummary =
    location.seasonalStatus === 'seasonal'
      ? `Seasonal${location.seasonalRaw ? ` (${location.seasonalRaw})` : ''}`
      : location.seasonalStatus === 'year_round'
      ? 'Year-round'
      : 'Unavailable';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="location-detail-title"
      className="fixed inset-0 z-[700] flex items-end lg:items-center justify-center bg-black/50 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full lg:max-w-lg max-h-[88dvh] bg-white dark:bg-slate-900 rounded-t-3xl lg:rounded-3xl shadow-2xl border-t lg:border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="lg:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="px-5 pt-3 pb-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center ${meta.bgClass} ${meta.textClass}`}
            >
              <CategoryIcon category={location.category} className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {meta.label}
                {location.subcategory && location.subcategory !== location.category
                  ? ` · ${location.subcategory.replace(/_/g, ' ')}`
                  : ''}
                {location.brand ? ` · ${location.brand}` : ''}
              </p>
              <h2
                id="location-detail-title"
                className="text-lg font-bold text-slate-900 dark:text-slate-100 leading-snug break-words"
              >
                {location.name}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                {location.municipality || 'Locality unavailable'} · {regionName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close location details"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable details */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Photo (only real HTTPS URLs from source tags — never invented) */}
          {hasVisiblePhoto && photoUrl ? (
            <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800">
              <img
                src={photoUrl}
                alt={location.name}
                referrerPolicy="no-referrer"
                onError={() => setPhotoFailed(true)}
                className="w-full h-48 object-cover"
              />
              <p className="px-3 py-1.5 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
                Source image from OpenStreetMap tag
              </p>
            </div>
          ) : (
            <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <ImageOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>No verified photograph available for this place yet.</span>
            </div>
          )}

          {/* Real description (only when present in source tags) */}
          {description && (
            <section aria-label="Description" className="space-y-1">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                About this place
              </h3>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {description}
              </p>
            </section>
          )}

          {/* Provenance & verification notice */}
          <div
            className={`p-3.5 rounded-2xl border ${
              provenance.tone === 'amber'
                ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/70'
                : provenance.tone === 'sky'
                ? 'bg-sky-50/80 dark:bg-sky-950/25 border-sky-200 dark:border-sky-800/70'
                : 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/70'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {provenance.tone === 'amber' ? (
                <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    provenance.tone === 'sky'
                      ? 'text-sky-700 dark:text-sky-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                />
              )}
              <div className="text-xs leading-relaxed">
                <p
                  className={`font-semibold ${
                    provenance.tone === 'amber'
                      ? 'text-amber-900 dark:text-amber-200'
                      : provenance.tone === 'sky'
                      ? 'text-sky-900 dark:text-sky-200'
                      : 'text-emerald-900 dark:text-emerald-200'
                  }`}
                >
                  {provenance.label}
                  {location.datasetVersion ? ` · v${location.datasetVersion}` : ''}
                </p>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                  {provenance.detail}
                </p>
                {location.osmElementUrl && (
                  <a
                    href={location.osmElementUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 mt-1.5 font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    Inspect OpenStreetMap record
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {location.mergedRecords && location.mergedRecords.length > 1 && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Consolidated from {location.mergedRecords.length} matching OSM elements (
                    {location.mergedRecords
                      .map((r) =>
                        r.osmElementType && r.osmElementId
                          ? `${r.osmElementType}/${r.osmElementId}`
                          : r.id
                      )
                      .join(', ')}
                    ).
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Route Intelligence (when viewing an active route) */}
          {location.routeIntelligence && (
            <section aria-label="Route intelligence summary" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Route Progress & Detour Intelligence
                </h3>
                <span className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  Rank {location.routeIntelligence.rankScore}/100
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800">
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">From Origin</p>
                  <p className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {formatDistance(location.routeIntelligence.distanceFromOriginKm, distanceUnit)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Remaining ({location.routeIntelligence.routeProgressPercent.toFixed(0)}%)
                  </p>
                  <p className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {formatDistance(location.routeIntelligence.distanceRemainingKm, distanceUnit)} left
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Off-Route (Straight-Line)
                  </p>
                  <p className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    ~{formatDistance(location.routeIntelligence.straightLineOffRouteKm, distanceUnit)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Access Classification</p>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-1">
                    {location.routeIntelligence.relevanceTierLabel ??
                      location.routeIntelligence.accessLabel}
                  </p>
                </div>
                <div className="col-span-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/70 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                  <p>{location.routeIntelligence.accessNote}</p>
                  <p>
                    <strong className="text-slate-800 dark:text-slate-200">
                      Exit Association ({location.routeIntelligence.exitAssociation.confidence}):
                    </strong>{' '}
                    {location.routeIntelligence.exitAssociation.label} —{' '}
                    {location.routeIntelligence.exitAssociation.reason}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* Highway & Exit Info */}
          <section aria-label="Highway and exit details">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Highway & Exit Information
            </h3>
            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800">
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Highway</p>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {location.highwayInfo.highwayRef ||
                    location.highwayInfo.highwayName || (
                      <span className="text-slate-400 dark:text-slate-500 font-normal">Unavailable</span>
                    )}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Exit Number</p>
                <p className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {location.routeIntelligence ? (
                    location.routeIntelligence.exitAssociation.status === 'explicit_osm' ||
                    location.routeIntelligence.exitAssociation.status === 'corridor_match' ? (
                      `Exit ${location.routeIntelligence.exitAssociation.exitNumber}`
                    ) : location.routeIntelligence.exitAssociation.status === 'uncertain' ? (
                      <span className="font-sans text-xs text-amber-700 dark:text-amber-400 font-semibold">
                        {location.routeIntelligence.exitAssociation.label}
                      </span>
                    ) : (
                      <span className="font-sans text-slate-400 dark:text-slate-500 font-normal">
                        Unavailable
                      </span>
                    )
                  ) : location.highwayInfo.exitNumber ? (
                    `Exit ${location.highwayInfo.exitNumber}`
                  ) : (
                    <span className="font-sans text-slate-400 dark:text-slate-500 font-normal">
                      Unavailable
                    </span>
                  )}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Distance</p>
                <p className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {location.routeProgressKm !== undefined
                    ? `${formatDistance(location.routeProgressKm, distanceUnit)} on route`
                    : location.distanceFromReferenceKm !== undefined
                    ? formatDistance(location.distanceFromReferenceKm, distanceUnit)
                    : 'Unavailable'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Hours (OSM tag)</p>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-0.5 truncate" title={location.openingHours ?? undefined}>
                  {location.openingHours || (
                    <span className="text-slate-400 dark:text-slate-500 font-normal">Unavailable</span>
                  )}
                </p>
              </div>
            </div>
          </section>

          {/* EV Details if applicable */}
          {location.evDetails && (
            <section aria-label="EV charging specifications">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                EV Charging Specifications
              </h3>
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Connectors</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {location.evDetails.connectorTypes.length > 0
                      ? location.evDetails.connectorTypes.join(', ')
                      : 'Unavailable'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Stalls / Capacity</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">
                    {location.evDetails.capacity || 'Unavailable'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Max Power</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">
                    {location.evDetails.maxOutputKw || 'Unavailable'}
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* Access, Fee & Seasonality */}
          <section aria-label="Access, fee, and seasonal availability">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Access, Fees & Seasonality
            </h3>
            <div className="grid grid-cols-3 gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Access</p>
                <p
                  className={`text-xs font-semibold mt-0.5 break-words ${
                    location.accessType === 'private' || location.accessType === 'restricted'
                      ? 'text-amber-700 dark:text-amber-400'
                      : location.accessType === 'public'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-600 dark:text-slate-400 font-normal'
                  }`}
                >
                  {accessSummary}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Fee</p>
                <p
                  className={`text-xs mt-0.5 break-words ${
                    location.feeStatus === 'free' || location.feeStatus === 'paid'
                      ? 'font-semibold text-slate-900 dark:text-slate-100'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {feeSummary}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Availability</p>
                <p
                  className={`text-xs mt-0.5 break-words ${
                    location.seasonalStatus === 'seasonal'
                      ? 'font-semibold text-amber-700 dark:text-amber-400'
                      : location.seasonalStatus === 'year_round'
                      ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {seasonalSummary}
                </p>
              </div>
            </div>
          </section>

          {/* Amenities Breakdown */}
          <section aria-label="Available amenities">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Amenities & Services
            </h3>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {amenityRows.map((row) => {
                const display = renderAvailabilityText(row.value);
                const provNote =
                  row.value !== 'unavailable' && inferredSet.has(row.key)
                    ? ' (inferred)'
                    : row.value !== 'unavailable' && confirmedSet.has(row.key)
                    ? ' (OSM)'
                    : '';
                return (
                  <div
                    key={row.key}
                    className="px-3.5 py-2.5 flex items-center justify-between text-sm"
                  >
                    <span className="text-slate-700 dark:text-slate-300">{row.label}</span>
                    <span className={`text-xs ${display.className}`}>
                      {display.text}
                      {provNote && (
                        <span className="font-normal text-slate-400 dark:text-slate-500">
                          {provNote}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Address, Contact & Coordinates */}
          <section aria-label="Address, contact, and coordinates">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Address, Contact & Coordinates
            </h3>
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 text-xs space-y-2">
              <p className="text-slate-700 dark:text-slate-300">
                {location.address || 'Street address unavailable'}
              </p>
              {location.operator && (
                <p className="text-slate-600 dark:text-slate-300">
                  <span className="text-slate-500 dark:text-slate-400">Operator: </span>
                  {location.operator}
                </p>
              )}
              {(phoneNumber || websiteUrl) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">
                  {phoneNumber && (
                    <a
                      href={`tel:${phoneNumber.replace(/[^+\d]/g, '')}`}
                      className="font-mono text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      {phoneNumber}
                    </a>
                  )}
                  {websiteUrl && (
                    <a
                      href={websiteUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      Visit website (source tag)
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}
              <p className="font-mono text-slate-500 dark:text-slate-400">
                {location.coordinates.lat.toFixed(5)}, {location.coordinates.lng.toFixed(5)}
              </p>
            </div>
          </section>
        </div>

        {/* Sticky bottom actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-3">
          <button
            type="button"
            onClick={() => onToggleSave(location)}
            className={`min-h-[48px] px-4 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
              isSaved
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-700'
                : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            <Bookmark className="w-4 h-4" fill={isSaved ? 'currentColor' : 'none'} />
            <span>{isSaved ? 'Saved' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={() => onRouteHere(location)}
            className="flex-1 min-h-[48px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-[0.99]"
          >
            <Navigation className="w-4 h-4" />
            <span>Route to Here</span>
          </button>
        </div>
      </div>
    </div>
  );
}
