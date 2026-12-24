import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractReliableSourceProvince,
  resolveDeterministicProvinceOwnership,
  selectDeterministicLocationCopy,
  type AuthoritativeBoundaryLookup,
} from '../src/services/datasets/provinceOwnership.ts';
import { RegionalDatasetProvider } from '../src/services/providers/regionalDatasetProvider.ts';
import { enrichLocationsWithContext } from '../src/services/locationService.ts';
import type { RegionalDatasetDatabase } from '../src/services/storage/regionalDatasetDb.ts';
import type {
  HighwayServiceLocation,
  ProvinceTerritoryCode,
  RegionalDatasetMetadata,
  RegionalDatasetPack,
} from '../src/types/roadahead.ts';

function makeStop(overrides: Partial<HighwayServiceLocation> & {
  id: string;
  provinceCode: ProvinceTerritoryCode | null;
}): HighwayServiceLocation {
  return {
    name: 'Ottawa River Border Rest Area',
    category: 'rest_area',
    coordinates: { lat: 45.52, lng: -74.45 },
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
      highwayRef: '148',
      junctionName: null,
    },
    amenities: {
      washrooms: 'available',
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
    osmElementId: 424242,
    ...overrides,
  };
}

function makeStubDb(packs: RegionalDatasetPack[]): RegionalDatasetDatabase {
  const packMap = new Map(packs.map((p) => [p.regionCode, p]));
  const metaList: RegionalDatasetMetadata[] = packs.map((p) => ({
    regionCode: p.regionCode,
    regionName: p.regionCode,
    installStatus: 'installed',
    datasetVersion: p.datasetVersion,
    snapshotDate: p.snapshotDate,
    recordCount: p.locations.length,
    exitCount: p.exits.length,
    byteSize: 1024,
    installedAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    errorMessage: null,
  }));

  return {
    async getAllRegionMetadata() {
      return metaList;
    },
    async getRegionMetadata(code: ProvinceTerritoryCode) {
      return (
        metaList.find((m) => m.regionCode === code) ?? {
          regionCode: code,
          regionName: code,
          installStatus: 'not_installed',
          datasetVersion: null,
          snapshotDate: null,
          recordCount: 0,
          exitCount: 0,
          byteSize: 0,
          installedAt: null,
          updatedAt: null,
          errorMessage: null,
        }
      );
    },
    async getRegionalPack(code: ProvinceTerritoryCode) {
      return packMap.get(code) ?? null;
    },
  } as unknown as RegionalDatasetDatabase;
}

function makePack(
  regionCode: ProvinceTerritoryCode,
  locations: HighwayServiceLocation[]
): RegionalDatasetPack {
  return {
    regionCode,
    datasetVersion: `2026.12.23-${regionCode.toLowerCase()}`,
    snapshotDate: '2026-12-23',
    updatedAt: '2026-12-23T00:00:00.000Z',
    license: 'ODbL-1.0',
    attribution: '© OpenStreetMap contributors',
    locations,
    exits: [],
  };
}

test('single-pack snapshot buffer record with pack-stamped provinceCode and no address tags resolves to null', async () => {
  const bufferStop = makeStop({
    id: 'osm-node-99',
    provinceCode: 'QC',
    verificationStatus: 'osm_regional_snapshot',
    osmTags: { amenity: 'fuel' },
  });
  const db = makeStubDb([makePack('QC', [bufferStop])]);
  const provider = new RegionalDatasetProvider(db);

  const res = await provider.fetchInBounds(
    { south: 45.4, west: -74.6, north: 45.6, east: -74.3 },
    { regionCode: 'QC' }
  );

  assert.equal(res.locations.length, 1);
  assert.equal(res.locations[0].provinceCode, null);

  const direct = resolveDeterministicProvinceOwnership([
    { packRegionCode: 'QC', location: bufferStop },
  ]);
  assert.equal(direct.provinceCode, null);
  assert.equal(direct.reason, 'missing_unverified');
});

test('conflicting addr:province and addr:state on the same record resolve to null', () => {
  const tagResult = extractReliableSourceProvince({
    'addr:province': 'ON',
    'addr:state': 'QC',
  });
  assert.deepEqual(tagResult, { status: 'conflict' });

  const resolved = resolveDeterministicProvinceOwnership([
    {
      packRegionCode: 'ON',
      location: makeStop({
        id: 'osm-node-15',
        provinceCode: 'ON',
        osmTags: { 'addr:province': 'ON', 'addr:state': 'Quebec' },
      }),
    },
  ]);
  assert.equal(resolved.provinceCode, null);
  assert.equal(resolved.reason, 'ambiguous_conflicting_tags');
});

test('conflicting pack-stamped provinceCode resolves to null regardless of query order', async () => {
  const onStop = makeStop({ id: 'osm-node-10', provinceCode: 'ON' });
  const qcStop = makeStop({ id: 'osm-node-10', provinceCode: 'QC' });
  const db = makeStubDb([makePack('ON', [onStop]), makePack('QC', [qcStop])]);
  const provider = new RegionalDatasetProvider(db);
  const bounds = { south: 45.4, west: -74.6, north: 45.6, east: -74.3 };

  const onFirst = await provider.fetchInBounds(bounds, { regionCode: 'ON' });
  const qcFirst = await provider.fetchInBounds(bounds, { regionCode: 'QC' });

  assert.equal(onFirst.locations.length, 1);
  assert.equal(qcFirst.locations.length, 1);
  assert.equal(onFirst.locations[0].provinceCode, null);
  assert.equal(qcFirst.locations[0].provinceCode, null);
});

test('missing source provinceCode is never filled from the queried pack regionCode', async () => {
  const missingProv = makeStop({ id: 'osm-node-11', provinceCode: null });
  const db = makeStubDb([makePack('ON', [missingProv])]);
  const provider = new RegionalDatasetProvider(db);

  const res = await provider.fetchInBounds(
    { south: 45.4, west: -74.6, north: 45.6, east: -74.3 },
    { regionCode: 'ON' }
  );

  assert.equal(res.locations.length, 1);
  assert.equal(res.locations[0].provinceCode, null);
});

test('reliable OSM addr:province overrides conflicting pack-stamped provinceCode in either query order', async () => {
  const onCopy = makeStop({
    id: 'osm-node-12',
    provinceCode: 'ON',
    osmTags: { 'addr:province': 'QC' },
  });
  const qcCopy = makeStop({
    id: 'osm-node-12',
    provinceCode: 'QC',
    osmTags: { 'addr:province': 'Quebec' },
  });
  const db = makeStubDb([makePack('ON', [onCopy]), makePack('QC', [qcCopy])]);
  const provider = new RegionalDatasetProvider(db);
  const bounds = { south: 45.4, west: -74.6, north: 45.6, east: -74.3 };

  const onFirst = await provider.fetchInBounds(bounds, { regionCode: 'ON' });
  const qcFirst = await provider.fetchInBounds(bounds, { regionCode: 'QC' });

  assert.equal(onFirst.locations[0].provinceCode, 'QC');
  assert.equal(qcFirst.locations[0].provinceCode, 'QC');

  const route = [
    { lat: 45.52, lng: -74.6 },
    { lat: 45.52, lng: -74.3 },
  ];
  const routeOnFirst = await provider.fetchAlongRoute(route, { regionCode: 'ON' });
  const routeQcFirst = await provider.fetchAlongRoute(route, { regionCode: 'QC' });

  assert.equal(routeOnFirst.locations.length, 1);
  assert.equal(routeQcFirst.locations.length, 1);
  assert.equal(routeOnFirst.locations[0].provinceCode, 'QC');
  assert.equal(routeQcFirst.locations[0].provinceCode, 'QC');
});

test('conflicting OSM addr:province tags across duplicate copies return null', () => {
  const res1 = resolveDeterministicProvinceOwnership([
    { packRegionCode: 'ON', location: makeStop({ id: 'osm-node-13', provinceCode: 'ON', osmTags: { 'addr:province': 'ON' } }) },
    { packRegionCode: 'QC', location: makeStop({ id: 'osm-node-13', provinceCode: 'QC', osmTags: { 'addr:province': 'QC' } }) },
  ]);
  const res2 = resolveDeterministicProvinceOwnership([
    { packRegionCode: 'QC', location: makeStop({ id: 'osm-node-13', provinceCode: 'QC', osmTags: { 'addr:province': 'QC' } }) },
    { packRegionCode: 'ON', location: makeStop({ id: 'osm-node-13', provinceCode: 'ON', osmTags: { 'addr:province': 'ON' } }) },
  ]);

  assert.equal(res1.provinceCode, null);
  assert.equal(res2.provinceCode, null);
  assert.equal(res1.reason, 'ambiguous_conflicting_tags');
});

test('equal-quality duplicate copies break ties deterministically regardless of query order', async () => {
  const copyAlpha = {
    packRegionCode: 'ON' as ProvinceTerritoryCode,
    location: makeStop({ id: 'osm-node-77', name: 'Alpha Rest Stop', provinceCode: 'ON' }),
  };
  const copyZeta = {
    packRegionCode: 'QC' as ProvinceTerritoryCode,
    location: makeStop({ id: 'osm-node-77', name: 'Zeta Rest Stop', provinceCode: 'QC' }),
  };

  const w1 = selectDeterministicLocationCopy([copyAlpha, copyZeta], null);
  const w2 = selectDeterministicLocationCopy([copyZeta, copyAlpha], null);
  assert.equal(w1.location.name, w2.location.name);
  assert.equal(w1.location.name, 'Alpha Rest Stop');

  // Even when the winning metadata name lives in the alphabetically later pack (QC), content key wins
  const copyBeta = {
    packRegionCode: 'ON' as ProvinceTerritoryCode,
    location: makeStop({ id: 'osm-node-78', name: 'Zeta Name', provinceCode: 'ON' }),
  };
  const copyGamma = {
    packRegionCode: 'QC' as ProvinceTerritoryCode,
    location: makeStop({ id: 'osm-node-78', name: 'Alpha Name', provinceCode: 'QC' }),
  };
  const p1 = selectDeterministicLocationCopy([copyBeta, copyGamma], null);
  const p2 = selectDeterministicLocationCopy([copyGamma, copyBeta], null);
  assert.equal(p1.location.name, 'Alpha Name');
  assert.equal(p2.location.name, 'Alpha Name');

  // Verify end-to-end via RegionalDatasetProvider in reversed pack query orders
  const db = makeStubDb([
    makePack('ON', [copyBeta.location]),
    makePack('QC', [copyGamma.location]),
  ]);
  const provider = new RegionalDatasetProvider(db);
  const bounds = { south: 45.4, west: -74.6, north: 45.6, east: -74.3 };
  const onFirst = await provider.fetchInBounds(bounds, { regionCode: 'ON' });
  const qcFirst = await provider.fetchInBounds(bounds, { regionCode: 'QC' });
  assert.equal(onFirst.locations[0].name, qcFirst.locations[0].name);
  assert.equal(onFirst.locations[0].provinceCode, null);
  assert.equal(qcFirst.locations[0].provinceCode, null);
});

test('accurate authoritative boundary lookup resolves ownership and returns null on border straddles', async () => {
  const lookup: AuthoritativeBoundaryLookup = (coords) => {
    if (coords.lng < -74.5) return 'ON';
    if (coords.lng > -74.4) return 'QC';
    return 'ambiguous';
  };

  const borderStraddle = makeStop({
    id: 'osm-way-20',
    osmElementType: 'way',
    osmElementId: 20,
    coordinates: { lat: 45.52, lng: -74.45 },
    provinceCode: 'ON',
  });
  const qcBufferStop = makeStop({
    id: 'osm-node-21',
    osmElementId: 21,
    coordinates: { lat: 45.52, lng: -74.35 },
    provinceCode: 'ON',
  });

  const db = makeStubDb([
    makePack('ON', [borderStraddle, qcBufferStop]),
    makePack('QC', [{ ...borderStraddle, provinceCode: 'QC' }, { ...qcBufferStop, provinceCode: 'QC' }]),
  ]);
  const provider = new RegionalDatasetProvider(db, 15, lookup);
  const bounds = { south: 45.4, west: -74.6, north: 45.6, east: -74.3 };

  const onFirst = await provider.fetchInBounds(bounds, { regionCode: 'ON' });
  const qcFirst = await provider.fetchInBounds(bounds, { regionCode: 'QC' });

  const findProv = (list: HighwayServiceLocation[], id: string) =>
    list.find((l) => l.id === id)?.provinceCode;

  assert.equal(findProv(onFirst.locations, 'osm-way-20'), null);
  assert.equal(findProv(qcFirst.locations, 'osm-way-20'), null);
  assert.equal(findProv(onFirst.locations, 'osm-node-21'), 'QC');
  assert.equal(findProv(qcFirst.locations, 'osm-node-21'), 'QC');
});

test('downstream enrichLocationsWithContext preserves deliberate null provinceCode values', () => {
  const ambiguousStop = makeStop({ id: 'osm-node-30', provinceCode: null });
  const enriched = enrichLocationsWithContext(
    [ambiguousStop],
    { lat: 45.52, lng: -74.45 },
    null,
    false,
    'ON'
  );

  assert.equal(enriched.length, 1);
  assert.equal(enriched[0].provinceCode, null);
});
