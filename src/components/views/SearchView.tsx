import { AlertCircle, Globe, Loader2, MapPin, Search as SearchIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CANADIAN_REGIONS, REGION_BY_CODE } from '../../data/canadianRegions';
import { osmGeocodingService } from '../../services/providers/osmGeocodingService';
import type {
  CanadianRegion,
  DistanceUnit,
  GeocodeResult,
  HighwayServiceLocation,
  ProvinceTerritoryCode,
  ServiceCategory,
} from '../../types/roadahead';
import { CategoryFilterBar } from '../services/CategoryFilterBar';
import { ServiceListItem } from '../services/ServiceListItem';

interface SearchViewProps {
  selectedRegion: ProvinceTerritoryCode | null;
  locations: HighwayServiceLocation[];
  selectedCategory: ServiceCategory | 'all';
  isLoadingServices: boolean;
  servicesError: string | null;
  distanceUnit: DistanceUnit;
  onSelectRegion: (region: CanadianRegion | null) => void;
  onSelectCategory: (cat: ServiceCategory | 'all') => void;
  onSelectLocation: (loc: HighwayServiceLocation) => void;
  onJumpToPlace: (place: GeocodeResult) => void;
  onRetryLoadServices: () => void;
}

export function SearchView({
  selectedRegion,
  locations,
  selectedCategory,
  isLoadingServices,
  servicesError,
  distanceUnit,
  onSelectRegion,
  onSelectCategory,
  onSelectLocation,
  onJumpToPlace,
  onRetryLoadServices,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(100);
  const [placeResults, setPlaceResults] = useState<GeocodeResult[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);

  useEffect(() => {
    setVisibleCount(100);
  }, [locations, selectedCategory, query, selectedRegion]);

  const region = selectedRegion ? REGION_BY_CODE[selectedRegion] : null;

  const filteredLocations = useMemo(() => {
    const q = query.trim().toLowerCase();
    return locations.filter((loc) => {
      if (selectedCategory !== 'all' && loc.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        loc.name.toLowerCase().includes(q) ||
        (loc.brand?.toLowerCase().includes(q) ?? false) ||
        (loc.municipality?.toLowerCase().includes(q) ?? false) ||
        (loc.highwayInfo.highwayRef?.toLowerCase().includes(q) ?? false) ||
        (loc.highwayInfo.exitNumber?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [locations, selectedCategory, query]);

  const handleSearchCanadaPlace = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length < 2) return;

    setIsSearchingPlaces(true);
    setPlaceError(null);
    try {
      const results = await osmGeocodingService.searchCanada(trimmed);
      setPlaceResults(results);
      if (results.length === 0) {
        setPlaceError('No matching Canadian cities, towns, or highways returned from OpenStreetMap.');
      }
    } catch {
      const fallback = osmGeocodingService.searchRegionalHubs(trimmed);
      setPlaceResults(fallback);
      if (fallback.length === 0) {
        setPlaceError('Unable to reach OpenStreetMap search right now.');
      }
    } finally {
      setIsSearchingPlaces(false);
    }
  };

  return (
    <div className="flex-1 h-[calc(100dvh-4rem)] lg:h-dvh overflow-y-auto bg-slate-50 dark:bg-slate-950">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        <header className="space-y-1">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Search Highway Services
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Filter loaded stops or search any town, highway, or region across Canada.
          </p>
        </header>

        {/* Search input & Canada-wide place lookup */}
        <form onSubmit={handleSearchCanadaPlace} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <SearchIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search fuel, exit number, highway, or Canadian town..."
              aria-label="Search highway services or Canadian towns"
              className="w-full min-h-[46px] pl-10 pr-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          <button
            type="submit"
            disabled={isSearchingPlaces || query.trim().length < 2}
            className="min-h-[46px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            {isSearchingPlaces ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Globe className="w-4 h-4" />
            )}
            <span>Find Place in Canada</span>
          </button>
        </form>

        {/* Place search results */}
        {placeError && (
          <p className="text-xs text-amber-700 dark:text-amber-400">{placeError}</p>
        )}
        {placeResults.length > 0 && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Jump Map to Canadian Location
              </span>
              <button
                type="button"
                onClick={() => setPlaceResults([])}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                Dismiss
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {placeResults.map((place) => (
                <button
                  key={place.id}
                  type="button"
                  onClick={() => onJumpToPlace(place)}
                  className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <MapPin className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {place.shortName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {place.displayName}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                    Scan Area
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Province / Territory selector strip */}
        <section aria-label="Province and territory filter" className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Province or Territory ({region ? region.name : 'Canada — Select region'})
            </h2>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => onSelectRegion(null)}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                selectedRegion === null
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              Canada
            </button>
            {CANADIAN_REGIONS.map((item) => {
              const isSelected = item.code === selectedRegion;
              return (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => onSelectRegion(item)}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                    isSelected
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {item.code} · {item.name}
                </button>
              );
            })}
          </div>
        </section>

        {/* Category Filter */}
        <CategoryFilterBar
          selectedCategory={selectedCategory}
          onSelectCategory={onSelectCategory}
        />

        {/* Results Card */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {servicesError && locations.length === 0 && !isLoadingServices
                  ? region
                    ? `Services Unavailable · ${region.name}`
                    : 'Services Unavailable'
                  : region
                  ? `Services in ${region.name} (${filteredLocations.length})`
                  : `Services (${filteredLocations.length})`}
              </h2>
              {filteredLocations.some((l) => l.verificationStatus === 'osm_regional_snapshot') && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold">
                  Regional OSM Snapshot
                </span>
              )}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {region ? region.primaryHighways[0] : 'Select a province or city'}
            </span>
          </div>

          {isLoadingServices && filteredLocations.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <Loader2 className="w-6 h-6 text-emerald-600 animate-spin mb-2" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Loading OpenStreetMap locations{region ? ` for ${region.name}` : ''}...
              </p>
            </div>
          ) : servicesError && filteredLocations.length === 0 ? (
            <div className="py-10 px-4 text-center">
              <AlertCircle className="w-7 h-7 text-amber-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Unable to load services
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{servicesError}</p>
              <button
                type="button"
                onClick={onRetryLoadServices}
                className="mt-4 min-h-[44px] px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          ) : filteredLocations.length === 0 ? (
            <div className="py-10 px-4 text-center">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {region
                  ? 'No matching highway services'
                  : 'Select a province, territory, or Canadian town'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {region
                  ? 'Clear the search filter or use "Find Place in Canada" above to inspect another corridor.'
                  : 'Pick any of the 10 provinces or 3 territories above, or use "Find Place in Canada" to load live OpenStreetMap services.'}
              </p>
            </div>
          ) : (
            <div>
              {filteredLocations.slice(0, visibleCount).map((loc) => (
                <ServiceListItem
                  key={loc.id}
                  location={loc}
                  distanceUnit={distanceUnit}
                  onSelect={onSelectLocation}
                />
              ))}
              {filteredLocations.length > visibleCount && (
                <div className="p-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Showing {visibleCount.toLocaleString()} of{' '}
                    {filteredLocations.length.toLocaleString()} matching stops
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleCount((c) => c + 100)}
                    className="min-h-[38px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Show 100 more
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
