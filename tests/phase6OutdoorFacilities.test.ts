import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyOsmTags,
  extractAccessInfo,
  extractFeeInfo,
  extractSeasonalInfo,
  OsmRegionNormalizer,
} from '../pipelines/src/normalizeOsm.ts';
import { deduplicateConservativeLocations } from '../src/services/stopDeduplication.ts';
import { applyRouteIntelligenceToStops, selectNextRelevantStop } from '../src/services/routeIntelligence.ts';
import type { RouteData } from '../src/types/roadahead.ts';

test('Phase 6: Classifies all practical & outdoor OSM tagging conventions without overriding core highway categories', () => {
  // Existing core priorities preserved
  assert.equal(classifyOsmTags({ highway: 'rest_area', tourism: 'picnic_site' }), 'rest_area');
  assert.equal(classifyOsmTags({ amenity: 'toilets', tourism: 'attraction' }), 'washroom');
  assert.equal(classifyOsmTags({ amenity: 'fuel', tourism: 'viewpoint' }), 'fuel');

  // Drinking water variants (bare non-potable tap excluded)
  assert.equal(classifyOsmTags({ amenity: 'drinking_water' }), 'drinking_water');
  assert.equal(classifyOsmTags({ man_made: 'water_tap', drinking_water: 'yes' }), 'drinking_water');
  assert.equal(classifyOsmTags({ man_made: 'water_tap', drinking_water: 'no' }), null);

  // Showers & picnic variants
  assert.equal(classifyOsmTags({ amenity: 'shower' }), 'shower');
  assert.equal(classifyOsmTags({ tourism: 'picnic_site' }), 'picnic_site');
  assert.equal(classifyOsmTags({ amenity: 'shelter', shelter_type: 'picnic_shelter' }), 'picnic_site');
  assert.equal(classifyOsmTags({ leisure: 'picnic_table' }), 'picnic_site');
  assert.equal(classifyOsmTags({ amenity: 'shelter', shelter_type: 'public_transport' }), null);

  // Outdoor & scenic stops (specific tags win over park)
  assert.equal(classifyOsmTags({ natural: 'beach' }), 'beach');
  assert.equal(classifyOsmTags({ leisure: 'beach_resort' }), 'beach');
  assert.equal(
    classifyOsmTags({
      natural: 'beach',
      fixme: 'could be dunes or raised_beach',
      source: 'NRCan-CanVec-10.0',
    }),
    null
  );
  assert.equal(
    classifyOsmTags({
      natural: 'beach',
      name: 'White Beach',
      fixme: 'could be dunes or raised_beach',
      source: 'NRCan-CanVec-7.0',
    }),
    'beach'
  );
  assert.equal(classifyOsmTags({ leisure: 'park' }), 'park');
  assert.equal(classifyOsmTags({ leisure: 'nature_reserve' }), 'park');
  assert.equal(classifyOsmTags({ boundary: 'national_park' }), 'park');
  assert.equal(classifyOsmTags({ tourism: 'viewpoint' }), 'viewpoint');
  assert.equal(classifyOsmTags({ tourism: 'viewpoint', leisure: 'park' }), 'viewpoint');
  assert.equal(classifyOsmTags({ tourism: 'attraction' }), 'attraction');
  assert.equal(classifyOsmTags({ tourism: 'camp_site' }), 'campsite');
  assert.equal(classifyOsmTags({ tourism: 'caravan_site' }), 'campsite');
  assert.equal(classifyOsmTags({ leisure: 'playground' }), 'playground');
});

test('Phase 6: Preserves honest access, fee, seasonal, and confirmed vs inferred attributes', () => {
  assert.deepEqual(extractAccessInfo({ access: 'yes' }), { accessType: 'public', accessRaw: 'yes' });
  assert.deepEqual(extractAccessInfo({ access: 'customers' }), { accessType: 'customers', accessRaw: 'customers' });
  assert.deepEqual(extractAccessInfo({ access: 'private' }), { accessType: 'private', accessRaw: 'private' });
  assert.deepEqual(extractAccessInfo({ access: 'military' }), { accessType: 'restricted', accessRaw: 'military' });
  assert.deepEqual(extractAccessInfo({}), { accessType: 'unknown', accessRaw: null });

  assert.deepEqual(extractFeeInfo({ fee: 'no' }), { feeStatus: 'free', feeRaw: 'no' });
  assert.deepEqual(extractFeeInfo({ fee: 'yes', charge: '10 CAD' }), { feeStatus: 'paid', feeRaw: 'yes' });
  assert.deepEqual(extractFeeInfo({ charge: '25 CAD' }), { feeStatus: 'paid', feeRaw: '25 CAD' });
  assert.deepEqual(extractFeeInfo({}), { feeStatus: 'unknown', feeRaw: null });

  assert.deepEqual(extractSeasonalInfo({ seasonal: 'summer' }), { seasonalStatus: 'seasonal', seasonalRaw: 'summer' });
  assert.deepEqual(extractSeasonalInfo({ opening_hours: 'May-Oct 08:00-20:00' }), { seasonalStatus: 'seasonal', seasonalRaw: 'May-Oct 08:00-20:00' });
  assert.deepEqual(extractSeasonalInfo({ opening_hours: '24/7' }), { seasonalStatus: 'year_round', seasonalRaw: '24/7' });
  assert.deepEqual(extractSeasonalInfo({}), { seasonalStatus: 'unknown', seasonalRaw: null });

  const normalizer = new OsmRegionNormalizer({
    regionCode: 'BC',
    datasetVersion: '2026.12.18-bc',
    snapshotDate: '2026-12-18',
    osmSnapshotTimestamp: '2026-12-18T00:00:00Z',
  });

  // Bare water tap without drinking_water=yes must NOT claim confirmed potable water
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/100',
    geometry: { type: 'Point', coordinates: [-123.1, 49.2] },
    properties: { '@type': 'node', '@id': 100, man_made: 'water_tap' },
  } as never);

  // Private washroom must remain flagged private
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/101',
    geometry: { type: 'Point', coordinates: [-123.11, 49.21] },
    properties: { '@type': 'node', '@id': 101, amenity: 'toilets', access: 'private', fee: 'no' },
  } as never);

  // Seasonal paid campsite with confirmed showers & drinking water
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'way/102',
    geometry: {
      type: 'Polygon',
      coordinates: [[[-121.0, 50.0], [-120.99, 50.0], [-120.99, 50.01], [-121.0, 50.01], [-121.0, 50.0]]],
    },
    properties: {
      '@type': 'way',
      '@id': 102,
      tourism: 'camp_site',
      name: 'Riverbend Campground',
      access: 'public',
      fee: 'yes',
      seasonal: 'summer',
      shower: 'yes',
      drinking_water: 'yes',
      toilets: 'yes',
    },
  } as never);

  const summary = normalizer.finalize();
  const tap = summary.pack.locations.find((l) => l.osmElementId === 100)!;
  assert.equal(tap.category, 'drinking_water');
  assert.equal(tap.subcategory, 'water_tap');
  assert.equal(tap.amenities.drinkingWater, 'unavailable');
  assert.ok(!tap.confirmedAttributes?.includes('drinkingWater'));

  const wc = summary.pack.locations.find((l) => l.osmElementId === 101)!;
  assert.equal(wc.accessType, 'private');
  assert.equal(wc.feeStatus, 'free');

  const camp = summary.pack.locations.find((l) => l.osmElementId === 102)!;
  assert.equal(camp.category, 'campsite');
  assert.equal(camp.feeStatus, 'paid');
  assert.equal(camp.seasonalStatus, 'seasonal');
  assert.equal(camp.amenities.showers, 'available');
  assert.equal(camp.amenities.drinkingWater, 'available');
  assert.ok(camp.confirmedAttributes?.includes('showers'));
  assert.ok(camp.confirmedAttributes?.includes('drinkingWater'));
});

test('Phase 6: Deduplication preserves distinct nearby outdoor/water points and route intelligence keeps highway stops uncluttered', () => {
  const normalizer = new OsmRegionNormalizer({
    regionCode: 'AB',
    datasetVersion: '2026.12.18-ab',
    snapshotDate: '2026-12-18',
    osmSnapshotTimestamp: '2026-12-18T00:00:00Z',
  });

  // Two distinct drinking water fountains 10 m apart with the same name
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/201',
    geometry: { type: 'Point', coordinates: [-114.5, 51.08] },
    properties: { '@type': 'node', '@id': 201, amenity: 'drinking_water', name: 'Park Fountain' },
  } as never);
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/202',
    geometry: { type: 'Point', coordinates: [-114.5001, 51.08] },
    properties: { '@type': 'node', '@id': 202, amenity: 'drinking_water', name: 'Park Fountain' },
  } as never);
  // Private washroom along highway
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/203',
    geometry: { type: 'Point', coordinates: [-114.4, 51.08] },
    properties: { '@type': 'node', '@id': 203, amenity: 'toilets', name: 'Staff Washroom', access: 'private' },
  } as never);
  // Highway rest area ahead
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/204',
    geometry: { type: 'Point', coordinates: [-114.3, 51.08] },
    properties: { '@type': 'node', '@id': 204, highway: 'rest_area', name: 'Highway 1 Rest Area', toilets: 'yes', 'highway:ref': '1' },
  } as never);
  // Playground 800m off highway
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/205',
    geometry: { type: 'Point', coordinates: [-114.45, 51.087] },
    properties: { '@type': 'node', '@id': 205, leisure: 'playground', name: 'Maple Playground' },
  } as never);

  const summary = normalizer.finalize();
  const dedup = deduplicateConservativeLocations(summary.pack.locations);
  assert.equal(dedup.locations.filter((l) => l.category === 'drinking_water').length, 2);

  const route: RouteData = {
    id: 'test-ab-1',
    origin: { id: 'o', displayName: 'A', shortName: 'A', provinceCode: 'AB', coordinates: { lat: 51.08, lng: -114.6 }, source: 'regional_hub' },
    destination: { id: 'd', displayName: 'B', shortName: 'B', provinceCode: 'AB', coordinates: { lat: 51.08, lng: -114.1 }, source: 'regional_hub' },
    distanceKm: 35,
    durationMinutes: 25,
    geometry: [
      { lat: 51.08, lng: -114.6 },
      { lat: 51.08, lng: -114.45 },
      { lat: 51.08, lng: -114.3 },
      { lat: 51.08, lng: -114.1 },
    ],
    highwayCorridors: ['1'],
    steps: [
      { instruction: 'Drive east on Hwy 1', highwayRef: '1', roadName: 'Trans-Canada Highway', distanceKm: 35, durationMinutes: 25, coordinates: { lat: 51.08, lng: -114.6 } },
    ],
    sourceLabel: 'Test',
    fetchedAt: '2026-12-18T00:00:00Z',
  };

  const result = applyRouteIntelligenceToStops({
    locations: summary.pack.locations,
    exits: [],
    route,
    selectedCategory: 'all',
    corridorKm: 15,
    sortMode: 'progress',
  });

  const privateWc = result.locations.find((l) => l.osmElementId === 203)!;
  assert.equal(privateWc.routeIntelligence?.accessStatus, 'restricted');
  assert.equal(privateWc.routeIntelligence?.isPrimaryHighwayStop, false);

  const playground = result.locations.find((l) => l.osmElementId === 205)!;
  assert.equal(playground.routeIntelligence?.isPrimaryHighwayStop, false);
  assert.match(playground.routeIntelligence?.accessNote ?? '', /straight-line/i);

  const next = selectNextRelevantStop(result.locations, 'all');
  assert.equal(next?.osmElementId, 204);
});
