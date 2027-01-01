import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyOverpassElementCategory,
  OverpassPoiProvider,
  OverpassQueryError,
} from '../src/services/providers/overpassPoiService.ts';

test('Overpass classification supports all 16 categories and preserves Phase 6 guards', () => {
  // Existing core highway priorities preserved
  assert.equal(classifyOverpassElementCategory({ highway: 'rest_area', tourism: 'picnic_site' }), 'rest_area');
  assert.equal(classifyOverpassElementCategory({ amenity: 'toilets', tourism: 'attraction' }), 'washroom');
  assert.equal(classifyOverpassElementCategory({ amenity: 'fuel', tourism: 'viewpoint' }), 'fuel');
  assert.equal(classifyOverpassElementCategory({ amenity: 'fuel', hgv: 'designated' }), 'truck_stop');
  assert.equal(classifyOverpassElementCategory({ amenity: 'charging_station' }), 'ev_charging');
  assert.equal(classifyOverpassElementCategory({ tourism: 'motel' }), 'hotel');
  assert.equal(classifyOverpassElementCategory({ amenity: 'cafe' }), 'restaurant');

  // All 9 expanded outdoor/practical categories
  assert.equal(classifyOverpassElementCategory({ tourism: 'viewpoint' }), 'viewpoint');
  assert.equal(classifyOverpassElementCategory({ tourism: 'viewpoint', leisure: 'park' }), 'viewpoint');
  assert.equal(classifyOverpassElementCategory({ natural: 'beach' }), 'beach');
  assert.equal(classifyOverpassElementCategory({ leisure: 'beach_resort' }), 'beach');
  assert.equal(classifyOverpassElementCategory({ leisure: 'park' }), 'park');
  assert.equal(classifyOverpassElementCategory({ leisure: 'nature_reserve' }), 'park');
  assert.equal(classifyOverpassElementCategory({ boundary: 'national_park' }), 'park');
  assert.equal(classifyOverpassElementCategory({ tourism: 'attraction' }), 'attraction');
  assert.equal(classifyOverpassElementCategory({ tourism: 'camp_site' }), 'campsite');
  assert.equal(classifyOverpassElementCategory({ tourism: 'caravan_site' }), 'campsite');
  assert.equal(classifyOverpassElementCategory({ tourism: 'picnic_site' }), 'picnic_site');
  assert.equal(classifyOverpassElementCategory({ amenity: 'shelter', shelter_type: 'picnic_shelter' }), 'picnic_site');
  assert.equal(classifyOverpassElementCategory({ leisure: 'picnic_table' }), 'picnic_site');
  assert.equal(classifyOverpassElementCategory({ leisure: 'playground' }), 'playground');
  assert.equal(classifyOverpassElementCategory({ amenity: 'drinking_water' }), 'drinking_water');
  assert.equal(classifyOverpassElementCategory({ man_made: 'water_tap', drinking_water: 'yes' }), 'drinking_water');
  assert.equal(classifyOverpassElementCategory({ amenity: 'shower' }), 'shower');

  // Guards prevent false positives
  assert.equal(classifyOverpassElementCategory({ man_made: 'water_tap', drinking_water: 'no' }), null);
  assert.equal(classifyOverpassElementCategory({ man_made: 'water_tap', drinking_water: 'unpotable' }), null);
  assert.equal(classifyOverpassElementCategory({ amenity: 'shelter', shelter_type: 'public_transport' }), null);
  assert.equal(
    classifyOverpassElementCategory({
      natural: 'beach',
      fixme: 'could be dunes or raised_beach',
      source: 'NRCan-CanVec-10.0',
    }),
    null
  );
  assert.equal(
    classifyOverpassElementCategory({
      natural: 'beach',
      name: 'Basin Head Beach',
      fixme: 'could be dunes or raised_beach',
    }),
    'beach'
  );
});

test('OverpassPoiProvider parses all 9 new categories with honest metadata and expanded queries', async () => {
  const originalFetch = globalThis.fetch;
  let capturedQuery = '';

  const mockElements = [
    { type: 'node', id: 1, lat: 51.178, lon: -115.57, tags: { tourism: 'viewpoint', name: 'Surprise Corner' } },
    { type: 'way', id: 2, center: { lat: 46.45, lon: -62.0 }, tags: { natural: 'beach', name: 'Basin Head Beach', fee: 'no', shower: 'yes' } },
    { type: 'way', id: 3, center: { lat: 51.2, lon: -115.6 }, tags: { boundary: 'national_park', name: 'Banff National Park', fee: 'yes' } },
    { type: 'node', id: 4, lat: 45.42, lon: -75.69, tags: { tourism: 'attraction', name: 'Parliament Hill' } },
    { type: 'way', id: 5, center: { lat: 51.16, lon: -115.55 }, tags: { tourism: 'camp_site', name: 'Tunnel Mountain', seasonal: 'summer', shower: 'yes', drinking_water: 'yes', fee: 'yes' } },
    { type: 'node', id: 6, lat: 51.17, lon: -115.56, tags: { amenity: 'shelter', shelter_type: 'picnic_shelter', picnic_table: 'yes' } },
    { type: 'node', id: 7, lat: 51.18, lon: -115.57, tags: { leisure: 'playground', name: 'Central Park Playground', access: 'public' } },
    { type: 'node', id: 8, lat: 51.181, lon: -115.571, tags: { man_made: 'water_tap' } },
    { type: 'node', id: 9, lat: 51.182, lon: -115.572, tags: { amenity: 'shower', fee: 'yes', charge: '2 CAD' } },
  ];

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedQuery = typeof init?.body === 'string' ? decodeURIComponent(init.body) : '';
    return new Response(JSON.stringify({ version: 0.6, elements: mockElements }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const provider = new OverpassPoiProvider();
    const res = await provider.fetchInBounds(
      { south: 51.1, west: -115.7, north: 51.3, east: -115.4 },
      { forceRefresh: true }
    );

    // Query includes all Phase 6 filters
    assert.match(capturedQuery, /drinking_water\|shower/);
    assert.match(capturedQuery, /picnic_shelter/);
    assert.match(capturedQuery, /water_tap/);
    assert.match(capturedQuery, /viewpoint\|attraction\|camp_site\|caravan_site/);
    assert.match(capturedQuery, /beach_resort\|playground\|park\|nature_reserve/);
    assert.match(capturedQuery, /"natural"="beach"/);
    assert.match(capturedQuery, /"boundary"="national_park"/);

    assert.equal(res.locations.length, 9);
    const byId = new Map(res.locations.map((l) => [l.id, l]));

    assert.equal(byId.get('osm-node-1')?.category, 'viewpoint');
    assert.equal(byId.get('osm-way-2')?.category, 'beach');
    assert.equal(byId.get('osm-way-2')?.feeStatus, 'free');
    assert.equal(byId.get('osm-way-2')?.amenities.showers, 'available');
    assert.equal(byId.get('osm-way-3')?.category, 'park');
    assert.equal(byId.get('osm-way-3')?.subcategory, 'national_park');
    assert.equal(byId.get('osm-way-3')?.feeStatus, 'paid');
    assert.equal(byId.get('osm-node-4')?.category, 'attraction');
    assert.equal(byId.get('osm-way-5')?.category, 'campsite');
    assert.equal(byId.get('osm-way-5')?.seasonalStatus, 'seasonal');
    assert.ok(byId.get('osm-way-5')?.confirmedAttributes?.includes('showers'));
    assert.ok(byId.get('osm-way-5')?.confirmedAttributes?.includes('drinkingWater'));
    assert.equal(byId.get('osm-node-6')?.category, 'picnic_site');
    assert.equal(byId.get('osm-node-6')?.subcategory, 'picnic_shelter');
    assert.equal(byId.get('osm-node-6')?.amenities.picnicTables, 'available');
    assert.equal(byId.get('osm-node-7')?.category, 'playground');
    assert.equal(byId.get('osm-node-7')?.accessType, 'public');

    // Bare water tap must NOT claim confirmed potable water
    const bareTap = byId.get('osm-node-8')!;
    assert.equal(bareTap.category, 'drinking_water');
    assert.equal(bareTap.subcategory, 'water_tap');
    assert.equal(bareTap.amenities.drinkingWater, 'unavailable');
    assert.ok(!bareTap.confirmedAttributes?.includes('drinkingWater'));

    assert.equal(byId.get('osm-node-9')?.category, 'shower');
    assert.equal(byId.get('osm-node-9')?.feeStatus, 'paid');
    assert.equal(byId.get('osm-node-9')?.amenities.showers, 'available');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OverpassPoiProvider fails cleanly without fabricating records when endpoints are unavailable', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' })) as typeof fetch;

  try {
    const provider = new OverpassPoiProvider();
    await assert.rejects(
      () =>
        provider.fetchAlongRoute(
          [
            { lat: 51.05, lng: -114.07 },
            { lat: 51.17, lng: -115.57 },
          ],
          { forceRefresh: true }
        ),
      (err: unknown) => err instanceof OverpassQueryError
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
