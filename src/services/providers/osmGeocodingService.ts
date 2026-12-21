import { CANADIAN_REGIONS, normalizeProvinceCode } from '../../data/canadianRegions';
import type { GeocodeResult, GeoPoint, ProvinceTerritoryCode } from '../../types/roadahead';

export interface IGeocodingProvider {
  searchCanada(query: string, signal?: AbortSignal): Promise<GeocodeResult[]>;
  reverseGeocodeCanada(point: GeoPoint, signal?: AbortSignal): Promise<ProvinceTerritoryCode | null>;
}

interface NominatimItem {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    hamlet?: string;
    municipality?: string;
    county?: string;
    state?: string;
    country_code?: string;
    'ISO3166-2-lvl4'?: string;
    road?: string;
  };
}

class OsmNominatimGeocodingProvider implements IGeocodingProvider {
  private cache = new Map<string, GeocodeResult[]>();

  async searchCanada(query: string, signal?: AbortSignal): Promise<GeocodeResult[]> {
    const trimmed = query.trim();
    if (trimmed.length < 2) return [];

    const cacheKey = trimmed.toLowerCase();
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('countrycodes', 'ca');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('limit', '7');
    url.searchParams.set('q', trimmed);

    const response = await fetch(url.toString(), {
      method: 'GET',
      signal,
      headers: {
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Nominatim search returned HTTP ${response.status}`);
    }

    const data = (await response.json()) as NominatimItem[];
    const results: GeocodeResult[] = data.map((item) => {
      const addr = item.address ?? {};
      const isoSub = addr['ISO3166-2-lvl4']?.replace('CA-', '');
      const provinceCode = normalizeProvinceCode(isoSub || addr.state || null);

      const locality =
        addr.city ||
        addr.town ||
        addr.village ||
        addr.municipality ||
        addr.hamlet ||
        addr.road ||
        item.display_name.split(',')[0];

      const shortName = provinceCode ? `${locality}, ${provinceCode}` : locality;

      return {
        id: `nom-${item.place_id}`,
        displayName: item.display_name,
        shortName,
        provinceCode,
        coordinates: {
          lat: Number.parseFloat(item.lat),
          lng: Number.parseFloat(item.lon),
        },
        source: 'nominatim_osm',
      };
    });

    this.cache.set(cacheKey, results);
    return results;
  }

  async reverseGeocodeCanada(
    point: GeoPoint,
    signal?: AbortSignal
  ): Promise<ProvinceTerritoryCode | null> {
    try {
      const url = new URL('https://nominatim.openstreetmap.org/reverse');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('lat', point.lat.toString());
      url.searchParams.set('lon', point.lng.toString());
      url.searchParams.set('zoom', '6');
      url.searchParams.set('addressdetails', '1');

      const response = await fetch(url.toString(), {
        method: 'GET',
        signal,
        headers: {
          Accept: 'application/json',
        },
      });
      if (!response.ok) return null;

      const item = (await response.json()) as NominatimItem;
      const addr = item.address;
      if (!addr || (addr.country_code && addr.country_code.toLowerCase() !== 'ca')) {
        return null;
      }

      const isoSub = addr['ISO3166-2-lvl4']?.replace('CA-', '');
      return normalizeProvinceCode(isoSub || addr.state || null);
    } catch {
      return null;
    }
  }

  /**
   * Matches provincial/territorial capital centers if user wants a quick regional jump.
   */
  searchRegionalHubs(query: string): GeocodeResult[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return CANADIAN_REGIONS.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.capital.toLowerCase().includes(q) ||
        r.code.toLowerCase() === q
    ).map((r) => ({
      id: `hub-${r.code}`,
      displayName: `${r.capital}, ${r.name}, Canada`,
      shortName: `${r.capital}, ${r.code}`,
      provinceCode: r.code,
      coordinates: r.center,
      source: 'regional_hub',
    }));
  }
}

export const osmGeocodingService = new OsmNominatimGeocodingProvider();
