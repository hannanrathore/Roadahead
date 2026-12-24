import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { computeNationalTotalsForFullRun } from '../pipelines/src/buildRegionalDatasets.ts';
import { REGIONAL_SOURCE_CONFIGS } from '../pipelines/config/regions.ts';
import {
  computeNationalTotalsFromPacks,
  isValidNationalTotals,
  resolveLandingManifestStats,
  validateNationalTotalsAgainstPacks,
} from '../src/services/datasets/nationalTotals.ts';
import type {
  HighwayExitNode,
  HighwayServiceLocation,
  ProvinceTerritoryCode,
  RegionalDatasetManifest,
  RegionalDatasetManifestEntry,
  RegionalDatasetPack,
} from '../src/types/roadahead.ts';

function makeLocation(overrides: Partial<HighwayServiceLocation> & {
  id: string;
  category: HighwayServiceLocation['category'];
  provinceCode: ProvinceTerritoryCode | null;
}): HighwayServiceLocation {
  return {
    name: overrides.id,
    coordinates: { lat: 45.5, lng: -74.5 },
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
    sourceLabel: 'Regional OSM Snapshot (2026-12-23)',
    isCached: false,
    osmElementType: 'node',
    osmElementId: 1001,
    ...overrides,
  };
}

function makeExit(overrides: Partial<HighwayExitNode> & { id: string }): HighwayExitNode {
  return {
    exitRef: '1',
    name: 'Exit 1',
    coordinates: { lat: 45.5, lng: -74.5 },
    highwayRef: '417',
    verificationStatus: 'osm_regional_snapshot',
    osmElementType: 'node',
    osmElementId: 9001,
    ...overrides,
  };
}

function makePack(
  regionCode: ProvinceTerritoryCode,
  locations: HighwayServiceLocation[],
  exits: HighwayExitNode[] = []
): RegionalDatasetPack {
  return {
    regionCode,
    datasetVersion: `2026.12.23-${regionCode.toLowerCase()}`,
    snapshotDate: '2026-12-23',
    updatedAt: '2026-12-23T00:00:00.000Z',
    license: 'ODbL-1.0',
    attribution: '© OpenStreetMap contributors',
    locations,
    exits,
  };
}

function makeManifest(
  nationalTotals?: RegionalDatasetManifest['nationalTotals']
): RegionalDatasetManifest {
  return {
    schemaVersion: 1,
    generatedAt: '2026-12-23T00:00:00.000Z',
    license: { id: 'ODbL-1.0', attribution: '© OpenStreetMap contributors' },
    availableCount: 2,
    unavailableCount: 0,
    ...(nationalTotals !== undefined ? { nationalTotals } : {}),
    regions: [
      {
        regionCode: 'ON',
        regionName: 'Ontario',
        fileName: 'on.json.gz',
        datasetVersion: '2026.12.23-on',
        snapshotDate: '2026-12-23',
        downloadUrl: './on.json.gz',
        sha256: 'abc',
        byteSize: 2000,
        recordCount: 2,
        exitCount: 2,
        totalRecords: 4,
        recordsByCategory: { fuel: 1, ev_charging: 1 },
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        regionCode: 'QC',
        regionName: 'Quebec',
        fileName: 'qc.json.gz',
        datasetVersion: '2026.12.23-qc',
        snapshotDate: '2026-12-23',
        downloadUrl: './qc.json.gz',
        sha256: 'def',
        byteSize: 1500,
        recordCount: 2,
        exitCount: 1,
        totalRecords: 3,
        recordsByCategory: { fuel: 1, washroom: 1 },
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
    ],
  };
}

test('computeNationalTotalsFromPacks deduplicates overlapping locations and exits by stable OSM ID regardless of input order', () => {
  const onPack = makePack(
    'ON',
    [
      makeLocation({ id: 'osm-node-100', osmElementType: 'node', osmElementId: 100, category: 'fuel', provinceCode: 'ON' }),
      makeLocation({ id: 'osm-way-200', osmElementType: 'way', osmElementId: 200, category: 'ev_charging', provinceCode: 'ON' }),
    ],
    [
      makeExit({ id: 'exit-node-500', osmElementType: 'node', osmElementId: 500 }),
      makeExit({ id: 'exit-node-501', osmElementType: 'node', osmElementId: 501 }),
    ]
  );

  const qcPack = makePack(
    'QC',
    [
      makeLocation({ id: 'dup-id-node-100', osmElementType: 'node', osmElementId: 100, category: 'fuel', provinceCode: 'QC' }),
      makeLocation({ id: 'osm-node-300', osmElementType: 'node', osmElementId: 300, category: 'washroom', provinceCode: 'QC' }),
    ],
    [makeExit({ id: 'dup-exit-500', osmElementType: 'node', osmElementId: 500 })]
  );

  const forward = computeNationalTotalsFromPacks([onPack, qcPack]);
  const reversed = computeNationalTotalsFromPacks([qcPack, onPack]);

  assert.deepEqual(forward, reversed);
  assert.equal(forward.uniqueRecordCount, 3);
  assert.equal(forward.uniqueExitCount, 2);
  assert.equal(forward.uniqueTotalRecords, 5);
  assert.equal(forward.categoryConflictCount, 0);
  assert.equal(forward.duplicateLocationCopies, 1);
  assert.equal(forward.duplicateExitCopies, 1);
  assert.deepEqual(forward.uniqueRecordsByCategory, {
    ev_charging: 1,
    fuel: 1,
    washroom: 1,
  });
  assert.equal(forward.deduplicationKey, 'osm_element_type_and_id');
});

test('conflicting categories for the same OSM ID are counted separately and never assigned by pack order', () => {
  const abPack = makePack('AB', [
    makeLocation({ id: 'osm-node-900', osmElementType: 'node', osmElementId: 900, category: 'fuel', provinceCode: 'AB' }),
    makeLocation({ id: 'osm-node-901', osmElementType: 'node', osmElementId: 901, category: 'washroom', provinceCode: 'AB' }),
  ]);
  const bcPack = makePack('BC', [
    makeLocation({ id: 'osm-node-900', osmElementType: 'node', osmElementId: 900, category: 'truck_stop', provinceCode: 'BC' }),
  ]);

  const forward = computeNationalTotalsFromPacks([abPack, bcPack]);
  const reversed = computeNationalTotalsFromPacks([bcPack, abPack]);

  assert.deepEqual(forward, reversed);
  assert.equal(forward.uniqueRecordCount, 2);
  assert.equal(forward.categoryConflictCount, 1);
  assert.equal(forward.duplicateLocationCopies, 1);
  // Conflicting OSM element 900 must NOT appear in either fuel or truck_stop
  assert.deepEqual(forward.uniqueRecordsByCategory, { washroom: 1 });
  assert.equal(isValidNationalTotals(forward), true);
  assert.deepEqual(validateNationalTotalsAgainstPacks(forward, [abPack, bcPack]), []);

  // Tampered conflict counter (dropped or forged) must fail validation
  const missingConflict = { ...forward, categoryConflictCount: undefined, uniqueRecordsByCategory: { fuel: 1, washroom: 1 } };
  assert.ok(validateNationalTotalsAgainstPacks(missingConflict, [abPack, bcPack]).some((e) => e.includes('categoryConflictCount')));
});

test('computeNationalTotalsForFullRun omits totals on partial rebuild even when 12 old packs exist on disk', () => {
  const publicDir = path.resolve(process.cwd(), 'public/datasets');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-nt-fullrun-'));
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'manifest.json'), 'utf8')
    ) as RegionalDatasetManifest;
    for (const file of fs.readdirSync(publicDir)) {
      fs.copyFileSync(path.join(publicDir, file), path.join(tmpDir, file));
    }

    const allCodes = REGIONAL_SOURCE_CONFIGS.map((r) => r.regionCode);
    const orderedRegions = [...manifest.regions].sort((a, b) =>
      a.regionCode.localeCompare(b.regionCode)
    ) as RegionalDatasetManifestEntry[];

    // Partial run: only ON requested, even though all 13 files sit on disk
    const partialResult = computeNationalTotalsForFullRun({
      outDir: tmpDir,
      requestedRegionCodes: ['ON'],
      validatedRegionCodes: ['ON'],
      unavailableCount: 0,
      orderedRegions,
    });
    assert.equal(partialResult, undefined);

    // Unavailable region present: must omit totals
    const unavailableResult = computeNationalTotalsForFullRun({
      outDir: tmpDir,
      requestedRegionCodes: allCodes,
      validatedRegionCodes: allCodes.filter((c) => c !== 'YT'),
      unavailableCount: 1,
      orderedRegions,
    });
    assert.equal(unavailableResult, undefined);

    // Full 13/13 validated run: produces verified totals matching independent decompression
    const fullResult = computeNationalTotalsForFullRun({
      outDir: tmpDir,
      requestedRegionCodes: allCodes,
      validatedRegionCodes: allCodes,
      unavailableCount: 0,
      orderedRegions,
    });
    assert.ok(fullResult);
    assert.equal(isValidNationalTotals(fullResult), true);

    const actualPacks = orderedRegions.map(
      (r) =>
        JSON.parse(
          zlib.gunzipSync(fs.readFileSync(path.join(tmpDir, r.fileName!))).toString('utf8')
        ) as RegionalDatasetPack
    );
    assert.deepEqual(validateNationalTotalsAgainstPacks(fullResult, actualPacks), []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('computeNationalTotalsFromPacks falls back to record id when OSM element fields are missing', () => {
  const p1 = makePack('AB', [
    makeLocation({
      id: 'fallback-stop-1',
      osmElementType: undefined,
      osmElementId: undefined,
      category: 'rest_area',
      provinceCode: 'AB',
    }),
  ]);
  const p2 = makePack('BC', [
    makeLocation({
      id: 'fallback-stop-1',
      osmElementType: undefined,
      osmElementId: undefined,
      category: 'rest_area',
      provinceCode: 'BC',
    }),
    makeLocation({
      id: 'fallback-stop-2',
      osmElementType: undefined,
      osmElementId: undefined,
      category: 'hotel',
      provinceCode: 'BC',
    }),
  ]);

  const totals = computeNationalTotalsFromPacks([p1, p2]);
  assert.equal(totals.uniqueRecordCount, 2);
  assert.equal(totals.duplicateLocationCopies, 1);
  assert.equal(totals.categoryConflictCount, 0);
  assert.deepEqual(totals.uniqueRecordsByCategory, { hotel: 1, rest_area: 1 });
});

test('validateNationalTotalsAgainstPacks accepts valid totals and catches tampered totals', () => {
  const packs = [
    makePack('ON', [
      makeLocation({ id: 'osm-node-1', osmElementType: 'node', osmElementId: 1, category: 'fuel', provinceCode: 'ON' }),
    ]),
    makePack('QC', [
      makeLocation({ id: 'osm-node-1', osmElementType: 'node', osmElementId: 1, category: 'fuel', provinceCode: 'QC' }),
    ]),
  ];

  const valid = computeNationalTotalsFromPacks(packs);
  assert.deepEqual(validateNationalTotalsAgainstPacks(valid, packs), []);

  const tampered = { ...valid, uniqueRecordCount: 2, uniqueTotalRecords: 2, uniqueRecordsByCategory: { fuel: 2 } };
  const errors = validateNationalTotalsAgainstPacks(tampered, packs);
  assert.ok(errors.length > 0);
  assert.ok(errors.some((e) => e.includes('uniqueRecordCount')));

  assert.equal(isValidNationalTotals({ uniqueRecordCount: 2, uniqueExitCount: 0, uniqueTotalRecords: 1, uniqueRecordsByCategory: { fuel: 2 } }), false);
  assert.equal(isValidNationalTotals({ uniqueRecordCount: 2, uniqueExitCount: 0, uniqueTotalRecords: 2, uniqueRecordsByCategory: { fuel: 1 } }), false);
  assert.equal(isValidNationalTotals({ uniqueRecordCount: -1, uniqueExitCount: 0, uniqueTotalRecords: -1, uniqueRecordsByCategory: {} }), false);
  assert.equal(isValidNationalTotals(null), false);
});

test('resolveLandingManifestStats uses nationalTotals when valid and preserves per-region counts and download size', () => {
  const manifest = makeManifest({
    uniqueRecordCount: 3,
    uniqueExitCount: 2,
    uniqueTotalRecords: 5,
    uniqueRecordsByCategory: { fuel: 1, ev_charging: 1, washroom: 1 },
    categoryConflictCount: 0,
    duplicateLocationCopies: 1,
    duplicateExitCopies: 1,
    deduplicationKey: 'osm_element_type_and_id',
  });

  const stats = resolveLandingManifestStats(manifest);
  assert.ok(stats);
  assert.equal(stats.usesUniqueNationalTotals, true);
  assert.equal(stats.totalServices, 3);
  assert.equal(stats.totalExits, 2);
  assert.equal(stats.totalBytes, 3500);
  assert.equal(stats.byCategory.fuel, 1);
  assert.equal(stats.byCategory.ev, 1);
  assert.equal(stats.byCategory.washroom, 1);
  assert.equal(stats.byCategory.hotel, 0);
  assert.equal(stats.sampleRegions.find((r) => r.regionCode === 'ON')?.recordCount, 2);
  assert.equal(stats.sampleRegions.find((r) => r.regionCode === 'QC')?.recordCount, 2);
});

test('resolveLandingManifestStats maintains backward compatibility when nationalTotals is omitted or invalid', () => {
  const legacyStats = resolveLandingManifestStats(makeManifest(undefined));
  assert.ok(legacyStats);
  assert.equal(legacyStats.usesUniqueNationalTotals, false);
  assert.equal(legacyStats.totalServices, 4);
  assert.equal(legacyStats.totalExits, 3);
  assert.equal(legacyStats.totalBytes, 3500);
  assert.equal(legacyStats.byCategory.fuel, 2);
  assert.equal(legacyStats.byCategory.ev, 1);
  assert.equal(legacyStats.byCategory.washroom, 1);

  const invalidStats = resolveLandingManifestStats(
    makeManifest({
      uniqueRecordCount: 99,
      uniqueExitCount: 0,
      uniqueTotalRecords: 5,
      uniqueRecordsByCategory: { fuel: 99 },
    })
  );
  assert.ok(invalidStats);
  assert.equal(invalidStats.usesUniqueNationalTotals, false);
  assert.equal(invalidStats.totalServices, 4);
  assert.equal(invalidStats.totalExits, 3);
});
