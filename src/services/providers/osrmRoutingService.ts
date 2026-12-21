import type { GeocodeResult, GeoPoint, RouteData, RouteStepSummary } from '../../types/roadahead';

export interface IRouteProvider {
  calculateRoute(
    origin: GeocodeResult,
    destination: GeocodeResult,
    signal?: AbortSignal
  ): Promise<RouteData>;
}

interface OsrmStep {
  distance: number;
  duration: number;
  name?: string;
  ref?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
    location?: [number, number];
  };
}

interface OsrmResponse {
  code: string;
  message?: string;
  routes?: Array<{
    distance: number;
    duration: number;
    geometry: {
      type: 'LineString';
      coordinates: Array<[number, number]>;
    };
    legs?: Array<{
      steps?: OsrmStep[];
    }>;
  }>;
}

const ROUTE_CACHE_STORAGE_KEY = 'roadahead_route_cache_v1';
const MAX_PERSISTED_ROUTES = 15;

interface PersistedRouteCacheEntry {
  key: string;
  route: RouteData;
  cachedAtMs: number;
}

class OsrmRoutingProvider implements IRouteProvider {
  private routeCache = new Map<string, RouteData>();
  private hydrated = false;

  private ensureHydrated() {
    if (this.hydrated) return;
    this.hydrated = true;
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(ROUTE_CACHE_STORAGE_KEY);
      if (!raw) return;
      const entries = JSON.parse(raw) as PersistedRouteCacheEntry[];
      if (!Array.isArray(entries)) return;
      for (const entry of entries) {
        if (entry?.key && entry?.route && Array.isArray(entry.route.geometry)) {
          this.routeCache.set(entry.key, entry.route);
        }
      }
    } catch {
      // Ignore corrupt localStorage route cache cleanly
    }
  }

  private persistRoute(cacheKey: string, route: RouteData) {
    try {
      if (typeof localStorage === 'undefined') return;
      const existingRaw = localStorage.getItem(ROUTE_CACHE_STORAGE_KEY);
      let entries: PersistedRouteCacheEntry[] = [];
      if (existingRaw) {
        const parsed = JSON.parse(existingRaw);
        if (Array.isArray(parsed)) {
          entries = parsed;
        }
      }
      entries = entries.filter((e) => e.key !== cacheKey);
      entries.unshift({
        key: cacheKey,
        route,
        cachedAtMs: Date.now(),
      });
      const trimmed = entries.slice(0, MAX_PERSISTED_ROUTES);
      localStorage.setItem(ROUTE_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }

  async calculateRoute(
    origin: GeocodeResult,
    destination: GeocodeResult,
    signal?: AbortSignal
  ): Promise<RouteData> {
    this.ensureHydrated();

    const cacheKey = `${origin.coordinates.lat.toFixed(4)},${origin.coordinates.lng.toFixed(4)}->${destination.coordinates.lat.toFixed(4)},${destination.coordinates.lng.toFixed(4)}`;
    const cached = this.routeCache.get(cacheKey);
    if (cached) {
      return {
        ...cached,
        origin,
        destination,
      };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error(
        'Offline mode: this route has not been cached yet. Previously calculated or saved routes work offline.'
      );
    }

    const coordsStr = `${origin.coordinates.lng},${origin.coordinates.lat};${destination.coordinates.lng},${destination.coordinates.lat}`;
    const url = `https://router.project-osrm.org/route/v1/driving/${coordsStr}?overview=full&geometries=geojson&steps=true`;

    let response: Response;
    try {
      response = await fetch(url, { signal });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      throw new Error(
        'Unable to reach highway routing service. Check your connection or open a previously cached route.'
      );
    }

    if (!response.ok) {
      throw new Error(`Routing service returned HTTP ${response.status}`);
    }

    const data = (await response.json()) as OsrmResponse;
    if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
      throw new Error(data.message || 'No drivable highway route found between those points.');
    }

    const primary = data.routes[0];
    const geometry: GeoPoint[] = primary.geometry.coordinates.map(([lng, lat]) => ({
      lat,
      lng,
    }));

    const highwaySet = new Set<string>();
    const steps: RouteStepSummary[] = [];

    for (const leg of primary.legs ?? []) {
      for (const step of leg.steps ?? []) {
        const ref = step.ref?.trim() || null;
        const name = step.name?.trim() || null;
        if (ref) {
          ref.split(';').forEach((part) => {
            const clean = part.trim();
            if (clean) highwaySet.add(clean);
          });
        }

        const maneuverType = step.maneuver?.type || 'continue';
        const modifier = step.maneuver?.modifier ? ` ${step.maneuver.modifier}` : '';
        const roadLabel = ref ? `${ref}${name ? ` (${name})` : ''}` : name || 'Unnamed road';
        const loc = step.maneuver?.location;

        if (step.distance >= 300 || maneuverType === 'depart' || maneuverType === 'arrive') {
          steps.push({
            instruction:
              maneuverType === 'depart'
                ? `Depart via ${roadLabel}`
                : maneuverType === 'arrive'
                ? `Arrive at ${destination.shortName}`
                : `${maneuverType.replace(/_/g, ' ')}${modifier} onto ${roadLabel}`,
            highwayRef: ref,
            roadName: name,
            distanceKm: step.distance / 1000,
            durationMinutes: step.duration / 60,
            coordinates: loc ? { lat: loc[1], lng: loc[0] } : origin.coordinates,
          });
        }
      }
    }

    const routeData: RouteData = {
      id: `route-${Date.now()}`,
      origin,
      destination,
      distanceKm: primary.distance / 1000,
      durationMinutes: primary.duration / 60,
      geometry,
      highwayCorridors: Array.from(highwaySet).slice(0, 20),
      steps,
      sourceLabel: 'OpenStreetMap / OSRM Driving Network',
      fetchedAt: new Date().toISOString(),
    };

    this.routeCache.set(cacheKey, routeData);
    this.persistRoute(cacheKey, routeData);
    return routeData;
  }
}

export const osrmRoutingService = new OsrmRoutingProvider();
