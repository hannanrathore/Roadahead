import assert from 'node:assert/strict';
import test from 'node:test';
import { REGION_BY_CODE } from '../src/data/canadianRegions.ts';
import {
  checkCoordinateWithinRegionBounds,
  REGIONAL_DATASET_BOUNDS,
  REGION_BOUNDS_TOLERANCE_DEG,
} from '../src/data/regionBoundsValidation.ts';
import { REGIONAL_SOURCE_BY_CODE } from '../pipelines/config/regions.ts';
import {
  checkCoordinateWithinRegionBounds as pipelineCheckBounds,
  REGION_BOUNDS_TOLERANCE_DEG as PIPELINE_TOLERANCE_DEG,
} from '../pipelines/src/validatePack.ts';
import { OsmRegionNormalizer } from '../pipelines/src/normalizeOsm.ts';
import type { ProvinceTerritoryCode } from '../src/types/roadahead.ts';

test('Boundary validation: pipeline and frontend share exact tolerance and all 13 region boxes', () => {
  assert.equal(REGION_BOUNDS_TOLERANCE_DEG, 0.25);
  assert.equal(PIPELINE_TOLERANCE_DEG, REGION_BOUNDS_TOLERANCE_DEG);
  assert.equal(pipelineCheckBounds, checkCoordinateWithinRegionBounds);

  const codes = Object.keys(REGIONAL_DATASET_BOUNDS) as ProvinceTerritoryCode[];
  assert.equal(codes.length, 13);
  for (const code of codes) {
    assert.deepEqual(REGION_BY_CODE[code].bounds, REGIONAL_DATASET_BOUNDS[code]);
    assert.deepEqual(REGIONAL_SOURCE_BY_CODE[code].bounds, REGIONAL_DATASET_BOUNDS[code]);
  }
});

test('Boundary validation: rejects NB offshore node and NT/SK relation while preserving legitimate coastal/border sites', () => {
  // NB offshore whale-watching point (0.2718° south of NB box, outside Canadian polygons)
  const nbOffshore = checkCoordinateWithinRegionBounds(
    44.288152,
    -67.012515,
    REGIONAL_DATASET_BOUNDS.NB
  );
  assert.equal(nbOffshore.valid, false);
  assert.match(nbOffshore.reason ?? '', /0\.2718°/);

  // NT/SK border relation centroid (0.2618° south of 60°N, actually in Saskatchewan)
  const ntInSk = checkCoordinateWithinRegionBounds(
    59.738183,
    -106.794669,
    REGIONAL_DATASET_BOUNDS.NT
  );
  assert.equal(ntInSk.valid, false);
  assert.match(ntInSk.reason ?? '', /0\.2618°/);

  // Legitimate Nova Scotia offshore island: St. Paul Island NWA (0.1619° north of NS box)
  const stPaulNs = checkCoordinateWithinRegionBounds(
    47.201878,
    -60.151267,
    REGIONAL_DATASET_BOUNDS.NS
  );
  assert.equal(stPaulNs.valid, true);
  assert.equal(stPaulNs.insideStrictBounds, false);

  // Legitimate Yukon border stop: Border City Lodge (0.0580° west of 141°W)
  const borderYt = checkCoordinateWithinRegionBounds(
    62.664257,
    -141.057984,
    REGIONAL_DATASET_BOUNDS.YT
  );
  assert.equal(borderYt.valid, true);
  assert.equal(borderYt.insideStrictBounds, false);

  // Northern meridian border stays flat at 0.25° (does not inflate to ~0.5° via 1/cos(lat))
  const abEastLeak = checkCoordinateWithinRegionBounds(
    59.5,
    -109.7, // 0.30° east of AB/SK 110°W meridian
    REGIONAL_DATASET_BOUNDS.AB
  );
  assert.equal(abEastLeak.valid, false);
});

test('Normalizer excludes out-of-bounds records and reports them in summary', () => {
  const normalizer = new OsmRegionNormalizer({
    regionCode: 'NT',
    datasetVersion: '2026.12.18-nt',
    snapshotDate: '2026-12-18',
    osmSnapshotTimestamp: '2026-12-18T21:21:19Z',
  });

  normalizer.ingestFeature({
    geometry: { type: 'Point', coordinates: [-106.794669, 59.738183] },
    properties: {
      '@type': 'relation',
      '@id': 12335581,
      boundary: 'protected_area',
      leisure: 'nature_reserve',
      name: 'Chappuis-Fontaine Lakes Special Management Area',
    },
  });

  normalizer.ingestFeature({
    geometry: { type: 'Point', coordinates: [-116.982627, 59.999643] },
    properties: {
      '@type': 'node',
      '@id': 3219734967,
      tourism: 'attraction',
      name: 'NWT Sign',
    },
  });

  const summary = normalizer.finalize();
  assert.equal(summary.pack.locations.length, 1);
  assert.equal(summary.pack.locations[0].id, 'osm-node-3219734967');
  assert.equal(summary.skippedOutOfBoundsCount, 1);
  assert.equal(summary.excludedOutOfBoundsSamples?.length, 1);
  assert.equal(summary.excludedOutOfBoundsSamples?.[0].id, 'osm-relation-12335581');
});
