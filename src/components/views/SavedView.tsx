import { ArrowRight, Bookmark, Navigation, Route, Trash2 } from 'lucide-react';
import { formatDistance, formatDuration } from '../../services/geoUtils';
import type {
  DistanceUnit,
  HighwayServiceLocation,
  SavedRoute,
} from '../../types/roadahead';
import { ServiceListItem } from '../services/ServiceListItem';

interface SavedViewProps {
  savedLocations: HighwayServiceLocation[];
  savedRoutes: SavedRoute[];
  distanceUnit: DistanceUnit;
  onSelectLocation: (loc: HighwayServiceLocation) => void;
  onRemoveLocation: (id: string) => void;
  onLoadSavedRoute: (route: SavedRoute) => void;
  onRemoveSavedRoute: (id: string) => void;
}

export function SavedView({
  savedLocations,
  savedRoutes,
  distanceUnit,
  onSelectLocation,
  onRemoveLocation,
  onLoadSavedRoute,
  onRemoveSavedRoute,
}: SavedViewProps) {
  return (
    <div className="flex-1 h-[calc(100dvh-4rem)] lg:h-dvh overflow-y-auto bg-[var(--ra-canvas)]">
      <div className="max-w-5xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-10">
        <header className="space-y-2.5 max-w-2xl pb-6 border-b border-[var(--ra-border)]">
          <p className="text-xs font-medium text-[var(--ra-forest-text)] tracking-wide">
            Personal travel collection · Stored locally on this device
          </p>
          <h1
            className="font-display text-3xl sm:text-4xl font-medium text-[var(--ra-ink)] leading-[1.1]"
            style={{ textWrap: 'balance' }}
          >
            Saved <span className="editorial-accent">Stops &amp; Routes</span>
          </h1>
          <p className="text-sm sm:text-base text-[var(--ra-ink-muted)] leading-relaxed">
            Keep favourite Canadian corridors and dependable roadside stops ready for quick offline recall.
          </p>
        </header>

        <div className="grid lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          {/* Saved Journeys Column */}
          <section className="lg:col-span-5 space-y-4">
            <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-[var(--ra-border)]">
              <h2 className="font-display text-xl font-medium text-[var(--ra-ink)]">
                Saved routes
              </h2>
              <span className="font-mono tabular-nums text-xs text-[var(--ra-ink-subtle)]">
                {savedRoutes.length}
              </span>
            </div>

            {savedRoutes.length === 0 ? (
              <div className="py-10 space-y-2.5">
                <Route className="w-5 h-5 text-[var(--ra-forest-text)]" aria-hidden="true" />
                <p className="font-display text-lg font-medium text-[var(--ra-ink)]">
                  No saved routes yet
                </p>
                <p className="text-sm text-[var(--ra-ink-muted)] leading-relaxed">
                  Plan a trip on the Map tab and choose Save Route to keep frequent Canadian
                  corridors here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--ra-border-soft)]">
                {savedRoutes.map((route) => (
                  <div
                    key={route.id}
                    className="py-4 flex items-center justify-between gap-3 group"
                  >
                    <button
                      type="button"
                      onClick={() => onLoadSavedRoute(route)}
                      className="flex-1 text-left min-w-0 flex items-start gap-3.5"
                    >
                      <div
                        aria-hidden="true"
                        className="flex flex-col items-center pt-1.5 shrink-0"
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-[#0B1224] dark:bg-[#F8FAFC]" />
                        <span className="w-px h-5 bg-[var(--ra-border)] my-0.5" />
                        <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <p className="font-display text-base font-medium text-[var(--ra-ink)] group-hover:text-[var(--ra-forest-text)] transition-colors truncate">
                          {route.origin.shortName} → {route.destination.shortName}
                        </p>
                        <p className="text-xs font-mono tabular-nums text-[var(--ra-ink-muted)]">
                          {formatDistance(route.distanceKm, distanceUnit)} ·{' '}
                          {formatDuration(route.durationMinutes)}
                        </p>
                        <p className="text-[11px] font-semibold text-[var(--ra-forest-text)] inline-flex items-center gap-1 pt-0.5">
                          <Navigation className="w-3 h-3" aria-hidden="true" />
                          <span>Open on map</span>
                          <ArrowRight className="w-3 h-3" aria-hidden="true" />
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveSavedRoute(route.id)}
                      aria-label={`Remove saved route ${route.label}`}
                      className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-[var(--ra-ink-subtle)] hover:text-[#991B1B] hover:bg-red-500/10 transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Saved Stops Column */}
          <section className="lg:col-span-7 space-y-4">
            <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-[var(--ra-border)]">
              <h2 className="font-display text-xl font-medium text-[var(--ra-ink)]">
                Saved stops
              </h2>
              <span className="font-mono tabular-nums text-xs text-[var(--ra-ink-subtle)]">
                {savedLocations.length}
              </span>
            </div>

            {savedLocations.length === 0 ? (
              <div className="py-10 space-y-2.5">
                <Bookmark className="w-5 h-5 text-[var(--ra-forest-text)]" aria-hidden="true" />
                <p className="font-display text-lg font-medium text-[var(--ra-ink)]">
                  No saved stops yet
                </p>
                <p className="text-sm text-[var(--ra-ink-muted)] leading-relaxed max-w-md">
                  Select any fuel station, EV charger, rest area, food stop, hotel, or
                  washroom while exploring and tap Save.
                </p>
              </div>
            ) : (
              <div>
                {savedLocations.map((loc) => (
                  <div key={loc.id} className="flex items-center">
                    <div className="flex-1 min-w-0">
                      <ServiceListItem
                        location={loc}
                        distanceUnit={distanceUnit}
                        onSelect={onSelectLocation}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveLocation(loc.id)}
                      aria-label={`Remove ${loc.name} from saved stops`}
                      className="min-w-[44px] min-h-[44px] ml-1 rounded-lg flex items-center justify-center text-[var(--ra-ink-subtle)] hover:text-[#991B1B] hover:bg-red-500/10 transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
