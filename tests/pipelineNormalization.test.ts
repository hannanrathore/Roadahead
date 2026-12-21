import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHighwayRefIndexFromOplLines,
  OsmRegionNormalizer,
} from '../pipelines/src/normalizeOsm.ts';

test('P0.3 Pipeline: Builds node -> highwayRef index from motorway ways & road route relations without guessing interchanges', () => {
  const oplLines = [
    // Hwy 401 motorway way sharing node 1001 and node 1002
    'w5001 v1 dV c1 t2025-01-01T00:00:00Z i1 uuser Tway=true,highway=motorway,name=Macdonald-Cartier%20%Freeway,ref=401 Nn1000,n1001,n1002',
    // Trunk way carrying ref via road relation only (no ref on way itself)
    'w5002 v1 dV c1 t2025-01-01T00:00:00Z i1 uuser Thighway=trunk Nn2001,n2002',
    // Intersecting Hwy 416 motorway way also touching interchange node 1002
    'w5003 v1 dV c1 t2025-01-01T00:00:00Z i1 uuser Thighway=motorway,ref=416 Nn1002,n3001',
    // Road route relation assigning ref 17 to way 5002 (plus redundant Hwy 401 relation agreeing with 401)
    'r9001 v1 dV c1 t2025-01-01T00:00:00Z i1 uuser Ttype=route,route=road,ref=Hwy%20%401 Mw5001@forward',
    'r9002 v1 dV c1 t2025-01-01T00:00:00Z i1 uuser Ttype=route,route=road,ref=17 Mw5002@',
    // Trans-Canada banner co-tagged with numeric highway ref 2 -> should resolve unambiguously to "2"
    'w5004 v1 dV c1 t2025-01-01T00:00:00Z i1 uuser Thighway=motorway,ref=2;TCH Nn4001,n4002',
  ];

  const refIndex = buildHighwayRefIndexFromOplLines(oplLines);

  // Unambiguous Hwy 401 junction node 1001 (way + relation both normalize to "401")
  const n1001 = refIndex.get(1001);
  assert.ok(n1001);
  assert.equal(n1001.highwayRef, '401');
  assert.equal(n1001.highwayName, 'Macdonald-Cartier Freeway');

  // Highway 17 trunk junction node 2001 (derived strictly from road relation!)
  const n2001 = refIndex.get(2001);
  assert.ok(n2001);
  assert.equal(n2001.highwayRef, '17');

  // Interchange node 1002 sits on BOTH 401 and 416 -> must remain null (never guess!), retaining candidates
  const n1002 = refIndex.get(1002);
  assert.ok(n1002);
  assert.equal(n1002.highwayRef, null);
  assert.deepEqual(n1002.candidateRefs, ['401', '416']);

  // Trans-Canada banner alongside numbered highway 2 resolves cleanly to "2"
  const n4001 = refIndex.get(4001);
  assert.ok(n4001);
  assert.equal(n4001.highwayRef, '2');
  assert.deepEqual(n4001.candidateRefs, ['2']);

  // Normalize GeoJSON features using this index
  const normalizer = new OsmRegionNormalizer({
    regionCode: 'ON',
    datasetVersion: '2026.06.01-on',
    snapshotDate: '2026-06-01',
    osmSnapshotTimestamp: '2026-06-01T00:00:00Z',
    highwayRefIndex: refIndex,
  });

  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/1001',
    geometry: { type: 'Point', coordinates: [-78.3, 44.0] },
    properties: { '@type': 'node', '@id': 1001, highway: 'motorway_junction', ref: '464', name: 'Port Hope' },
  } as never);

  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/1002',
    geometry: { type: 'Point', coordinates: [-75.8, 45.3] },
    properties: { '@type': 'node', '@id': 1002, highway: 'motorway_junction', ref: '721A' },
  } as never);

  // Also test pipeline conservative dedup preserving merged provenance & accurate counts
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'node/8001',
    geometry: { type: 'Point', coordinates: [-78.3, 44.0] },
    properties: { '@type': 'node', '@id': 8001, amenity: 'fuel', name: 'Ultramar' },
  } as never);
  normalizer.ingestFeature({
    type: 'Feature',
    id: 'way/8002',
    geometry: {
      type: 'Polygon',
      coordinates: [[[-78.3001, 44.0001], [-78.2999, 44.0001], [-78.2999, 44.0002], [-78.3001, 44.0002], [-78.3001, 44.0001]]],
    },
    properties: { '@type': 'way', '@id': 8002, amenity: 'fuel', name: 'Ultramar', opening_hours: '24/7' },
  } as never);

  const summary = normalizer.finalize();
  assert.equal(summary.pack.exits.length, 2);

  const exit464 = summary.pack.exits.find((e) => e.osmElementId === 1001)!;
  assert.equal(exit464.highwayRef, '401');
  assert.equal(exit464.exitHighwaySource, 'osm_way_relation');
  assert.equal(exit464.osmTags?.['roadahead:highway_ref_source'], 'osm_way_relation');

  const exit721a = summary.pack.exits.find((e) => e.osmElementId === 1002)!;
  assert.equal(exit721a.highwayRef, null);
  assert.equal(exit721a.osmTags?.['roadahead:candidate_highway_refs'], '401;416');

  assert.equal(summary.deduplicatedCount, 1);
  assert.equal(summary.pack.locations.length, 1);
  assert.equal(summary.recordsByCategory.fuel, 1);
  assert.deepEqual(summary.pack.locations[0].mergedSourceIds, ['osm-node-8001', 'osm-way-8002']);
});
