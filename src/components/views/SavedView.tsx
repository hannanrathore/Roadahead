import { Bookmark, Navigation, Route, Trash2 } from 'lucide-react';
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
    <div className="flex-1 h-[calc(100dvh-4rem)] lg:h-dvh overflow-y-auto bg-slate-50 dark:bg-slate-950">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 space-y-6">
        <header className="space-y-1">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Saved Stops & Routes
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Stored locally on your device for quick highway access.
          </p>
        </header>

        {/* Saved Routes */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Saved Routes ({savedRoutes.length})
          </h2>

          {savedRoutes.length === 0 ? (
            <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center">
              <Route className="w-6 h-6 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No saved routes yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Plan a trip on the Map tab and tap "Save Route" to keep frequent corridors handy.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {savedRoutes.map((route) => (
                <div
                  key={route.id}
                  className="px-4 py-3.5 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onLoadSavedRoute(route)}
                    className="flex-1 text-left min-w-0 flex items-center gap-3"
                  >
                    <div className="w-10 h-10 rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <Navigation className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {route.origin.shortName} → {route.destination.shortName}
                      </p>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        {formatDistance(route.distanceKm, distanceUnit)} ·{' '}
                        {formatDuration(route.durationMinutes)}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveSavedRoute(route.id)}
                    aria-label={`Remove saved route ${route.label}`}
                    className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Saved Locations */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Saved Highway Stops ({savedLocations.length})
          </h2>

          {savedLocations.length === 0 ? (
            <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center">
              <Bookmark className="w-6 h-6 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No saved highway stops
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Tap any fuel station, EV charger, rest area, or washroom and choose Save.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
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
                    className="min-w-[44px] min-h-[44px] mr-2 rounded-xl flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
