import { AlertCircle, ArrowRight, Globe, Loader2, MapPin, Search as SearchIcon } from 'lucide-react';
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
    <div className="flex-1 h-[calc(100dvh-4rem)] lg:h-dvh overflow-y-auto bg-[var(--ra-canvas)]">
      <div className="max-w-5xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-8">
        <header className="space-y-2.5 max-w-2xl">
          <p className="text-xs font-medium text-[var(--ra-forest-text)] tracking-wide">
            Across Canada · 10 provinces &amp; 3 territories
          </p>
          <h1
            className="font-display text-3xl sm:text-4xl font-medium text-[var(--ra-ink)] leading-[1.1]"
            style={{ textWrap: 'balance' }}
          >
            Search <span className="editorial-accent">Highway Services</span>
          </h1>
          <p className="text-sm sm:text-base text-[var(--ra-ink-muted)] leading-relaxed">
            Filter loaded stops by name, highway, or exit — or search any Canadian town to jump the map.
          </p>
        </header>

        {/* Elevated focused search bar */}
        <form onSubmit={handleSearchCanadaPlace} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <SearchIcon
              className="w-4 h-4 text-[var(--ra-ink-subtle)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search fuel, exit number, highway, or Canadian town..."
              aria-label="Search highway services or Canadian towns"
              className="w-full min-h-[52px] pl-11 pr-4 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface)] text-sm sm:text-[15px] text-[var(--ra-ink)] placeholder:text-[var(--ra-ink-subtle)] shadow-[0_8px_24px_-16px_rgba(11,18,36,0.12)] focus:outline-none focus:ring-2 focus:ring-[var(--ra-forest)]"
            />
          </div>
          <button
            type="submit"
            disabled={isSearchingPlaces || query.trim().length < 2}
            className="min-h-[52px] px-6 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] disabled:bg-[var(--ra-sage-strong)] disabled:text-[var(--ra-ink-muted)] text-white text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            {isSearchingPlaces ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Globe className="w-4 h-4" aria-hidden="true" />
            )}
            <span>Find Place in Canada</span>
          </button>
        </form>

        {/* Place search results */}
        {placeError && (
          <p className="text-xs text-[var(--ra-amber)]">{placeError}</p>
        )}
        {placeResults.length > 0 && (
          <div className="border-t border-b border-[var(--ra-border)] py-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ra-ink)]">
                Jump map to Canadian location
              </span>
              <button
                type="button"
                onClick={() => setPlaceResults([])}
                className="text-xs font-medium text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]"
              >
                Dismiss
              </button>
            </div>
            <div className="divide-y divide-[var(--ra-border-soft)]">
              {placeResults.map((place) => (
                <button
                  key={place.id}
                  type="button"
                  onClick={() => onJumpToPlace(place)}
                  className="w-full py-3.5 text-left flex items-center justify-between gap-3 hover:bg-[var(--ra-sage)]/60 transition-colors rounded-lg px-2 -mx-2"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <MapPin className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--ra-ink)] truncate">
                        {place.shortName}
                      </p>
                      <p className="text-xs text-[var(--ra-ink-muted)] truncate">
                        {place.displayName}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-[var(--ra-forest-text)] inline-flex items-center gap-1 shrink-0">
                    <span>Scan Area</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Underline region & category tabs */}
        <div className="space-y-4">
          <section aria-label="Province and territory filter" className="space-y-1">
            <p className="text-xs text-[var(--ra-ink-subtle)]">
              Region · <span className="text-[var(--ra-ink)] font-medium">{region ? region.name : 'All Canada'}</span>
            </p>
            <div className="flex items-center gap-5 overflow-x-auto no-scrollbar border-b border-[var(--ra-border)]">
              <button
                type="button"
                onClick={() => onSelectRegion(null)}
                className={`min-h-[44px] pb-2.5 pt-1 text-xs sm:text-[13px] font-semibold whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors ${
                  selectedRegion === null
                    ? 'border-[var(--ra-ink)] text-[var(--ra-ink)]'
                    : 'border-transparent text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]'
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
                    className={`min-h-[44px] pb-2.5 pt-1 text-xs sm:text-[13px] whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors ${
                      isSelected
                        ? 'border-[var(--ra-forest)] text-[var(--ra-forest-text)] font-semibold'
                        : 'border-transparent text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)] font-medium'
                    }`}
                  >
                    {item.name}
                  </button>
                );
              })}
            </div>
          </section>

          <CategoryFilterBar
            selectedCategory={selectedCategory}
            onSelectCategory={onSelectCategory}
          />
        </div>

        {/* Open hairline results ledger */}
        <section className="space-y-3">
          <div className="pb-3 border-b border-[var(--ra-border)] flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-2.5 flex-wrap">
              <h2 className="font-display text-xl font-medium text-[var(--ra-ink)]">
                {servicesError && locations.length === 0 && !isLoadingServices
                  ? region
                    ? `Services Unavailable · ${region.name}`
                    : 'Services Unavailable'
                  : region
                  ? `${region.name} (${filteredLocations.length.toLocaleString()})`
                  : `Results (${filteredLocations.length.toLocaleString()})`}
              </h2>
              {filteredLocations.some((l) => l.verificationStatus === 'osm_regional_snapshot') && (
                <span className="text-xs font-medium text-[var(--ra-forest-text)]">
                  · Regional OSM Snapshot
                </span>
              )}
            </div>
            <span className="text-xs text-[var(--ra-ink-subtle)]">
              {region ? region.primaryHighways[0] : 'Select a province or search a city'}
            </span>
          </div>

          {isLoadingServices && filteredLocations.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center text-center">
              <Loader2 className="w-6 h-6 text-[var(--ra-forest-text)] animate-spin mb-3" aria-hidden="true" />
              <p className="text-sm font-medium text-[var(--ra-ink)]">
                Loading OpenStreetMap locations{region ? ` for ${region.name}` : ''}...
              </p>
            </div>
          ) : servicesError && filteredLocations.length === 0 ? (
            <div className="py-14 px-4 text-center space-y-3">
              <AlertCircle className="w-7 h-7 text-[var(--ra-amber)] mx-auto" aria-hidden="true" />
              <p className="font-display text-lg font-medium text-[var(--ra-ink)]">
                Unable to load services
              </p>
              <p className="text-xs text-[var(--ra-ink-muted)] max-w-md mx-auto">{servicesError}</p>
              <button
                type="button"
                onClick={onRetryLoadServices}
                className="min-h-[44px] px-6 rounded-lg bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold transition-colors"
              >
                Retry
              </button>
            </div>
          ) : filteredLocations.length === 0 ? (
            <div className="py-16 px-4 text-center space-y-2">
              <p className="font-display text-xl font-medium text-[var(--ra-ink)]">
                {region
                  ? 'No matching highway services'
                  : 'Select a province, territory, or Canadian town'}
              </p>
              <p className="text-sm text-[var(--ra-ink-muted)] max-w-md mx-auto leading-relaxed">
                {region
                  ? 'Clear the search filter or use "Find Place in Canada" above to inspect another corridor.'
                  : 'Pick any region above, or search for a city or highway town to load roadside services.'}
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
                <div className="py-5 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--ra-ink-muted)]">
                  <span className="font-mono tabular-nums">
                    Showing {visibleCount.toLocaleString()} of{' '}
                    {filteredLocations.length.toLocaleString()} matching stops
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleCount((c) => c + 100)}
                    className="min-h-[42px] px-5 rounded-lg border border-[var(--ra-border)] bg-[var(--ra-surface)] font-semibold text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] transition-colors"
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
