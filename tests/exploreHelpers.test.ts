import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXPLORE_CATEGORY_GROUPS,
  EXPLORE_CATEGORY_ORDER,
  filterAndSortExploreLocations,
  filterRegionsByQuery,
  getExplicitFilterCounts,
  getExploreCategoryCounts,
  getLocationDescription,
  getLocationFacilitySummary,
  getLocationPhone,
  getLocationPhotoUrl,
  getLocationProvenance,
  getSafeWebsiteUrl,
} from '../src/services/exploreHelpers';
import type { HighwayServiceLocation, ServiceCategory } from '../src/types/roadahead';

const ALL_CATEGORIES: ServiceCategory[] = [
  'fuel',
  'restaurant',
  'hotel',
  'rest_area',
  'washroom',
  'ev_charging',
  'truck_stop',
  'drinking_water',
  'shower',
  'picnic_site',
  'beach',
  'park',
  'viewpoint',
  'attraction',
  'campsite',
  'playground',
];

function makeLocation(overrides: Partial<HighwayServiceLocation> = {}): HighwayServiceLocation {
  return {
    id: 'loc-1',
    name: 'Test Stop',
    category: 'attraction',
    coordinates: { lat: 51.1784, lng: -115.5708 },
    provinceCode: 'AB',
    municipality: 'Banff',
    address: null,
    brand: null,
    operator: null,
    openingHours: null,
    phone: null,
    website: null,
    evDetails: null,
    highwayInfo: {
      exitNumber: null,
      highwayName: 'Trans-Canada Highway',
      highwayRef: '1',
      junctionName: null,
    },
    amenities: {
      washrooms: 'unavailable',
      fuel: 'unavailable',
      diesel: 'unavailable',
      evCharging: 'unavailable',
      truckParking: 'unavailable',
      food: 'unavailable',
      lodging: 'unavailable',
      open24Hours: 'unavailable',
      wheelchairAccessible: 'unavailable',
      wifi: 'unavailable',
    },
    verificationStatus: 'osm_regional_snapshot',
    sourceLabel: 'OpenStreetMap Regional Snapshot',
    snapshotDate: '2026-12-18',
    ...overrides,
  };
}

test('EXPLORE_CATEGORY_ORDER and groups cover all 16 supported categories exactly once', () => {
  assert.equal(EXPLORE_CATEGORY_ORDER.length, ALL_CATEGORIES.length);
  assert.deepEqual(new Set(EXPLORE_CATEGORY_ORDER), new Set(ALL_CATEGORIES));

  const groupedCategories = EXPLORE_CATEGORY_GROUPS.flatMap((g) => g.categories);
  assert.equal(groupedCategories.length, ALL_CATEGORIES.length);
  assert.deepEqual(new Set(groupedCategories), new Set(ALL_CATEGORIES));
});

test('getLocationProvenance distinguishes verified, official, OSM, cached, estimated, user-contributed, and unverified', () => {
  assert.equal(
    getLocationProvenance(makeLocation({ confidenceLabel: 'verified' })).kind,
    'verified'
  );
  assert.equal(
    getLocationProvenance(makeLocation({ confidenceLabel: 'official_source' })).kind,
    'official_source'
  );
  assert.equal(
    getLocationProvenance(makeLocation({ confidenceLabel: 'user_reported' })).kind,
    'user_reported'
  );
  assert.equal(
    getLocationProvenance(makeLocation({ confidenceLabel: 'estimated' })).kind,
    'estimated'
  );
  assert.equal(
    getLocationProvenance(makeLocation({ verificationStatus: 'sample_preview' })).kind,
    'unverified'
  );
  assert.equal(
    getLocationProvenance(makeLocation({ isCached: true, confidenceLabel: 'openstreetmap' })).kind,
    'cached'
  );
  assert.equal(
    getLocationProvenance(makeLocation({ verificationStatus: 'osm_regional_snapshot' })).kind,
    'osm_snapshot'
  );
  assert.equal(
    getLocationProvenance(makeLocation({ verificationStatus: 'osm_verified', isCached: false })).kind,
    'osm_live'
  );
});

test('getLocationPhotoUrl accepts real HTTPS URLs only and rejects unsafe or placeholder values', () => {
  assert.equal(getLocationPhotoUrl(makeLocation()), null);
  assert.equal(
    getLocationPhotoUrl(makeLocation({ osmTags: { image: 'https://upload.wikimedia.org/photo.jpg' } })),
    'https://upload.wikimedia.org/photo.jpg'
  );
  assert.equal(
    getLocationPhotoUrl(makeLocation({ osmTags: { image: 'http://example.com/photo.jpg' } })),
    null
  );
  assert.equal(
    getLocationPhotoUrl(makeLocation({ osmTags: { image: 'javascript:alert(1)' } })),
    null
  );
  assert.equal(
    getLocationPhotoUrl(makeLocation({ osmTags: { image: 'https://picsum.photos/400/300' } })),
    null
  );
  assert.equal(getLocationPhotoUrl(makeLocation({ osmTags: { image: 'not-a-url' } })), null);
});

test('getLocationDescription returns real OSM description only', () => {
  assert.equal(getLocationDescription(makeLocation()), null);
  assert.equal(getLocationDescription(makeLocation({ osmTags: { description: '   ' } })), null);
  assert.equal(
    getLocationDescription(
      makeLocation({ osmTags: { description: 'Overlooks Bow Valley.', 'description:en': 'Bow Valley lookout.' } })
    ),
    'Bow Valley lookout.'
  );
});

test('filterAndSortExploreLocations filters by category, group, text query, attributes, and sorts without GPS', () => {
  const sample: HighwayServiceLocation[] = [
    makeLocation({
      id: 'a',
      name: 'Moraine Lake Viewpoint',
      category: 'viewpoint',
      provinceCode: 'AB',
      accessType: 'public',
      feeStatus: 'free',
      osmTags: { description: 'Glacial lake panorama' },
      amenities: {
        ...makeLocation().amenities,
        wheelchairAccessible: 'available',
      },
    }),
    makeLocation({
      id: 'b',
      name: 'Cedar Creek Bakery',
      category: 'restaurant',
      provinceCode: 'BC',
      municipality: 'Revelstoke',
      osmTags: { cuisine: 'bakery' },
      amenities: {
        ...makeLocation().amenities,
        open24Hours: 'available',
      },
    }),
    makeLocation({
      id: 'c',
      name: 'Highway 401 Supercharger',
      category: 'ev_charging',
      provinceCode: 'ON',
      municipality: 'Kingston',
      highwayInfo: { exitNumber: '615', highwayName: 'Highway 401', highwayRef: '401', junctionName: null },
      feeStatus: 'paid',
    }),
  ];

  assert.equal(filterAndSortExploreLocations(sample, { category: 'beach' }).length, 0);
  assert.equal(filterAndSortExploreLocations(sample, { categoryGroup: 'scenic_outdoors' }).length, 1);
  assert.equal(filterAndSortExploreLocations(sample, { query: 'glacial' })[0]?.id, 'a');
  assert.equal(filterAndSortExploreLocations(sample, { query: 'bakery' })[0]?.id, 'b');
  assert.equal(filterAndSortExploreLocations(sample, { query: 'exit 615' })[0]?.id, 'c');
  assert.equal(filterAndSortExploreLocations(sample, { publicOnly: true, freeOnly: true })[0]?.id, 'a');
  assert.equal(filterAndSortExploreLocations(sample, { open24Only: true })[0]?.id, 'b');
  assert.equal(filterAndSortExploreLocations(sample, { wheelchairOnly: true })[0]?.id, 'a');
  assert.equal(filterAndSortExploreLocations(sample, { regionCode: 'ON' })[0]?.id, 'c');

  const byName = filterAndSortExploreLocations(sample, { sortBy: 'name' });
  assert.deepEqual(
    byName.map((x) => x.id),
    ['b', 'c', 'a']
  );

  // Featured surfaces richer real metadata cleanly without inventing ratings
  const featured = filterAndSortExploreLocations(sample, { sortBy: 'featured' });
  assert.equal(featured[0]?.id, 'a');
});

test('getExploreCategoryCounts and getLocationFacilitySummary only report available facts', () => {
  const loc = makeLocation({
    category: 'rest_area',
    amenities: {
      washrooms: 'available',
      drinkingWater: 'available',
      showers: 'not_available',
      picnicTables: 'available',
      parking: 'unavailable',
      fuel: 'unavailable',
      diesel: 'unavailable',
      evCharging: 'unavailable',
      truckParking: 'unavailable',
      food: 'unavailable',
      lodging: 'unavailable',
      open24Hours: 'available',
      wheelchairAccessible: 'unavailable',
      wifi: 'unavailable',
    },
  });

  const facilities = getLocationFacilitySummary(loc);
  assert.deepEqual(facilities, ['Washrooms', 'Drinking water', 'Picnic tables', 'Open 24/7']);

  const counts = getExploreCategoryCounts([
    loc,
    makeLocation({ id: 'x', category: 'attraction' }),
    makeLocation({ id: 'y', category: 'restaurant' }),
  ]);
  assert.equal(counts.all, 3);
  assert.equal(counts.byGroup.scenic_outdoors, 1);
  assert.equal(counts.byGroup.food_stays, 1);
  assert.equal(counts.byGroup.essentials, 1);
  assert.equal(counts.byCategory.rest_area, 1);
});

test('strict region and attribute filters never treat unknown or null values as true', () => {
  const records: HighwayServiceLocation[] = [
    makeLocation({
      id: 'explicit-all',
      provinceCode: 'BC',
      accessType: 'public',
      feeStatus: 'free',
      amenities: {
        ...makeLocation().amenities,
        open24Hours: 'available',
        wheelchairAccessible: 'available',
      },
    }),
    makeLocation({
      id: 'unknown-all',
      provinceCode: null,
      accessType: 'unknown',
      feeStatus: 'unknown',
      amenities: {
        ...makeLocation().amenities,
        open24Hours: 'unavailable',
        wheelchairAccessible: 'unavailable',
      },
    }),
    makeLocation({
      id: 'negative-all',
      provinceCode: 'BC',
      accessType: 'private',
      feeStatus: 'paid',
      amenities: {
        ...makeLocation().amenities,
        open24Hours: 'not_available',
        wheelchairAccessible: 'not_available',
      },
    }),
    makeLocation({
      id: 'restricted-customers',
      provinceCode: 'BC',
      accessType: 'customers',
      feeStatus: undefined,
    }),
  ];

  // Explicit region filter must NOT include provinceCode: null
  const bcOnly = filterAndSortExploreLocations(records, { regionCode: 'BC' });
  assert.deepEqual(
    bcOnly.map((r) => r.id),
    ['explicit-all', 'negative-all', 'restricted-customers']
  );

  // Each attribute filter must return ONLY explicit positive tags
  assert.deepEqual(
    filterAndSortExploreLocations(records, { publicOnly: true }).map((r) => r.id),
    ['explicit-all']
  );
  assert.deepEqual(
    filterAndSortExploreLocations(records, { freeOnly: true }).map((r) => r.id),
    ['explicit-all']
  );
  assert.deepEqual(
    filterAndSortExploreLocations(records, { open24Only: true }).map((r) => r.id),
    ['explicit-all']
  );
  assert.deepEqual(
    filterAndSortExploreLocations(records, { wheelchairOnly: true }).map((r) => r.id),
    ['explicit-all']
  );

  assert.deepEqual(getExplicitFilterCounts(records), {
    publicOnly: 1,
    freeOnly: 1,
    open24Only: 1,
    wheelchairOnly: 1,
  });
});

test('OSM-derived records are explicitly distinguished from independently verified sources', () => {
  const osmSnap = getLocationProvenance(
    makeLocation({ verificationStatus: 'osm_regional_snapshot', snapshotDate: '2026-12-18' })
  );
  assert.equal(osmSnap.isVerifiedSource, false);
  assert.match(osmSnap.label, /OSM-derived/i);
  assert.match(osmSnap.detail, /not independently verified/i);

  const osmLive = getLocationProvenance(
    makeLocation({ verificationStatus: 'osm_verified', isCached: false })
  );
  assert.equal(osmLive.isVerifiedSource, false);
  assert.match(osmLive.label, /OSM-derived/i);

  const verified = getLocationProvenance(makeLocation({ confidenceLabel: 'verified' }));
  assert.equal(verified.isVerifiedSource, true);

  const official = getLocationProvenance(makeLocation({ confidenceLabel: 'official_source' }));
  assert.equal(official.isVerifiedSource, true);
});

test('getSafeWebsiteUrl and getLocationPhone validate real contact tags safely', () => {
  assert.equal(getSafeWebsiteUrl(makeLocation()), null);
  assert.equal(
    getSafeWebsiteUrl(makeLocation({ website: 'https://parks.canada.ca/banff' })),
    'https://parks.canada.ca/banff'
  );
  assert.equal(
    getSafeWebsiteUrl(makeLocation({ osmTags: { 'contact:website': 'http://example.ca/info' } })),
    'http://example.ca/info'
  );
  assert.equal(getSafeWebsiteUrl(makeLocation({ website: 'javascript:alert(1)' })), null);
  assert.equal(getSafeWebsiteUrl(makeLocation({ osmTags: { website: 'not-a-url' } })), null);

  assert.equal(getLocationPhone(makeLocation()), null);
  assert.equal(
    getLocationPhone(makeLocation({ osmTags: { 'contact:phone': '+1 403-555-0199' } })),
    '+1 403-555-0199'
  );
});

test('filterRegionsByQuery matches code, name, capital, city hub, and primary highway', () => {
  const sampleRegions = [
    {
      code: 'AB',
      name: 'Alberta',
      capital: 'Edmonton',
      majorHubs: ['Calgary', 'Banff', 'Jasper'],
      primaryHighways: ['Highway 1', 'QEII'],
    },
    {
      code: 'NS',
      name: 'Nova Scotia',
      capital: 'Halifax',
      majorHubs: ['Sydney', 'Truro'],
      primaryHighways: ['Highway 104'],
    },
  ];

  assert.equal(filterRegionsByQuery(sampleRegions, '').length, 2);
  assert.deepEqual(
    filterRegionsByQuery(sampleRegions, 'banff').map((r) => r.code),
    ['AB']
  );
  assert.deepEqual(
    filterRegionsByQuery(sampleRegions, 'halifax').map((r) => r.code),
    ['NS']
  );
  assert.deepEqual(
    filterRegionsByQuery(sampleRegions, 'qeii').map((r) => r.code),
    ['AB']
  );
  assert.equal(filterRegionsByQuery(sampleRegions, 'yukon').length, 0);
});
