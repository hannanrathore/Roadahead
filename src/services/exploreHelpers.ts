import type {
  DataVerificationLabel,
  HighwayServiceLocation,
  ProvinceTerritoryCode,
  ServiceCategory,
} from '../types/roadahead';

export type ExploreCategoryGroup = 'scenic_outdoors' | 'food_stays' | 'essentials';

export interface ExploreCategoryGroupMeta {
  id: ExploreCategoryGroup;
  label: string;
  description: string;
  categories: ServiceCategory[];
}

export const EXPLORE_CATEGORY_GROUPS: ExploreCategoryGroupMeta[] = [
  {
    id: 'scenic_outdoors',
    label: 'Scenic & Outdoors',
    description: 'Attractions, viewpoints, beaches, parks, campsites, picnic sites, and playgrounds',
    categories: [
      'attraction',
      'viewpoint',
      'beach',
      'park',
      'campsite',
      'picnic_site',
      'playground',
    ],
  },
  {
    id: 'food_stays',
    label: 'Food & Stays',
    description: 'Restaurants, cafes, hotels, and motels',
    categories: ['restaurant', 'hotel'],
  },
  {
    id: 'essentials',
    label: 'Road Essentials',
    description: 'Fuel, EV charging, rest areas, washrooms, drinking water, showers, and truck stops',
    categories: [
      'fuel',
      'ev_charging',
      'rest_area',
      'washroom',
      'drinking_water',
      'shower',
      'truck_stop',
    ],
  },
];

/** All 16 supported categories in discovery-first order. */
export const EXPLORE_CATEGORY_ORDER: ServiceCategory[] = [
  'attraction',
  'viewpoint',
  'beach',
  'park',
  'campsite',
  'picnic_site',
  'playground',
  'restaurant',
  'hotel',
  'fuel',
  'ev_charging',
  'rest_area',
  'washroom',
  'drinking_water',
  'shower',
  'truck_stop',
];

export const EXPLORE_CATEGORY_LABELS: Record<ServiceCategory, string> = {
  attraction: 'Attractions',
  viewpoint: 'Viewpoints',
  beach: 'Beaches',
  park: 'Parks',
  campsite: 'Campsites',
  picnic_site: 'Picnic Sites',
  playground: 'Playgrounds',
  restaurant: 'Restaurants',
  hotel: 'Accommodation',
  fuel: 'Fuel',
  ev_charging: 'EV Charging',
  rest_area: 'Rest Areas',
  washroom: 'Washrooms',
  drinking_water: 'Drinking Water',
  shower: 'Showers',
  truck_stop: 'Truck Stops',
};

const GROUP_CATEGORY_SETS: Record<ExploreCategoryGroup, Set<ServiceCategory>> = {
  scenic_outdoors: new Set(EXPLORE_CATEGORY_GROUPS[0].categories),
  food_stays: new Set(EXPLORE_CATEGORY_GROUPS[1].categories),
  essentials: new Set(EXPLORE_CATEGORY_GROUPS[2].categories),
};

export type ProvenanceKind =
  | 'verified'
  | 'official_source'
  | 'osm_live'
  | 'osm_snapshot'
  | 'cached'
  | 'estimated'
  | 'user_reported'
  | 'unverified';

export interface LocationProvenanceInfo {
  kind: ProvenanceKind;
  shortLabel: string;
  label: string;
  detail: string;
  tone: 'emerald' | 'sky' | 'amber' | 'slate';
  isVerifiedSource: boolean;
}

const CONFIDENCE_LABEL_MAP: Record<
  DataVerificationLabel,
  (loc: HighwayServiceLocation) => LocationProvenanceInfo
> = {
  verified: (loc) => ({
    kind: 'verified',
    shortLabel: 'Verified',
    label: `Verified${loc.dataProvider ? ` · ${loc.dataProvider}` : ''}`,
    detail:
      'Confirmed against a verified data source. Fields marked Unavailable are omitted rather than guessed.',
    tone: 'emerald',
    isVerifiedSource: true,
  }),
  official_source: (loc) => ({
    kind: 'official_source',
    shortLabel: 'Official source',
    label: `Official source${loc.dataProvider ? ` · ${loc.dataProvider}` : ''}`,
    detail:
      'Supplied by an official public source. Check signage or provider hours before visiting.',
    tone: 'emerald',
    isVerifiedSource: true,
  }),
  user_reported: (loc) => ({
    kind: 'user_reported',
    shortLabel: 'User-contributed',
    label: `User-contributed${loc.lastUpdatedAt ? ` · ${loc.lastUpdatedAt.slice(0, 10)}` : ''}`,
    detail:
      'Submitted by travellers and not independently verified. Confirm details on arrival.',
    tone: 'amber',
    isVerifiedSource: false,
  }),
  estimated: () => ({
    kind: 'estimated',
    shortLabel: 'Estimated',
    label: 'Estimated',
    detail:
      'Includes estimated or derived attributes that are not directly confirmed in source records.',
    tone: 'amber',
    isVerifiedSource: false,
  }),
  cached: (loc) => ({
    kind: 'cached',
    shortLabel: 'Cached · OSM',
    label: `Cached · OpenStreetMap${loc.snapshotDate ? ` (${loc.snapshotDate})` : ''}`,
    detail:
      'Loaded from recent local query cache and may not reflect real-time changes. Fields marked Unavailable are never guessed.',
    tone: 'sky',
    isVerifiedSource: false,
  }),
  openstreetmap: (loc) => buildOsmProvenance(loc),
  unverified: () => ({
    kind: 'unverified',
    shortLabel: 'Unverified',
    label: 'Unverified · Sample preview',
    detail: 'Temporary preview record. Not a verified real-world location.',
    tone: 'amber',
    isVerifiedSource: false,
  }),
};

function buildOsmProvenance(loc: HighwayServiceLocation): LocationProvenanceInfo {
  if (loc.isCached) {
    return CONFIDENCE_LABEL_MAP.cached(loc);
  }
  if (loc.verificationStatus === 'osm_regional_snapshot') {
    const snap = loc.snapshotDate ? ` · ${loc.snapshotDate}` : '';
    return {
      kind: 'osm_snapshot',
      shortLabel: `OSM-derived${snap}`,
      label: `OSM-derived snapshot${loc.snapshotDate ? ` · ${loc.snapshotDate}` : ''}`,
      detail: `Community-mapped data from an OpenStreetMap regional snapshot (ODbL 1.0)${
        loc.snapshotDate ? `, captured ${loc.snapshotDate}` : ''
      }. Not independently verified. Fields marked Unavailable are absent from source tags and are never invented.`,
      tone: 'sky',
      isVerifiedSource: false,
    };
  }
  return {
    kind: 'osm_live',
    shortLabel: 'OSM-derived · Live',
    label: 'OSM-derived · Live query',
    detail:
      'Fetched live from OpenStreetMap (ODbL 1.0). Community-mapped and not independently verified. Fields marked Unavailable are absent from source tags and are never guessed.',
    tone: 'emerald',
    isVerifiedSource: false,
  };
}

export function getLocationProvenance(loc: HighwayServiceLocation): LocationProvenanceInfo {
  if (loc.verificationStatus === 'sample_preview') {
    return CONFIDENCE_LABEL_MAP.unverified(loc);
  }
  if (loc.confidenceLabel && loc.confidenceLabel in CONFIDENCE_LABEL_MAP) {
    if (loc.confidenceLabel === 'openstreetmap' && loc.isCached) {
      return CONFIDENCE_LABEL_MAP.cached(loc);
    }
    return CONFIDENCE_LABEL_MAP[loc.confidenceLabel](loc);
  }
  return buildOsmProvenance(loc);
}

/** Extracts a real description from OpenStreetMap tags when present; never fabricates copy. */
export function getLocationDescription(loc: HighwayServiceLocation): string | null {
  const tags = loc.osmTags;
  if (!tags) return null;
  const raw = tags['description:en'] ?? tags.description ?? tags['description:fr'] ?? null;
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

const DISALLOWED_IMAGE_HOSTS = new Set([
  'via.placeholder.com',
  'placehold.it',
  'picsum.photos',
  'source.unsplash.com',
]);

/** Returns a real HTTPS photo URL only if explicitly tagged on the record; never invents photos. */
export function getLocationPhotoUrl(loc: HighwayServiceLocation): string | null {
  const candidate = loc.osmTags?.image;
  if (!candidate || typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed.toLowerCase().startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (DISALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Returns a safe http(s) website URL only when explicitly present on the record. */
export function getSafeWebsiteUrl(loc: HighwayServiceLocation): string | null {
  const candidate = loc.website ?? loc.osmTags?.website ?? loc.osmTags?.['contact:website'] ?? null;
  if (!candidate || typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function getLocationPhone(loc: HighwayServiceLocation): string | null {
  const raw = loc.phone ?? loc.osmTags?.phone ?? loc.osmTags?.['contact:phone'] ?? null;
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getSubcategoryLabel(subcategory: string | null | undefined): string | null {
  if (!subcategory) return null;
  switch (subcategory) {
    case 'caravan_site':
      return 'RV / Caravan';
    case 'picnic_table':
      return 'Picnic Table';
    case 'picnic_shelter':
      return 'Picnic Shelter';
    case 'nature_reserve':
      return 'Nature Reserve';
    case 'national_park':
      return 'National Park';
    case 'beach_resort':
      return 'Beach Resort';
    case 'water_tap':
      return 'Water Tap';
    default:
      return subcategory
        .split('_')
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
  }
}

export function getLocationFacilitySummary(loc: HighwayServiceLocation): string[] {
  const list: string[] = [];
  if (loc.amenities.washrooms === 'available' && loc.category !== 'washroom') {
    list.push('Washrooms');
  }
  if (loc.amenities.drinkingWater === 'available' && loc.category !== 'drinking_water') {
    list.push('Drinking water');
  }
  if (loc.amenities.showers === 'available' && loc.category !== 'shower') {
    list.push('Showers');
  }
  if (loc.amenities.picnicTables === 'available' && loc.category !== 'picnic_site') {
    list.push('Picnic tables');
  }
  if (loc.amenities.parking === 'available') {
    list.push('Parking');
  }
  if (loc.amenities.evCharging === 'available' && loc.category !== 'ev_charging') {
    list.push('EV charging');
  }
  if (loc.amenities.diesel === 'available') {
    list.push('Diesel');
  }
  if (loc.amenities.truckParking === 'available' && loc.category !== 'truck_stop') {
    list.push('Truck parking');
  }
  if (loc.amenities.food === 'available' && loc.category !== 'restaurant') {
    list.push('Food');
  }
  if (loc.amenities.lodging === 'available' && loc.category !== 'hotel') {
    list.push('Lodging');
  }
  if (loc.amenities.open24Hours === 'available') {
    list.push('Open 24/7');
  }
  if (loc.amenities.wheelchairAccessible === 'available') {
    list.push('Wheelchair access');
  }
  if (loc.amenities.wifi === 'available') {
    list.push('Wi-Fi');
  }
  return list;
}

export interface ExploreFilterOptions {
  category?: ServiceCategory | 'all';
  categoryGroup?: ExploreCategoryGroup | 'all';
  regionCode?: ProvinceTerritoryCode | null;
  query?: string;
  publicOnly?: boolean;
  freeOnly?: boolean;
  open24Only?: boolean;
  wheelchairOnly?: boolean;
  sortBy?: 'featured' | 'name' | 'distance';
}

function getMetadataRichnessScore(loc: HighwayServiceLocation): number {
  let score = 0;
  if (getLocationPhotoUrl(loc)) score += 3;
  if (getLocationDescription(loc)) score += 3;
  if (loc.openingHours) score += 1;
  if (loc.municipality) score += 1;
  if (loc.highwayInfo.highwayRef || loc.highwayInfo.exitNumber) score += 1;
  if (loc.osmTags?.website || loc.website) score += 1;
  if (GROUP_CATEGORY_SETS.scenic_outdoors.has(loc.category)) score += 1;
  return score;
}

export function filterAndSortExploreLocations(
  locations: HighwayServiceLocation[],
  options: ExploreFilterOptions = {}
): HighwayServiceLocation[] {
  const {
    category = 'all',
    categoryGroup = 'all',
    regionCode = null,
    query = '',
    publicOnly = false,
    freeOnly = false,
    open24Only = false,
    wheelchairOnly = false,
    sortBy = 'featured',
  } = options;

  const trimmedQuery = query.trim().toLowerCase();

  const filtered = locations.filter((loc) => {
    // Unknown (null) province ownership must never match an explicit region filter
    if (regionCode && loc.provinceCode !== regionCode) {
      return false;
    }
    if (category !== 'all' && loc.category !== category) {
      return false;
    }
    if (categoryGroup !== 'all' && !GROUP_CATEGORY_SETS[categoryGroup].has(loc.category)) {
      return false;
    }
    if (publicOnly && loc.accessType !== 'public') {
      return false;
    }
    if (freeOnly && loc.feeStatus !== 'free') {
      return false;
    }
    if (open24Only && loc.amenities.open24Hours !== 'available') {
      return false;
    }
    if (wheelchairOnly && loc.amenities.wheelchairAccessible !== 'available') {
      return false;
    }
    if (trimmedQuery.length > 0) {
      const description = getLocationDescription(loc);
      const haystack = [
        loc.name,
        loc.brand,
        loc.operator,
        loc.municipality,
        loc.address,
        loc.highwayInfo.highwayRef,
        loc.highwayInfo.highwayName,
        loc.highwayInfo.exitNumber ? `exit ${loc.highwayInfo.exitNumber}` : null,
        EXPLORE_CATEGORY_LABELS[loc.category],
        getSubcategoryLabel(loc.subcategory),
        description,
        loc.osmTags?.cuisine,
        loc.osmTags?.tourism,
        loc.osmTags?.historic,
        loc.provinceCode,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      if (!haystack.includes(trimmedQuery)) {
        return false;
      }
    }
    return true;
  });

  const sorted = [...filtered];
  if (sortBy === 'name') {
    sorted.sort((a, b) => a.name.localeCompare(b.name, 'en-CA'));
  } else if (sortBy === 'distance') {
    sorted.sort(
      (a, b) =>
        (a.distanceFromReferenceKm ?? Number.POSITIVE_INFINITY) -
        (b.distanceFromReferenceKm ?? Number.POSITIVE_INFINITY)
    );
  } else {
    sorted.sort((a, b) => {
      const diff = getMetadataRichnessScore(b) - getMetadataRichnessScore(a);
      if (diff !== 0) return diff;
      const distA = a.distanceFromReferenceKm ?? Number.POSITIVE_INFINITY;
      const distB = b.distanceFromReferenceKm ?? Number.POSITIVE_INFINITY;
      if (distA !== distB) return distA - distB;
      return a.name.localeCompare(b.name, 'en-CA');
    });
  }

  return sorted;
}

export function getExploreCategoryCounts(locations: HighwayServiceLocation[]): {
  all: number;
  byCategory: Partial<Record<ServiceCategory, number>>;
  byGroup: Record<ExploreCategoryGroup, number>;
} {
  const byCategory: Partial<Record<ServiceCategory, number>> = {};
  const byGroup: Record<ExploreCategoryGroup, number> = {
    scenic_outdoors: 0,
    food_stays: 0,
    essentials: 0,
  };

  for (const loc of locations) {
    byCategory[loc.category] = (byCategory[loc.category] ?? 0) + 1;
    for (const group of EXPLORE_CATEGORY_GROUPS) {
      if (GROUP_CATEGORY_SETS[group.id].has(loc.category)) {
        byGroup[group.id] += 1;
        break;
      }
    }
  }

  return {
    all: locations.length,
    byCategory,
    byGroup,
  };
}

/** Counts only records with explicit supporting tags; unknown values are never counted as true. */
export function getExplicitFilterCounts(locations: HighwayServiceLocation[]): {
  publicOnly: number;
  freeOnly: number;
  open24Only: number;
  wheelchairOnly: number;
} {
  let publicOnly = 0;
  let freeOnly = 0;
  let open24Only = 0;
  let wheelchairOnly = 0;

  for (const loc of locations) {
    if (loc.accessType === 'public') publicOnly += 1;
    if (loc.feeStatus === 'free') freeOnly += 1;
    if (loc.amenities.open24Hours === 'available') open24Only += 1;
    if (loc.amenities.wheelchairAccessible === 'available') wheelchairOnly += 1;
  }

  return { publicOnly, freeOnly, open24Only, wheelchairOnly };
}

export function filterRegionsByQuery<
  T extends {
    code: string;
    name: string;
    capital: string;
    majorHubs: string[];
    primaryHighways: string[];
  },
>(regions: T[], query: string): T[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return regions;
  return regions.filter((region) => {
    const haystack = [
      region.code,
      region.name,
      region.capital,
      ...region.majorHubs,
      ...region.primaryHighways,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(trimmed);
  });
}

export const MAP_MARKER_DISPLAY_LIMIT = 250;
