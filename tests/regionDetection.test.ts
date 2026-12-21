import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  findRegionsAlongPoints,
  findRegionsIntersectingBounds,
} from '../src/data/canadianRegions.ts';
import { isPointInRegionBoundary } from '../src/data/canadianRegionBoundaries.ts';
import type { ProvinceTerritoryCode, RegionalDatasetPack } from '../src/types/roadahead.ts';

test('P0.1: Calgary to Banff stays strictly in AB and does not falsely detect BC', () => {
  const calgaryToBanff = [
    { lat: 51.0447, lng: -114.0719 }, // Calgary
    { lat: 51.084, lng: -114.475 },  // Scott Lake / Cochrane corridor
    { lat: 51.093, lng: -115.043 },  // Morley / Stoney Nakoda
    { lat: 51.089, lng: -115.358 },  // Canmore
    { lat: 51.1784, lng: -115.5708 }, // Banff
  ];
  assert.deepEqual(findRegionsAlongPoints(calgaryToBanff), ['AB']);
});

test('P0.1: Toronto to Ottawa stays strictly in ON and does not falsely detect QC', () => {
  const torontoToOttawa = [
    { lat: 43.6532, lng: -79.3832 }, // Toronto
    { lat: 43.8971, lng: -78.8658 }, // Oshawa (Hwy 401)
    { lat: 44.2312, lng: -76.486 },  // Kingston (Hwy 401)
    { lat: 44.588, lng: -75.689 },   // Brockville (Hwy 401)
    { lat: 45.018, lng: -75.643 },   // Kemptville (Hwy 416)
    { lat: 45.4215, lng: -75.6972 }, // Ottawa Downtown
  ];
  assert.deepEqual(findRegionsAlongPoints(torontoToOttawa), ['ON']);
});

test('P0.1: Ottawa to Montreal accurately detects both ON and QC', () => {
  const ottawaToMontreal = [
    { lat: 45.4215, lng: -75.6972 }, // Ottawa, ON
    { lat: 45.552, lng: -74.602 },   // Hawkesbury / Rigaud approach
    { lat: 45.468, lng: -74.365 },   // Rigaud, QC
    { lat: 45.5017, lng: -73.5673 }, // Montreal, QC
  ];
  assert.deepEqual(findRegionsAlongPoints(ottawaToMontreal), ['ON', 'QC']);
});

test('P0.1: Halifax to Moncton detects NS and NB without falsely detecting PE', () => {
  const halifaxToMoncton = [
    { lat: 44.6488, lng: -63.5752 }, // Halifax, NS
    { lat: 45.3647, lng: -63.2797 }, // Truro, NS
    { lat: 45.8336, lng: -64.2054 }, // Amherst, NS
    { lat: 45.9012, lng: -64.3694 }, // Sackville, NB
    { lat: 46.0878, lng: -64.7782 }, // Moncton, NB
  ];
  assert.deepEqual(findRegionsAlongPoints(halifaxToMoncton), ['NS', 'NB']);
});

test('P0.1: Multi-province boundary transitions detect all crossed regions accurately', () => {
  const vanToKamloops = [
    { lat: 49.2827, lng: -123.1207 }, // Vancouver
    { lat: 49.383, lng: -121.441 },   // Hope
    { lat: 50.111, lng: -120.786 },   // Merritt
    { lat: 50.6745, lng: -120.3273 }, // Kamloops
  ];
  assert.deepEqual(findRegionsAlongPoints(vanToKamloops), ['BC']);

  const banffToGolden = [
    { lat: 51.1784, lng: -115.5708 }, // Banff, AB
    { lat: 51.4254, lng: -116.1773 }, // Lake Louise, AB
    { lat: 51.298, lng: -116.963 },   // Golden, BC
  ];
  assert.deepEqual(findRegionsAlongPoints(banffToGolden), ['AB', 'BC']);

  const monctonToCharlottetown = [
    { lat: 46.0878, lng: -64.7782 }, // Moncton, NB
    { lat: 46.135, lng: -63.841 },   // Cape Tormentine / Confederation Bridge, NB
    { lat: 46.245, lng: -63.681 },   // Borden-Carleton, PE
    { lat: 46.2382, lng: -63.1311 }, // Charlottetown, PE
  ];
  assert.deepEqual(findRegionsAlongPoints(monctonToCharlottetown), ['NB', 'PE']);

  const winnipegToKenora = [
    { lat: 49.8951, lng: -97.1384 }, // Winnipeg, MB
    { lat: 49.766, lng: -95.211 },   // Falcon Lake, MB
    { lat: 49.767, lng: -94.489 },   // Kenora, ON
  ];
  assert.deepEqual(findRegionsAlongPoints(winnipegToKenora), ['MB', 'ON']);
});

test('P0.1: Bounds intersection excludes neighboring provinces whose rectangular bbox overlaps corner', () => {
  // Downtown Calgary bounding box should intersect ONLY AB, never BC
  const calgaryBounds = { south: 50.95, west: -114.25, north: 51.15, east: -113.95 };
  assert.deepEqual(findRegionsIntersectingBounds(calgaryBounds), ['AB']);

  // Kingston / Brockville bounds should intersect ONLY ON, not QC
  const kingstonBounds = { south: 44.18, west: -76.62, north: 44.32, east: -76.38 };
  assert.deepEqual(findRegionsIntersectingBounds(kingstonBounds), ['ON']);
});

test('P0.1: Boundary polygon sanity check across all 13 published OSM regional packs', () => {
  const datasetsDir = path.resolve(process.cwd(), 'public/datasets');
  if (!fs.existsSync(datasetsDir)) return;

  const files = fs.readdirSync(datasetsDir).filter((f) => f.endsWith('.json.gz'));
  assert.equal(files.length, 13, 'Expected all 13 regional dataset packs in public/datasets');

  // Confirm Nunavut settlements (Iqaluit, Cambridge Bay, Kugluktuk) are inside NU
  assert.equal(isPointInRegionBoundary({ lat: 67.8277, lng: -115.1012 }, 'NU'), true);
  assert.equal(isPointInRegionBoundary({ lat: 69.1169, lng: -105.0597 }, 'NU'), true);
  assert.equal(isPointInRegionBoundary({ lat: 63.7467, lng: -68.517 }, 'NU'), true);

  for (const file of files) {
    const raw = zlib.gunzipSync(fs.readFileSync(path.join(datasetsDir, file)));
    const pack = JSON.parse(raw.toString('utf8')) as RegionalDatasetPack;
    const region = pack.regionCode as ProvinceTerritoryCode;

    let inside = 0;
    for (const loc of pack.locations) {
      if (isPointInRegionBoundary(loc.coordinates, region, 0.02)) {
        inside += 1;
      }
    }
    const coverageRatio = pack.locations.length > 0 ? inside / pack.locations.length : 1;
    // Nunavut Geofabrik clip includes ~10 coastal northern Quebec / Churchill MB POIs out of 98 total
    const minRatio = region === 'NU' ? 0.88 : 0.97;
    assert.ok(
      coverageRatio >= minRatio,
      `Expected >= ${(minRatio * 100).toFixed(0)}% of ${region} records inside boundary polygon, got ${(coverageRatio * 100).toFixed(2)}%`
    );
  }
});
