import {
  ArrowUpDown,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Route,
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
      className="fixed inset-0 z-[700] bg-black/50 backdrop-blur-xs flex items-end lg:items-center justify-center"
      onClick={onClose}
    >
      <div
        className="w-full lg:max-w-xl max-h-[92dvh] bg-white dark:bg-slate-900 rounded-t-3xl lg:rounded-3xl shadow-2xl border-t lg:border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lg:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
              <Route className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="route-planner-heading"
                className="text-base font-bold text-slate-900 dark:text-slate-100"
              >
                Plan Canadian Route
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                OpenStreetMap routing · offline corridor discovery with installed packs
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close route planner"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form & suggestions */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div className="flex items-center gap-2">
            <div className="flex-1 space-y-2.5">
              {/* Origin Input */}
              <div className="relative">
                <label htmlFor="route-origin-input" className="sr-only">
                  Origin city or address in Canada
                </label>
                <div className="flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 focus-within:ring-2 focus-within:ring-emerald-600 focus-within:border-emerald-600">
                  <span className="pl-3 pr-2 text-xs font-bold font-mono text-slate-500 dark:text-slate-400">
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
                    placeholder="Origin (e.g. Calgary, AB)"
                    className="w-full min-h-[44px] bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none pr-2"
                  />
                  <button
                    type="button"
                    onClick={handleUseMyLocationAsOrigin}
                    title="Use my current location"
                    aria-label="Use my current location as origin"
                    className="min-w-[40px] min-h-[40px] mr-1 rounded-lg flex items-center justify-center text-sky-600 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/50 transition-colors"
                  >
                    <LocateFixed className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Destination Input */}
              <div className="relative">
                <label htmlFor="route-destination-input" className="sr-only">
                  Destination city or address in Canada
                </label>
                <div className="flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 focus-within:ring-2 focus-within:ring-emerald-600 focus-within:border-emerald-600">
                  <span className="pl-3 pr-2 text-xs font-bold font-mono text-emerald-700 dark:text-emerald-400">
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
                    className="w-full min-h-[44px] bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none pr-3"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSwap}
              aria-label="Swap origin and destination"
              className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <ArrowUpDown className="w-4 h-4" />
            </button>
          </div>

          {userLocation.errorMessage && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {userLocation.errorMessage}
            </p>
          )}

          {gpsNotice && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {gpsNotice}
            </p>
          )}

          {routeError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {routeError}
            </div>
          )}

          {/* Autocomplete suggestions */}
          {activeField && currentQuery.trim().length >= 2 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
              {isSearchingPlaces ? (
                <div className="px-4 py-3 flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Searching Canadian locations...</span>
                </div>
              ) : searchError ? (
                <div className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                  {searchError}
                </div>
              ) : suggestions.length === 0 ? (
                <div className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                  No matching Canadian locations found. Try adding a province code (e.g. "Moncton, NB").
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {suggestions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handlePickSuggestion(item)}
                      className="w-full px-4 py-3 text-left flex items-start gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <MapPin className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {item.shortName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {item.displayName}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Pan-Canadian Highway Corridors */}
          <div>
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2.5">
              Quick Pan-Canadian Highway Corridors
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {PAN_CANADIAN_CORRIDOR_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handlePickPreset(preset)}
                  disabled={isRouting}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-left hover:border-emerald-500 dark:hover:border-emerald-600 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {preset.title}
                    </span>
                    <span className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                      {preset.provinceLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {preset.highwayLabel}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Footer submit */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => {
              if (selectedOrigin && selectedDest) {
                onCalculateRoute(selectedOrigin, selectedDest);
              }
            }}
            className="w-full min-h-[48px] rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            {isRouting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Calculating Highway Route...</span>
              </>
            ) : (
              <>
                <Navigation className="w-4 h-4" />
                <span>Show Route & Upcoming Services</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
