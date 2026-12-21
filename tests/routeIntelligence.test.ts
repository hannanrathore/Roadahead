import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRouteIntelligenceToStops,
  DEFAULT_ROUTE_EXIT_CORRIDOR_KM,
} from '../src/services/routeIntelligence.ts';
import type {
  AmenityBreakdown,
  HighwayExitNode,
  HighwayServiceLocation,
  RouteData,
} from '../src/types/roadahead.ts';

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

function makeStraightHighwayRoute(): RouteData {
  // 100 km west-to-east corridor along ~44.0 N from -79.0 to -77.75
  return {
    id: 'route-test-401',
    origin: {
      id: 'orig',
      displayName: 'Origin City, ON',
      shortName: 'Origin',
      provinceCode: 'ON',
      coordinates: { lat: 44.0, lng: -79.0 },
      source: 'nominatim_osm',
    },
    destination: {
      id: 'dest',
      displayName: 'Destination City, ON',
      shortName: 'Destination',
      provinceCode: 'ON',
      coordinates: { lat: 44.0, lng: -77.75 },
      source: 'nominatim_osm',
    },
    distanceKm: 100,
    durationMinutes: 60,
    geometry: [
      { lat: 44.0, lng: -79.0 },
      { lat: 44.0, lng: -78.95 }, // first 4 km city street
      { lat: 44.0, lng: -78.5 },
      { lat: 44.0, lng: -77.8 },  // main Hwy 401 section
      { lat: 44.0, lng: -77.75 }, // last 4 km city street
    ],
    highwayCorridors: ['401'],
    steps: [
      {
        instruction: 'Head east on Main Street',
        highwayRef: null,
        roadName: 'Main Street',
        distanceKm: 4,
        durationMinutes: 6,
        coordinates: { lat: 44.0, lng: -79.0 },
      },
      {
        instruction: 'Merge onto Highway 401 East',
        highwayRef: '401',
        roadName: 'Highway 401',
        distanceKm: 92,
        durationMinutes: 48,
        coordinates: { lat: 44.0, lng: -78.95 },
      },
      {
        instruction: 'Turn onto King Street',
        highwayRef: null,
        roadName: 'King Street',
        distanceKm: 4,
        durationMinutes: 6,
        coordinates: { lat: 44.0, lng: -77.8 },
      },
    ],
    sourceLabel: 'OSRM',
    fetchedAt: '2026-06-01T00:00:00.000Z',
  };
}

function makeService(
  overrides: Partial<HighwayServiceLocation> & { id: string; name: string }
): HighwayServiceLocation {
  return {
    category: 'fuel',
    coordinates: { lat: 44.0, lng: -78.5 },
    provinceCode: 'ON',
    municipality: null,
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
    osmElementId: 1,
    direction: null,
    osmTags: { name: overrides.name },
    ...overrides,
  };
}

test('P0.2 & P0.3: Classifies all 5 stop relevance tiers cleanly without granting direct access on proximity alone', () => {
  const route = makeStraightHighwayRoute();

  const corridorExit: HighwayExitNode = {
    id: 'exit-corridor-464',
    coordinates: { lat: 44.0, lng: -78.37 },
    exitRef: '464',
    name: 'County Road 28',
    highwayRef: null, // Intentionally missing like raw ON snapshot -> corroborated from Hwy 401 step!
    verificationStatus: 'osm_regional_snapshot',
    osmTags: { highway: 'motorway_junction', ref: '464', destination: 'Port Hope;County Road 28' },
  };

  const offCorridorExit: HighwayExitNode = {
    id: 'exit-offroute-99',
    coordinates: { lat: 44.02, lng: -78.37 }, // ~2.2 km off route (> 0.5 km corridor threshold)
    exitRef: '99',
    name: 'Off-route Freeway',
    highwayRef: '115',
    verificationStatus: 'osm_regional_snapshot',
    osmTags: { highway: 'motorway_junction', ref: '99', 'highway:ref': '115' },
  };

  const stops: HighwayServiceLocation[] = [
    // 1. Direct highway service plaza (ONroute)
    makeService({
      id: 'stop-direct-plaza',
      name: 'ONroute Port Hope',
      category: 'rest_area',
      coordinates: { lat: 44.0008, lng: -78.5 }, // ~89 m off corridor
      osmTags: { name: 'ONroute Port Hope', highway: 'services', toilets: 'yes' },
    }),
    // 2. Exit-associated fuel station (destination street matches exit destination!)
    makeService({
      id: 'stop-exit-fuel',
      name: 'Esso Port Hope',
      category: 'fuel',
      coordinates: { lat: 44.005, lng: -78.37 }, // ~556 m off corridor near Exit 464
      osmTags: { name: 'Esso Port Hope', amenity: 'fuel', 'addr:street': 'County Road 28' },
    }),
    // 3. Nearby street POI inside origin urban street zone -> urban clutter
    makeService({
      id: 'stop-urban-cafe',
      name: 'Downtown Latte',
      category: 'restaurant',
      coordinates: { lat: 44.0003, lng: -78.99 }, // ~33 m next to origin Main Street step!
      osmTags: { name: 'Downtown Latte', amenity: 'cafe', 'addr:street': 'Main Street' },
    }),
    // 4. Close to highway traffic lanes with NO services/rest_area/highwayRef/exit/street -> unknown_access (NOT direct!)
    makeService({
      id: 'stop-unverified-fence',
      name: 'Roadside Mystery Fuel',
      category: 'fuel',
      coordinates: { lat: 44.0003, lng: -78.6 }, // ~33 m from Hwy 401
      osmTags: { name: 'Roadside Mystery Fuel', amenity: 'fuel' },
    }),
    // 5. Opposing direction service plaza -> unknown_access
    makeService({
      id: 'stop-opposite-dir',
      name: 'ONroute Westbound Only',
      category: 'rest_area',
      coordinates: { lat: 44.0008, lng: -78.45 },
      direction: 'westbound',
      osmTags: { name: 'ONroute Westbound Only', highway: 'services', direction: 'westbound' },
    }),
    // 6. Too far (> 5 km)
    makeService({
      id: 'stop-too-far',
      name: 'Deep Town Gas',
      category: 'fuel',
      coordinates: { lat: 44.065, lng: -78.5 }, // ~7.2 km off route
      osmTags: { name: 'Deep Town Gas', amenity: 'fuel' },
    }),
  ];

  const result = applyRouteIntelligenceToStops({
    locations: stops,
    exits: [corridorExit, offCorridorExit],
    route,
    corridorKm: 15,
  });

  // Exit checks: corridorExit gets highwayRef='401' via route_corroborated & stays corridor exit
  const enrichedCorridorExit = result.exits.find((e) => e.id === 'exit-corridor-464')!;
  assert.equal(enrichedCorridorExit.isCorridorExit, true);
  assert.equal(enrichedCorridorExit.highwayRef, '401');
  assert.equal(enrichedCorridorExit.exitHighwaySource, 'route_corroborated');

  const enrichedOffExit = result.exits.find((e) => e.id === 'exit-offroute-99')!;
  assert.ok((enrichedOffExit.distanceOffRouteKm ?? 0) > DEFAULT_ROUTE_EXIT_CORRIDOR_KM);
  assert.equal(enrichedOffExit.isCorridorExit, false);

  const byId = new Map(result.locations.map((l) => [l.id, l]));

  // Tier 1: direct_highway
  const plaza = byId.get('stop-direct-plaza')!;
  assert.equal(plaza.routeIntelligence?.relevanceTier, 'direct_highway');
  assert.equal(plaza.routeIntelligence?.accessStatus, 'direct');
  assert.equal(plaza.routeIntelligence?.isPrimaryHighwayStop, true);

  // Tier 2: exit_associated (linked via destination tag!)
  const exitFuel = byId.get('stop-exit-fuel')!;
  assert.equal(exitFuel.routeIntelligence?.relevanceTier, 'exit_associated');
  assert.equal(exitFuel.routeIntelligence?.exitAssociation.status, 'corridor_match');
  assert.equal(exitFuel.routeIntelligence?.exitAssociation.exitNumber, '464');
  assert.equal(exitFuel.routeIntelligence?.isPrimaryHighwayStop, true);

  // Tier 3 (urban street clutter at origin, NOT falsely classified as direct!)
  const urbanCafe = byId.get('stop-urban-cafe')!;
  assert.equal(urbanCafe.routeIntelligence?.relevanceTier, 'nearby_navigation');
  assert.notEqual(urbanCafe.routeIntelligence?.accessStatus, 'direct');
  assert.equal(urbanCafe.routeIntelligence?.isUrbanEndpointClutter, true);
  assert.equal(urbanCafe.routeIntelligence?.isPrimaryHighwayStop, false);

  // Tier 4a: proximity alone beside highway without corroboration -> unknown_access, NOT direct!
  const fenceFuel = byId.get('stop-unverified-fence')!;
  assert.equal(fenceFuel.routeIntelligence?.relevanceTier, 'unknown_access');
  assert.notEqual(fenceFuel.routeIntelligence?.accessStatus, 'direct');
  assert.equal(fenceFuel.routeIntelligence?.isPrimaryHighwayStop, false);

  // Tier 4b: opposing direction rejected from direct_highway
  const oppStop = byId.get('stop-opposite-dir')!;
  assert.equal(oppStop.routeIntelligence?.directionCompatibility, 'opposite');
  assert.equal(oppStop.routeIntelligence?.relevanceTier, 'unknown_access');
  assert.equal(oppStop.routeIntelligence?.isPrimaryHighwayStop, false);

  // Tier 5: too_far (> 5 km)
  const farStop = byId.get('stop-too-far')!;
  assert.equal(farStop.routeIntelligence?.relevanceTier, 'too_far');
  assert.equal(farStop.routeIntelligence?.isPrimaryHighwayStop, false);
});
