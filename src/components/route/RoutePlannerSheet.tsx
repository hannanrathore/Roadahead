import {
  ArrowRight,
  ArrowUpDown,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { PAN_CANADIAN_CORRIDOR_PRESETS } from '../../data/canadianRegions';
import { osmGeocodingService } from '../../services/providers/osmGeocodingService';
import type {
  CorridorPreset,
  GeocodeResult,
  UserLocationState,
} from '../../types/roadahead';

interface RoutePlannerSheetProps {
  initialOrigin: GeocodeResult | null;
  initialDestination: GeocodeResult | null;
  userLocation: UserLocationState;
  isRouting: boolean;
  routeError: string | null;
  onRequestUserLocation: () => Promise<UserLocationState>;
  onClose: () => void;
  onCalculateRoute: (origin: GeocodeResult, destination: GeocodeResult) => void;
}

export function RoutePlannerSheet({
  initialOrigin,
  initialDestination,
  userLocation,
  isRouting,
  routeError,
  onRequestUserLocation,
  onClose,
  onCalculateRoute,
}: RoutePlannerSheetProps) {
  const [originQuery, setOriginQuery] = useState(initialOrigin?.shortName ?? '');
  const [destQuery, setDestQuery] = useState(initialDestination?.shortName ?? '');
  const [selectedOrigin, setSelectedOrigin] = useState<GeocodeResult | null>(initialOrigin);
  const [selectedDest, setSelectedDest] = useState<GeocodeResult | null>(initialDestination);

  const [activeField, setActiveField] = useState<'origin' | 'destination' | null>(null);
  const [suggestions, setSuggestions] = useState<GeocodeResult[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  const currentQuery = activeField === 'origin' ? originQuery : activeField === 'destination' ? destQuery : '';

  useEffect(() => {
    if (!activeField) {
      setSuggestions([]);
      return;
    }

    const trimmed = currentQuery.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearchingPlaces(true);
      setSearchError(null);
      try {
        const results = await osmGeocodingService.searchCanada(trimmed, controller.signal);
        if (results.length === 0) {
          const hubs = osmGeocodingService.searchRegionalHubs(trimmed);
          setSuggestions(hubs);
        } else {
          setSuggestions(results);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const hubs = osmGeocodingService.searchRegionalHubs(trimmed);
        setSuggestions(hubs);
        if (hubs.length === 0) {
          setSearchError('Place search unavailable right now. Try a city name or select a corridor below.');
        }
      } finally {
        setIsSearchingPlaces(false);
      }
    }, 320);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeField, currentQuery]);

  const handleUseMyLocationAsOrigin = async () => {
    setGpsNotice(null);
    let locState = userLocation;
    if (locState.status !== 'granted' || !locState.coordinates) {
      locState = await onRequestUserLocation();
    }
    if (locState.status === 'granted' && locState.coordinates) {
      if (locState.isOutsideCanada) {
        setGpsNotice(
          'Your current GPS location is outside Canada. Please enter a Canadian origin or select a corridor below.'
        );
        return;
      }
      const gpsOrigin: GeocodeResult = {
        id: 'gps-current',
        displayName: 'Current GPS Location',
        shortName: 'Current Location',
        provinceCode: null,
        coordinates: locState.coordinates,
        source: 'nominatim_osm',
      };
      setSelectedOrigin(gpsOrigin);
      setOriginQuery('Current Location');
      setActiveField(null);
    }
  };

  const handlePickSuggestion = (item: GeocodeResult) => {
    if (activeField === 'origin') {
      setSelectedOrigin(item);
      setOriginQuery(item.shortName);
      setActiveField(selectedDest ? null : 'destination');
    } else {
      setSelectedDest(item);
      setDestQuery(item.shortName);
      setActiveField(null);
    }
    setSuggestions([]);
  };

  const handleSwap = () => {
    const tempPlace = selectedOrigin;
    const tempQuery = originQuery;
    setSelectedOrigin(selectedDest);
    setOriginQuery(destQuery);
    setSelectedDest(tempPlace);
    setDestQuery(tempQuery);
  };

  const handlePickPreset = (preset: CorridorPreset) => {
    const origin: GeocodeResult = {
      id: `preset-o-${preset.id}`,
      displayName: preset.originName,
      shortName: preset.originName,
      provinceCode: preset.originProvince,
      coordinates: preset.originCoords,
      source: 'regional_hub',
    };
    const dest: GeocodeResult = {
      id: `preset-d-${preset.id}`,
      displayName: preset.destinationName,
      shortName: preset.destinationName,
      provinceCode: preset.destinationProvince,
      coordinates: preset.destinationCoords,
      source: 'regional_hub',
    };
    setSelectedOrigin(origin);
    setSelectedDest(dest);
    setOriginQuery(origin.shortName);
    setDestQuery(dest.shortName);
    onCalculateRoute(origin, dest);
  };

  const canSubmit = Boolean(selectedOrigin && selectedDest && !isRouting);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="route-planner-heading"
      className="fixed inset-0 z-[700] bg-[#0B1224]/60 backdrop-blur-xs flex items-end lg:items-center justify-center"
      onClick={onClose}
    >
      <div
        className="w-full lg:max-w-2xl max-h-[92dvh] bg-[var(--ra-surface)] rounded-t-3xl lg:rounded-2xl shadow-2xl border-t lg:border border-[var(--ra-border)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lg:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-[var(--ra-border)]" />
        </div>

        {/* Clean Editorial Header */}
        <div className="px-6 py-5 border-b border-[var(--ra-border-soft)] flex items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-medium text-[var(--ra-forest-text)]">
              Canadian trip planner
            </p>
            <h2
              id="route-planner-heading"
              className="font-display text-2xl sm:text-3xl font-medium text-[var(--ra-ink)] leading-tight"
            >
              Plan Canadian <span className="editorial-accent">Route</span>
            </h2>
            <p className="text-xs text-[var(--ra-ink-muted)]">
              OpenStreetMap routing · offline stop discovery with installed regional packs
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close route planner"
            className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)]"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Route Form & Corridors */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          <div className="flex items-center gap-3">
            {/* Visual A-to-B connector track */}
            <div aria-hidden="true" className="hidden sm:flex flex-col items-center py-3 shrink-0">
              <span className="w-6 h-6 rounded-full bg-[#0B1224] dark:bg-[#F8FAFC] text-white dark:text-[#0B1224] text-[10px] font-bold font-mono flex items-center justify-center">
                A
              </span>
              <span className="w-px h-7 bg-[var(--ra-border)] my-1" />
              <span className="w-6 h-6 rounded-full bg-[#2563EB] text-white text-[10px] font-bold font-mono flex items-center justify-center">
                B
              </span>
            </div>

            <div className="flex-1 space-y-3">
              {/* Origin Input */}
              <div className="relative">
                <label htmlFor="route-origin-input" className="sr-only">
                  Origin city or address in Canada
                </label>
                <div className="flex items-center rounded-xl bg-[var(--ra-sage)] border border-transparent focus-within:bg-[var(--ra-surface)] focus-within:border-[var(--ra-forest)] focus-within:ring-2 focus-within:ring-[var(--ra-forest)]/20 transition-all">
                  <span className="sm:hidden ml-3 mr-2 w-5 h-5 rounded-full bg-[#0B1224] dark:bg-[#F8FAFC] text-white dark:text-[#0B1224] text-[10px] font-bold font-mono flex items-center justify-center shrink-0">
                    A
                  </span>
                  <input
                    id="route-origin-input"
                    type="text"
                    value={originQuery}
                    onFocus={() => setActiveField('origin')}
                    onChange={(e) => {
                      setOriginQuery(e.target.value);
                      setSelectedOrigin(null);
                      setActiveField('origin');
                    }}
                    placeholder="Starting city or town (e.g. Calgary, AB)"
                    className="w-full min-h-[48px] bg-transparent text-sm sm:pl-4 text-[var(--ra-ink)] placeholder:text-[var(--ra-ink-subtle)] focus:outline-none pr-2"
                  />
                  <button
                    type="button"
                    onClick={handleUseMyLocationAsOrigin}
                    title="Use my current location"
                    aria-label="Use my current location as origin"
                    className="min-w-[44px] min-h-[44px] mr-0.5 rounded-lg flex items-center justify-center text-[var(--ra-forest-text)] hover:bg-[var(--ra-forest-soft)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)]"
                  >
                    <LocateFixed className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Destination Input */}
              <div className="relative">
                <label htmlFor="route-destination-input" className="sr-only">
                  Destination city or address in Canada
                </label>
                <div className="flex items-center rounded-xl bg-[var(--ra-sage)] border border-transparent focus-within:bg-[var(--ra-surface)] focus-within:border-[var(--ra-forest)] focus-within:ring-2 focus-within:ring-[var(--ra-forest)]/20 transition-all">
                  <span className="sm:hidden ml-3 mr-2 w-5 h-5 rounded-full bg-[#2563EB] text-white text-[10px] font-bold font-mono flex items-center justify-center shrink-0">
                    B
                  </span>
                  <input
                    id="route-destination-input"
                    type="text"
                    value={destQuery}
                    onFocus={() => setActiveField('destination')}
                    onChange={(e) => {
                      setDestQuery(e.target.value);
                      setSelectedDest(null);
                      setActiveField('destination');
                    }}
                    placeholder="Destination (e.g. Banff, AB)"
                    className="w-full min-h-[48px] bg-transparent text-sm sm:pl-4 text-[var(--ra-ink)] placeholder:text-[var(--ra-ink-subtle)] focus:outline-none pr-4"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSwap}
              aria-label="Swap origin and destination"
              className="min-w-[44px] min-h-[44px] rounded-lg border border-[var(--ra-border)] bg-[var(--ra-surface)] flex items-center justify-center text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)]"
            >
              <ArrowUpDown className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {userLocation.errorMessage && (
            <p className="text-xs text-[var(--ra-amber)]">{userLocation.errorMessage}</p>
          )}
          {gpsNotice && (
            <p className="text-xs text-[var(--ra-amber)]">{gpsNotice}</p>
          )}
          {routeError && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 text-xs text-red-800 dark:text-red-300">
              {routeError}
            </div>
          )}

          {/* Autocomplete suggestions */}
          {activeField && currentQuery.trim().length >= 2 && (
            <div className="border-t border-b border-[var(--ra-border)] py-1">
              {isSearchingPlaces ? (
                <div className="px-2 py-3 flex items-center gap-2 text-xs text-[var(--ra-ink-muted)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--ra-forest-text)]" aria-hidden="true" />
                  <span>Searching Canadian locations...</span>
                </div>
              ) : searchError ? (
                <div className="px-2 py-3 text-xs text-[var(--ra-ink-muted)]">
                  {searchError}
                </div>
              ) : suggestions.length === 0 ? (
                <div className="px-2 py-3 text-xs text-[var(--ra-ink-muted)]">
                  No matching Canadian locations found. Try adding a province code (e.g. &ldquo;Moncton, NB&rdquo;).
                </div>
              ) : (
                <div className="divide-y divide-[var(--ra-border-soft)]">
                  {suggestions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handlePickSuggestion(item)}
                      className="w-full px-2 py-3 text-left flex items-start gap-3 hover:bg-[var(--ra-sage)]/70 transition-colors rounded-lg"
                    >
                      <MapPin className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[var(--ra-ink)] truncate">
                          {item.shortName}
                        </p>
                        <p className="text-xs text-[var(--ra-ink-muted)] truncate">
                          {item.displayName}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Pan-Canadian Highway Corridors (clean editorial grid, zero boxy pills) */}
          <div className="space-y-3 pt-1">
            <h3 className="text-xs font-semibold text-[var(--ra-ink-muted)]">
              Popular Canadian highway corridors
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
              {PAN_CANADIAN_CORRIDOR_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handlePickPreset(preset)}
                  disabled={isRouting}
                  className="py-3.5 border-t border-[var(--ra-border-soft)] text-left flex items-center justify-between gap-3 group hover:border-[var(--ra-forest)] transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] rounded-sm"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--ra-ink)] group-hover:text-[var(--ra-forest-text)] transition-colors truncate">
                      {preset.title}
                    </p>
                    <p className="text-xs text-[var(--ra-ink-muted)] truncate mt-0.5">
                      {preset.highwayLabel} · {preset.provinceLabel}
                    </p>
                  </div>
                  <ArrowRight
                    className="w-3.5 h-3.5 text-[var(--ra-ink-subtle)] group-hover:text-[var(--ra-forest-text)] shrink-0 transition-colors"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Sticky submit footer */}
        <div className="px-6 py-4 border-t border-[var(--ra-border-soft)] bg-[var(--ra-surface)]">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => {
              if (selectedOrigin && selectedDest) {
                onCalculateRoute(selectedOrigin, selectedDest);
              }
            }}
            className="w-full min-h-[50px] rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] disabled:bg-[var(--ra-sage-strong)] disabled:text-[var(--ra-ink-subtle)] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--ra-forest)]"
          >
            {isRouting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Calculating Highway Route...</span>
              </>
            ) : (
              <>
                <Navigation className="w-4 h-4" aria-hidden="true" />
                <span>Show Route &amp; Upcoming Services</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
