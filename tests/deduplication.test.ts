import test from 'node:test';
import assert from 'node:assert/strict';
import { deduplicateConservativeLocations } from '../src/services/stopDeduplication.ts';
import type { AmenityBreakdown, HighwayServiceLocation, ServiceCategory } from '../src/types/roadahead.ts';

const EMPTY_AMENITIES: AmenityBreakdown = {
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
};

function makeLoc(overrides: Partial<HighwayServiceLocation> & { id: string; category: ServiceCategory }): HighwayServiceLocation {
  return {
    name: 'Test Service',
    coordinates: { lat: 44.0, lng: -78.0 },
    provinceCode: 'ON',
    municipality: 'Port Hope',
    address: null,
    brand: null,
    operator: null,
    openingHours: null,
    phone: null,
    website: null,
    evDetails: null,
    highwayInfo: {
      exitNumber: null,
      highwayName: null,
      highwayRef: null,
      junctionName: null,
    },
    amenities: { ...EMPTY_AMENITIES },
    verificationStatus: 'osm_regional_snapshot',
    sourceLabel: 'Regional OSM Snapshot',
    osmElementType: 'node',
    osmElementId: 1000,
    osmElementUrl: 'https://www.openstreetmap.org/node/1000',
    direction: null,
    osmTags: { name: overrides.name ?? 'Test Service' },
    rawTagsCount: 2,
    ...overrides,
  };
}

test('P0.4: Merges node + way duplicates of same name & category and preserves ODbL provenance', () => {
  const nodeRec = makeLoc({
    id: 'osm-node-101',
    osmElementType: 'node',
    osmElementId: 101,
    osmElementUrl: 'https://www.openstreetmap.org/node/101',
    category: 'fuel',
    name: 'Pioneer',
    coordinates: { lat: 44.1234, lng: -78.1234 },
    openingHours: null,
    osmTags: { amenity: 'fuel', name: 'Pioneer', 'addr:street': 'County Road 2' },
  });

  const wayRec = makeLoc({
    id: 'osm-way-202',
    osmElementType: 'way',
    osmElementId: 202,
    osmElementUrl: 'https://www.openstreetmap.org/way/202',
    category: 'fuel',
    name: 'Pioneer',
    coordinates: { lat: 44.12355, lng: -78.12345 }, // ~17 m offset
    openingHours: '24/7',
    amenities: { ...EMPTY_AMENITIES, fuel: 'available', washrooms: 'available', open24Hours: 'available' },
    osmTags: { amenity: 'fuel', name: 'Pioneer', opening_hours: '24/7', toilets: 'yes', 'addr:street': 'County Road 2' },
    rawTagsCount: 5,
  });

  const resultFwd = deduplicateConservativeLocations([nodeRec, wayRec]);
  const resultRev = deduplicateConservativeLocations([wayRec, nodeRec]);

  assert.equal(resultFwd.mergedCount, 1);
  assert.equal(resultFwd.locations.length, 1);
  assert.deepEqual(resultFwd.locations[0].mergedSourceIds, ['osm-node-101', 'osm-way-202']);
  assert.equal(resultFwd.locations[0].mergedRecords?.length, 2);
  assert.equal(resultFwd.locations[0].openingHours, '24/7');

  // Order independence check
  assert.equal(resultRev.mergedCount, 1);
  assert.equal(resultRev.locations[0].id, resultFwd.locations[0].id);
  assert.deepEqual(resultRev.locations[0].mergedSourceIds, resultFwd.locations[0].mergedSourceIds);
});

test('P0.4: Preserves unnamed or generic fallback OSM records', () => {
  const wash1 = makeLoc({
    id: 'osm-node-1',
    category: 'washroom',
    name: 'Public Washroom',
    coordinates: { lat: 44.0, lng: -78.0 },
    osmTags: { amenity: 'toilets' },
  });
  const wash2 = makeLoc({
    id: 'osm-way-2',
    osmElementType: 'way',
    category: 'washroom',
    name: 'Public Washroom',
    coordinates: { lat: 44.0001, lng: -78.0001 }, // 13 m apart
    osmTags: { amenity: 'toilets', building: 'yes' },
  });

  const res = deduplicateConservativeLocations([wash1, wash2]);
  assert.equal(res.mergedCount, 0);
  assert.equal(res.locations.length, 2);
});

test('P0.4: Preserves opposite-direction and opposing carriageway highway stops', () => {
  const north = makeLoc({
    id: 'osm-node-n',
    category: 'rest_area',
    name: 'ONroute Cambridge North',
    coordinates: { lat: 43.412, lng: -80.24 },
    direction: 'east',
    osmTags: { highway: 'services', name: 'ONroute Cambridge North', direction: 'east' },
  });
  const south = makeLoc({
    id: 'osm-node-s',
    category: 'rest_area',
    name: 'ONroute Cambridge South',
    coordinates: { lat: 43.4122, lng: -80.24 },
    direction: 'west',
    osmTags: { highway: 'services', name: 'ONroute Cambridge South', direction: 'west' },
  });

  const sameNameOppositeDirA = makeLoc({
    id: 'osm-node-oppa',
    category: 'rest_area',
    name: 'Hwy 401 Rest Stop',
    coordinates: { lat: 44.0, lng: -78.0 },
    direction: 'eastbound',
    osmTags: { highway: 'rest_area', name: 'Hwy 401 Rest Stop', direction: 'eastbound' },
  });
  const sameNameOppositeDirB = makeLoc({
    id: 'osm-way-oppb',
    osmElementType: 'way',
    category: 'rest_area',
    name: 'Hwy 401 Rest Stop',
    coordinates: { lat: 44.0002, lng: -78.0001 },
    direction: 'westbound',
    osmTags: { highway: 'rest_area', name: 'Hwy 401 Rest Stop', direction: 'westbound' },
  });

  const res = deduplicateConservativeLocations([north, south, sameNameOppositeDirA, sameNameOppositeDirB]);
  assert.equal(res.mergedCount, 0);
  assert.equal(res.locations.length, 4);
});

test('P0.4: Preserves distinct EV charger pedestals sitting metres apart', () => {
  const ev1 = makeLoc({
    id: 'osm-node-ev1',
    category: 'ev_charging',
    name: 'FLO Fast Charger',
    operator: 'FLO',
    coordinates: { lat: 45.4, lng: -75.7 },
    evDetails: { connectorTypes: ['CCS'], capacity: '1', maxOutputKw: '50' },
    osmTags: { amenity: 'charging_station', name: 'FLO Fast Charger', operator: 'FLO' },
  });
  const ev2 = makeLoc({
    id: 'osm-node-ev2',
    category: 'ev_charging',
    name: 'FLO Fast Charger',
    operator: 'FLO',
    coordinates: { lat: 45.40004, lng: -75.70002 }, // 5 m apart (separate stalls)
    evDetails: { connectorTypes: ['CCS'], capacity: '1', maxOutputKw: '50' },
    osmTags: { amenity: 'charging_station', name: 'FLO Fast Charger', operator: 'FLO' },
  });

  const res = deduplicateConservativeLocations([ev1, ev2]);
  assert.equal(res.mergedCount, 0);
  assert.equal(res.locations.length, 2);
});

test('P0.4: Preserves same-brand locations with different street addresses', () => {
  const th1 = makeLoc({
    id: 'osm-node-th1',
    category: 'restaurant',
    name: 'Tim Hortons',
    coordinates: { lat: 43.6, lng: -79.6 },
    osmTags: { amenity: 'fast_food', name: 'Tim Hortons', 'addr:street': 'Plantation Place' },
  });
  const th2 = makeLoc({
    id: 'osm-way-th2',
    osmElementType: 'way',
    category: 'restaurant',
    name: 'Tim Hortons',
    coordinates: { lat: 43.6006, lng: -79.6002 }, // ~70 m across road
    osmTags: { amenity: 'fast_food', name: 'Tim Hortons', 'addr:street': 'Eglinton Avenue West' },
  });

  const res = deduplicateConservativeLocations([th1, th2]);
  assert.equal(res.mergedCount, 0);
  assert.equal(res.locations.length, 2);
});
