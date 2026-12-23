import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type {
  HighwayExitNode,
  HighwayServiceLocation,
  ProvinceTerritoryCode,
  RegionalDatasetManifest,
  RegionalDatasetPack,
} from '../src/types/roadahead.ts';
import {
  OSM_ATTRIBUTION,
  OSM_ODBL_LICENSE,
  REGIONAL_SOURCE_CONFIGS,
} from '../pipelines/config/regions.ts';
import { validateRegionalPackArchive } from '../pipelines/src/validatePack.ts';
import {
  checkCoordinateWithinRegionBounds,
  REGION_BOUNDS_TOLERANCE_DEG,
  REGIONAL_DATASET_BOUNDS,
} from '../src/data/regionBoundsValidation.ts';
import {
  CANADIAN_REGIONS,
  findRegionsAlongPoints,
  normalizeProvinceCode,
} from '../src/data/canadianRegions.ts';
import {
  isPointInRegionBoundary,
  REGION_BOUNDARIES,
} from '../src/data/canadianRegionBoundaries.ts';
import { validateDecompressedPack } from '../src/services/datasets/regionalDatasetManager.ts';

interface PipelineManifestDocument extends RegionalDatasetManifest {
  unavailableRegions?: Array<{
    regionCode: string;
    regionName?: string;
    reason?: string;
  }>;
}

interface CliArgs {
  dir: string;
  outDir: string;
  sourceRunId: string;
  expectedCommit: string;
  artifactName: string;
  artifactId: string | null;
  artifactDigest: string | null;
  artifactSizeBytes: number | null;
  artifactCreatedAt: string | null;
  sourceWorkflowUrl: string | null;
  sourceHeadSha: string | null;
  sourceRunStatus: string | null;
  sourceRunConclusion: string | null;
  boundaryInvestigationRunId: string | null;
  queryAuthoritativeBoundaries: boolean;
  allowBaselineDryRun: boolean;
}

type OverlapReason =
  | 'border_straddle_shared_edge'
  | 'extraction_buffer_overlap'
  | 'possible_wrong_regional_assignment'
  | 'uncertain_border_overlap';

type MisassignmentClassification =
  | 'Confirmed wrong regional assignment'
  | 'Correct assignment'
  | 'Boundary geometry issue'
  | 'Still uncertain';

interface PerRegionSnapshot {
  regionCode: ProvinceTerritoryCode;
  id: string;
  name: string | null;
  category: string;
  provinceCodeField: string | null;
  coordinates: { lat: number; lng: number };
  insideAssignedSimplifiedPoly: boolean;
  insideAssignedStrictBox: boolean;
  passesAssignedBoxTolerance: boolean;
  distanceToAssignedPolyEdgeKm: number;
  osmTagsHash: string;
}

interface OverlapRecord {
  osmKey: string;
  recordKind: 'location' | 'exit';
  osmElementType: string;
  osmElementId: number | null;
  osmElementUrl: string | null;
  idsByRegion: Record<string, string>;
  hasDifferingIds: boolean;
  hasDifferingCoords: boolean;
  maxCoordSpreadMeters: number;
  hasDifferingCategory: boolean;
  hasDifferingName: boolean;
  hasDifferingTags: boolean;
  regions: ProvinceTerritoryCode[];
  regionPairKey: string;
  category: string;
  categoryByRegion: Record<string, string>;
  name: string | null;
  nameByRegion: Record<string, string | null>;
  provinceCodeByRegion: Record<string, string | null>;
  coordinates: { lat: number; lng: number };
  exactSimplifiedPolygonRegions: ProvinceTerritoryCode[];
  padded005PolygonRegions: ProvinceTerritoryCode[];
  padded025PolygonRegions: ProvinceTerritoryCode[];
  distanceToEachRegionEdgeKm: Record<string, number>;
  addrProvinceRaw: string | null;
  addrProvinceNormalized: ProvinceTerritoryCode | null;
  firstPackWinsDefaultOrder: ProvinceTerritoryCode;
  firstPackWinsProvinceCode: string | null;
  provinceCodeDependsOnQueryOrder: boolean;
  classification: OverlapReason;
  reason: string;
  perRegion: PerRegionSnapshot[];
  osmTags: Record<string, string>;
}

interface StatCanServiceMetadata {
  serviceKey: 'cartographic_2021' | 'digital_2021';
  url: string;
  layerName: string | null;
  nativeCrs: string | null;
  license: string;
  copyrightText: string | null;
  status: 'reachable' | 'unreachable' | 'skipped';
  error: string | null;
}

interface StatCanPointMatch {
  serviceKey: 'cartographic_2021' | 'digital_2021';
  status: 'matched' | 'no_feature_returned' | 'error' | 'skipped';
  pruid: string | null;
  prname: string | null;
  preabbr: string | null;
  regionCode: ProvinceTerritoryCode | null;
  rawFeatures: Array<{
    PRUID?: string | null;
    PRNAME?: string | null;
    PRENAME?: string | null;
    PREABBR?: string | null;
  }>;
  queryUrl: string;
  error: string | null;
}

interface SuspectedMisassignmentRecord {
  focusGroup: 'qc_in_nl' | 'nl_in_qc_check' | 'yt_conservancy_bc_check';
  selectionReasons: string[];
  assignedRegion: ProvinceTerritoryCode;
  recordKind: 'location' | 'exit';
  id: string;
  osmElementType: string;
  osmElementId: number | null;
  osmElementUrl: string | null;
  name: string | null;
  category: string;
  subcategory: string | null;
  provinceCodeField: string | null;
  coordinates: { lat: number; lng: number };
  presentInRegions: ProvinceTerritoryCode[];
  strictBoxBounds: { south: number; west: number; north: number; east: number };
  insideAssignedStrictBox: boolean;
  passesAssignedBoxTolerance: boolean;
  rectBoxOffsetDeg: number;
  rectBoxOffsetKm: number;
  simplifiedPolygon: {
    exactRegions: ProvinceTerritoryCode[];
    pad005Regions: ProvinceTerritoryCode[];
    pad025Regions: ProvinceTerritoryCode[];
    insideAssignedSimplifiedPoly: boolean;
    distanceToAssignedEdgeKm: number;
    nearestOtherRegion: ProvinceTerritoryCode | null;
    distanceToNearestOtherEdgeKm: number | null;
  };
  tagSignals: {
    addrProvinceRaw: string | null;
    addrProvinceNormalized: ProvinceTerritoryCode | null;
    addrCity: string | null;
    isIn: string | null;
    boundary: string | null;
    protectionTitle: string | null;
    operator: string | null;
    brand: string | null;
  };
  authoritativeBoundaryChecks: {
    cartographic2021: StatCanPointMatch;
    digital2021: StatCanPointMatch | null;
    resolvedProvinceCode: ProvinceTerritoryCode | null;
    resolvedSource: 'cartographic_2021' | 'digital_2021' | 'none';
  };
  classification: MisassignmentClassification;
  confidence: 'high' | 'medium' | 'low';
  evidence: string[];
  smallestSafeCorrection: string;
  osmTags: Record<string, string>;
}

const ALL_REGION_CODES: ProvinceTerritoryCode[] = REGIONAL_SOURCE_CONFIGS.map(
  (r) => r.regionCode
);

// Matches CANADIAN_REGIONS order used by regionalDatasetProvider.ts -> findRegionsIntersectingBounds
const DEFAULT_PROVIDER_ORDER = new Map<ProvinceTerritoryCode, number>(
  CANADIAN_REGIONS.map((r, idx) => [r.code, idx])
);

const STATCAN_PRUID_TO_CODE: Record<string, ProvinceTerritoryCode> = {
  '10': 'NL',
  '11': 'PE',
  '12': 'NS',
  '13': 'NB',
  '24': 'QC',
  '35': 'ON',
  '46': 'MB',
  '47': 'SK',
  '48': 'AB',
  '59': 'BC',
  '60': 'YT',
  '61': 'NT',
  '62': 'NU',
};

const STATCAN_CARTO_BASE =
  'https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/0';
const STATCAN_DIGITAL_BASE =
  'https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Digital_boundary_files/MapServer/0';
const OGL_CANADA_LICENCE =
  'Open Government Licence – Canada (https://open.canada.ca/en/open-government-licence-canada)';

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function parseArgs(argv: string[]): CliArgs {
  const map = new Map<string, string>();
  let allowBaselineDryRun = false;
  let queryAuthoritativeBoundaries = false;

  for (const arg of argv) {
    if (arg === '--allow-baseline-dry-run') {
      allowBaselineDryRun = true;
      continue;
    }
    if (arg === '--query-authoritative-boundaries') {
      queryAuthoritativeBoundaries = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) {
        map.set(arg.slice(2, eq), arg.slice(eq + 1).trim());
      }
    }
  }

  const rawDir = map.get('dir');
  if (!rawDir) {
    fail('Missing required --dir=<path-to-extracted-artifact-datasets>. Refusing to guess.');
  }
  const dir = path.resolve(process.cwd(), rawDir);
  const publicDatasetsDir = path.resolve(process.cwd(), 'public/datasets');
  if (dir === publicDatasetsDir && !allowBaselineDryRun) {
    fail(
      'Refusing to read public/datasets/ without explicit --allow-baseline-dry-run flag. This workflow must never substitute public/datasets/ for the target GitHub Actions artifact.'
    );
  }

  const sourceRunId =
    map.get('source-run-id') || (allowBaselineDryRun ? 'local-baseline-dry-run' : '');
  if (!sourceRunId) {
    fail('Missing required --source-run-id=<github-actions-run-id>.');
  }

  const sizeRaw = map.get('artifact-size-bytes');
  const artifactSizeBytes =
    sizeRaw && /^\d+$/.test(sizeRaw) ? Number.parseInt(sizeRaw, 10) : null;

  return {
    dir,
    outDir: path.resolve(process.cwd(), map.get('out-dir') || 'overlap-investigation'),
    sourceRunId,
    expectedCommit: map.get('expected-commit') || '',
    artifactName: map.get('artifact-name') || 'roadahead-regional-osm-datasets',
    artifactId: map.get('artifact-id') || null,
    artifactDigest: map.get('artifact-digest') || null,
    artifactSizeBytes,
    artifactCreatedAt: map.get('artifact-created-at') || null,
    sourceWorkflowUrl: map.get('source-workflow-url') || null,
    sourceHeadSha: map.get('source-head-sha') || null,
    sourceRunStatus: map.get('source-run-status') || null,
    sourceRunConclusion: map.get('source-run-conclusion') || null,
    boundaryInvestigationRunId: map.get('boundary-investigation-run-id') || null,
    queryAuthoritativeBoundaries,
    allowBaselineDryRun,
  };
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function hashStableTags(tags: Record<string, string>): string {
  const keys = Object.keys(tags).sort();
  const payload = keys.map((k) => [k, tags[k]]);
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16);
}

function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function kmFromOffsets(lat: number, dLatDeg: number, dLngDeg: number): number {
  const latKm = dLatDeg * 111.32;
  const lngKm = dLngDeg * 111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  return Number(Math.hypot(latKm, lngKm).toFixed(3));
}

function pointToSegmentDistKm(
  lat: number,
  lng: number,
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const x1 = (lng1 - lng) * 111.32 * cosLat;
  const y1 = (lat1 - lat) * 111.32;
  const x2 = (lng2 - lng) * 111.32 * cosLat;
  const y2 = (lat2 - lat) * 111.32;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, (-x1 * dx - y1 * dy) / lenSq));
  }
  return Math.hypot(x1 + t * dx, y1 + t * dy);
}

function distanceToRegionPolygonEdgeKm(
  lat: number,
  lng: number,
  code: ProvinceTerritoryCode
): number {
  const def = REGION_BOUNDARIES[code];
  let best = Number.POSITIVE_INFINITY;
  for (const ring of def.polygons) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [y1, x1] = ring[i];
      const [y2, x2] = ring[i + 1];
      const d = pointToSegmentDistKm(lat, lng, y1, x1, y2, x2);
      if (d < best) best = d;
    }
  }
  return Number(best.toFixed(3));
}

function inc(map: Record<string, number>, key: string, by = 1): void {
  map[key] = (map[key] ?? 0) + by;
}

function mdCell(val: unknown): string {
  return String(val ?? '—')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 15000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'RoadAhead-DataQuality-Investigation/1.0 (read-only)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchStatCanMetadata(
  serviceKey: 'cartographic_2021' | 'digital_2021',
  baseUrl: string,
  enabled: boolean
): Promise<StatCanServiceMetadata> {
  if (!enabled) {
    return {
      serviceKey,
      url: baseUrl,
      layerName: null,
      nativeCrs: 'EPSG:3347 (NAD83 / Statistics Canada Lambert — not queried live)',
      license: OGL_CANADA_LICENCE,
      copyrightText: null,
      status: 'skipped',
      error: 'Live authoritative boundary query disabled (--query-authoritative-boundaries not passed).',
    };
  }
  try {
    const json = (await fetchJsonWithTimeout(`${baseUrl}?f=json`, 15000)) as {
      name?: string;
      copyrightText?: string;
      extent?: { spatialReference?: { wkid?: number; latestWkid?: number } };
      error?: { message?: string };
    };
    if (json.error) {
      throw new Error(json.error.message || 'ArcGIS REST error');
    }
    const sr = json.extent?.spatialReference;
    const wkid = sr?.latestWkid ?? sr?.wkid ?? null;
    return {
      serviceKey,
      url: baseUrl,
      layerName: json.name ?? null,
      nativeCrs: wkid ? `EPSG:${wkid}` : null,
      license: OGL_CANADA_LICENCE,
      copyrightText: json.copyrightText ?? null,
      status: 'reachable',
      error: null,
    };
  } catch (err) {
    return {
      serviceKey,
      url: baseUrl,
      layerName: null,
      nativeCrs: null,
      license: OGL_CANADA_LICENCE,
      copyrightText: null,
      status: 'unreachable',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function queryStatCanPoint(
  serviceKey: 'cartographic_2021' | 'digital_2021',
  baseUrl: string,
  lat: number,
  lng: number,
  enabled: boolean
): Promise<StatCanPointMatch> {
  const params = new URLSearchParams({
    geometry: `${lng},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'PRUID,PRNAME,PRENAME,PREABBR',
    returnGeometry: 'false',
    f: 'json',
  });
  const queryUrl = `${baseUrl}/query?${params.toString()}`;

  if (!enabled) {
    return {
      serviceKey,
      status: 'skipped',
      pruid: null,
      prname: null,
      preabbr: null,
      regionCode: null,
      rawFeatures: [],
      queryUrl,
      error: 'Live authoritative boundary query disabled.',
    };
  }

  try {
    const json = (await fetchJsonWithTimeout(queryUrl, 15000)) as {
      features?: Array<{
        attributes?: {
          PRUID?: string | number | null;
          PRNAME?: string | null;
          PRENAME?: string | null;
          PREABBR?: string | null;
        };
      }>;
      error?: { message?: string };
    };
    if (json.error) {
      throw new Error(json.error.message || 'ArcGIS REST query error');
    }
    const features = (json.features ?? []).map((f) => ({
      PRUID: f.attributes?.PRUID != null ? String(f.attributes.PRUID) : null,
      PRNAME: f.attributes?.PRNAME ?? null,
      PRENAME: f.attributes?.PRENAME ?? null,
      PREABBR: f.attributes?.PREABBR ?? null,
    }));
    if (features.length === 0) {
      return {
        serviceKey,
        status: 'no_feature_returned',
        pruid: null,
        prname: null,
        preabbr: null,
        regionCode: null,
        rawFeatures: [],
        queryUrl,
        error: null,
      };
    }
    const first = features[0];
    const mappedCode = first.PRUID ? STATCAN_PRUID_TO_CODE[first.PRUID] ?? null : null;
    return {
      serviceKey,
      status: 'matched',
      pruid: first.PRUID ?? null,
      prname: first.PRNAME ?? null,
      preabbr: first.PREABBR ?? null,
      regionCode: mappedCode,
      rawFeatures: features,
      queryUrl,
      error: null,
    };
  } catch (err) {
    return {
      serviceKey,
      status: 'error',
      pruid: null,
      prname: null,
      preabbr: null,
      regionCode: null,
      rawFeatures: [],
      queryUrl,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function classifyOverlap(params: {
  regions: ProvinceTerritoryCode[];
  exactPoly: ProvinceTerritoryCode[];
  distByRegion: Record<string, number>;
  addrProvNorm: ProvinceTerritoryCode | null;
  perRegion: PerRegionSnapshot[];
}): { classification: OverlapReason; reason: string } {
  const { regions, exactPoly, distByRegion, addrProvNorm, perRegion } = params;
  const anyOutsideBox = perRegion.some((r) => !r.insideAssignedStrictBox);
  const maxDistToAnyPresent = Math.max(...regions.map((r) => distByRegion[r] ?? 0));

  // If coordinate literally sits inside multiple simplified polygons or straddles within 1.5 km
  if (exactPoly.filter((c) => regions.includes(c)).length >= 2) {
    return {
      classification: 'border_straddle_shared_edge',
      reason: `Coordinate falls inside multiple simplified regional polygons (${exactPoly.join(', ')}).`,
    };
  }

  const inExactOne =
    exactPoly.length === 1 && regions.includes(exactPoly[0]) ? exactPoly[0] : null;
  const others = inExactOne ? regions.filter((r) => r !== inExactOne) : [];

  if (inExactOne && addrProvNorm && addrProvNorm === inExactOne && maxDistToAnyPresent > 5) {
    return {
      classification: 'possible_wrong_regional_assignment',
      reason: `Explicit addr:province="${addrProvNorm}" and simplified polygon both indicate ${inExactOne}, while secondary pack(s) [${others.join(', ')}] include the record >5 km from their simplified edge (${maxDistToAnyPresent.toFixed(2)} km).`,
    };
  }

  if (inExactOne && addrProvNorm && others.includes(addrProvNorm)) {
    return {
      classification: 'uncertain_border_overlap',
      reason: `Conflicting signals: simplified polygon indicates ${inExactOne} while OSM addr:province indicates ${addrProvNorm}. Needs authoritative boundary verification.`,
    };
  }

  if (inExactOne && maxDistToAnyPresent <= 1.5 && !anyOutsideBox) {
    return {
      classification: 'border_straddle_shared_edge',
      reason: `Within ${maxDistToAnyPresent.toFixed(2)} km of all present regions' simplified border edges — consistent with a shared-border corridor facility.`,
    };
  }

  if (inExactOne && (maxDistToAnyPresent > 5 || anyOutsideBox)) {
    return {
      classification: 'possible_wrong_regional_assignment',
      reason: `Resolves inside ${inExactOne} simplified polygon, while copy in [${others.join(', ')}] lies ${maxDistToAnyPresent.toFixed(2)} km outside that polygon${anyOutsideBox ? ' (and outside strict bounding box)' : ''}.`,
    };
  }

  if (inExactOne) {
    return {
      classification: 'extraction_buffer_overlap',
      reason: `Inside ${inExactOne} simplified polygon and within ${maxDistToAnyPresent.toFixed(2)} km of [${others.join(', ')}] — typical Geofabrik provincial extract buffer overlap.`,
    };
  }

  if (maxDistToAnyPresent <= 5) {
    return {
      classification: 'extraction_buffer_overlap',
      reason: `Outside simplified polygons (likely coastal/edge detail) but within ${maxDistToAnyPresent.toFixed(2)} km of present region edges [${regions.join(', ')}].`,
    };
  }

  return {
    classification: 'uncertain_border_overlap',
    reason: `Outside all simplified regional polygons (max edge distance ${maxDistToAnyPresent.toFixed(2)} km); requires authoritative boundary verification.`,
  };
}

function classifyMisassignment(params: {
  assignedRegion: ProvinceTerritoryCode;
  inAssignedSimplifiedPoly: boolean;
  exactSimplifiedRegions: ProvinceTerritoryCode[];
  addrProvNorm: ProvinceTerritoryCode | null;
  presentInRegions: ProvinceTerritoryCode[];
  carto: StatCanPointMatch;
  digital: StatCanPointMatch | null;
}): {
  classification: MisassignmentClassification;
  confidence: 'high' | 'medium' | 'low';
  resolvedCode: ProvinceTerritoryCode | null;
  resolvedSource: 'cartographic_2021' | 'digital_2021' | 'none';
  evidence: string[];
  smallestSafeCorrection: string;
} {
  const {
    assignedRegion,
    inAssignedSimplifiedPoly,
    exactSimplifiedRegions,
    addrProvNorm,
    presentInRegions,
    carto,
    digital,
  } = params;

  const evidence: string[] = [];
  let resolvedCode: ProvinceTerritoryCode | null = null;
  let resolvedSource: 'cartographic_2021' | 'digital_2021' | 'none' = 'none';

  if (carto.status === 'matched' && carto.regionCode) {
    resolvedCode = carto.regionCode;
    resolvedSource = 'cartographic_2021';
    evidence.push(
      `StatCan 2021 Cartographic Boundary (PR - lpr_000b21s_e) matched PRUID=${carto.pruid} (${carto.prname ?? carto.preabbr ?? carto.regionCode} -> ${carto.regionCode}).`
    );
  } else if (digital?.status === 'matched' && digital.regionCode) {
    resolvedCode = digital.regionCode;
    resolvedSource = 'digital_2021';
    evidence.push(
      `StatCan 2021 Cartographic returned ${carto.status}; StatCan 2021 Digital Boundary matched PRUID=${digital.pruid} (${digital.prname ?? digital.preabbr ?? digital.regionCode} -> ${digital.regionCode}).`
    );
  } else if (carto.status === 'skipped') {
    evidence.push(
      'Authoritative StatCan 2021 boundary query was skipped in this execution; simplified polygons alone cannot confirm contested borders.'
    );
  } else if (carto.status === 'error') {
    evidence.push(`StatCan 2021 Cartographic query failed: ${carto.error ?? 'unknown error'}.`);
  } else {
    evidence.push(
      `StatCan 2021 Cartographic returned no matching province/territory polygon${digital ? ` (Digital fallback: ${digital.status}${digital.error ? ` — ${digital.error}` : ''})` : ''}.`
    );
  }

  evidence.push(
    `Simplified polygon check (src/data/canadianRegionBoundaries.ts): exact=[${exactSimplifiedRegions.join(', ') || 'none'}]; assigned ${assignedRegion} included=${inAssignedSimplifiedPoly}.`
  );
  if (addrProvNorm) {
    evidence.push(`OSM addr:province/addr:state normalized to ${addrProvNorm}.`);
  }
  if (presentInRegions.length > 1) {
    evidence.push(`Present in multiple regional packs: [${presentInRegions.join(', ')}].`);
  }

  if (resolvedCode) {
    if (resolvedCode === assignedRegion) {
      if (!inAssignedSimplifiedPoly) {
        return {
          classification: 'Boundary geometry issue',
          confidence: 'high',
          resolvedCode,
          resolvedSource,
          evidence,
          smallestSafeCorrection: `Keep record in ${assignedRegion}. Optionally refine the simplified polygon for ${assignedRegion} in src/data/canadianRegionBoundaries.ts in a future PR — no dataset edit needed.`,
        };
      }
      return {
        classification: 'Correct assignment',
        confidence: 'high',
        resolvedCode,
        resolvedSource,
        evidence,
        smallestSafeCorrection: `No action needed; authoritative StatCan 2021 boundary confirms ${assignedRegion}.`,
      };
    }

    // Authoritative StatCan says DIFFERENT province/territory than assigned pack
    const alreadyInTarget = presentInRegions.includes(resolvedCode);
    return {
      classification: 'Confirmed wrong regional assignment',
      confidence: addrProvNorm === resolvedCode || !addrProvNorm ? 'high' : 'medium',
      resolvedCode,
      resolvedSource,
      evidence: [
        ...evidence,
        `Authoritative StatCan 2021 polygon places this coordinate in ${resolvedCode}, NOT ${assignedRegion}.`,
      ],
      smallestSafeCorrection: alreadyInTarget
        ? `Do not delete manually now. In a future pipeline update, filter/deduplicate cross-border pull-ins against authoritative StatCan/OSM admin_level=4 boundaries so only the ${resolvedCode} pack retains this record (or ensure provinceCode prefers ${resolvedCode}).`
        : `Do not auto-move now. In a future pipeline update, exclude out-of-province records from ${assignedRegion} using an authoritative StatCan/OSM admin_level=4 clip polygon and verify the record is captured by the ${resolvedCode} pack.`,
    };
  }

  // Without an authoritative polygon hit, remain strictly honest and mark Still uncertain
  return {
    classification: 'Still uncertain',
    confidence: 'low',
    resolvedCode: null,
    resolvedSource: 'none',
    evidence,
    smallestSafeCorrection:
      'Run this workflow with live StatCan 2021 boundary access or manually inspect the OSM element URL against official provincial/territorial admin_level=4 geometry before moving or excluding.',
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(args.dir) || !fs.statSync(args.dir).isDirectory()) {
    fail(`Dataset directory does not exist: ${args.dir}`);
  }
  const manifestPath = path.join(args.dir, 'manifest.json');
  const licensePath = path.join(args.dir, 'ODbL-LICENSE.txt');
  if (!fs.existsSync(manifestPath)) fail(`Missing manifest.json in ${args.dir}`);
  if (!fs.existsSync(licensePath) || fs.readFileSync(licensePath, 'utf8').trim().length === 0) {
    fail(`Missing or empty ODbL-LICENSE.txt in ${args.dir}`);
  }
  if (args.expectedCommit && args.sourceHeadSha && args.sourceHeadSha !== args.expectedCommit) {
    fail(
      `Source commit mismatch: expected ${args.expectedCommit}, actual run head_sha is ${args.sourceHeadSha}.`
    );
  }

  const manifestSha256 = sha256File(manifestPath);
  const licenseSha256 = sha256File(licensePath);
  const manifest = JSON.parse(
    fs.readFileSync(manifestPath, 'utf8')
  ) as PipelineManifestDocument;

  if (manifest.license?.id !== OSM_ODBL_LICENSE) {
    fail(`Unexpected manifest license.id: ${String(manifest.license?.id)}`);
  }
  if ((manifest.unavailableCount ?? 0) !== 0 || (manifest.unavailableRegions ?? []).length !== 0) {
    fail('Manifest reports unavailable regions — refusing partial investigation.');
  }
  if (manifest.availableCount !== ALL_REGION_CODES.length) {
    fail(`Manifest availableCount (${manifest.availableCount}) != ${ALL_REGION_CODES.length}`);
  }

  const entryByCode = new Map(manifest.regions.map((e) => [e.regionCode, e]));
  const fileHashLines: string[] = [];

  interface IndexedCopy {
    regionCode: ProvinceTerritoryCode;
    recordKind: 'location' | 'exit';
    id: string;
    osmElementType: string;
    osmElementId: number | null;
    osmElementUrl: string | null;
    name: string | null;
    category: string;
    subcategory: string | null;
    provinceCodeField: string | null;
    coordinates: { lat: number; lng: number };
    osmTags: Record<string, string>;
  }

  const copiesByOsmKey = new Map<string, IndexedCopy[]>();
  const osmKeysById = new Map<string, Set<string>>();
  const packsByRegion = new Map<ProvinceTerritoryCode, RegionalDatasetPack>();

  let rawLocationSum = 0;
  let rawExitSum = 0;
  const rawCategorySum: Record<string, number> = {};
  const uniqueCategorySet = new Map<string, Set<string>>();

  const regionChecksums: Array<{
    regionCode: ProvinceTerritoryCode;
    fileName: string;
    locations: number;
    exits: number;
    gzBytes: number;
    sha256: string;
  }> = [];

  for (const regionCode of ALL_REGION_CODES) {
    const entry = entryByCode.get(regionCode);
    const fileName = `${regionCode.toLowerCase()}.json.gz`;
    const archivePath = path.join(args.dir, fileName);
    if (!entry) fail(`Missing manifest entry for ${regionCode}`);
    if (!fs.existsSync(archivePath)) fail(`Missing archive file: ${archivePath}`);

    const archiveReport = validateRegionalPackArchive({
      archivePath,
      manifestEntry: entry,
    });
    if (!archiveReport.valid) {
      fail(`${regionCode} failed validateRegionalPackArchive: ${archiveReport.errors.join('; ')}`);
    }

    const pack = JSON.parse(
      zlib.gunzipSync(fs.readFileSync(archivePath)).toString('utf8')
    ) as RegionalDatasetPack;

    validateDecompressedPack({
      pack,
      expectedRegionCode: regionCode,
      manifestEntry: entry,
    });

    if (pack.license !== OSM_ODBL_LICENSE || pack.attribution !== OSM_ATTRIBUTION) {
      fail(`${regionCode} failed license/attribution check.`);
    }

    packsByRegion.set(regionCode, pack);
    fileHashLines.push(`${fileName}:${archiveReport.sha256}:${archiveReport.compressedBytes}`);
    rawLocationSum += pack.locations.length;
    rawExitSum += pack.exits.length;

    regionChecksums.push({
      regionCode,
      fileName,
      locations: pack.locations.length,
      exits: pack.exits.length,
      gzBytes: archiveReport.compressedBytes,
      sha256: archiveReport.sha256,
    });

    const addCopy = (
      kind: 'location' | 'exit',
      rec: HighwayServiceLocation | HighwayExitNode,
      category: string,
      subcategory: string | null,
      provinceCodeField: string | null
    ) => {
      const osmKey = `${kind}:${rec.osmElementType ?? 'node'}/${rec.osmElementId ?? rec.id}`;
      const copy: IndexedCopy = {
        regionCode,
        recordKind: kind,
        id: rec.id,
        osmElementType: rec.osmElementType ?? 'node',
        osmElementId: rec.osmElementId ?? null,
        osmElementUrl: rec.osmElementUrl ?? null,
        name: rec.name ?? null,
        category,
        subcategory,
        provinceCodeField,
        coordinates: { lat: rec.coordinates.lat, lng: rec.coordinates.lng },
        osmTags: rec.osmTags ?? {},
      };
      const list = copiesByOsmKey.get(osmKey);
      if (list) list.push(copy);
      else copiesByOsmKey.set(osmKey, [copy]);

      let idSet = osmKeysById.get(rec.id);
      if (!idSet) {
        idSet = new Set<string>();
        osmKeysById.set(rec.id, idSet);
      }
      idSet.add(osmKey);

      if (kind === 'location') {
        inc(rawCategorySum, category);
        let catSet = uniqueCategorySet.get(category);
        if (!catSet) {
          catSet = new Set<string>();
          uniqueCategorySet.set(category, catSet);
        }
        catSet.add(osmKey);
      }
    };

    for (const loc of pack.locations) {
      addCopy('location', loc, loc.category, loc.subcategory ?? null, loc.provinceCode ?? null);
    }
    for (const ex of pack.exits) {
      addCopy('exit', ex, 'motorway_junction', null, null);
    }
  }

  fileHashLines.sort();
  const combinedArchivesSha256 = crypto
    .createHash('sha256')
    .update(`${fileHashLines.join('\n')}\n`)
    .digest('hex');

  // Check for edge-case ID collisions across distinct OSM keys
  const idCollisionsAcrossDifferentOsmKeys = Array.from(osmKeysById.entries())
    .filter(([, keys]) => keys.size > 1)
    .map(([id, keys]) => ({ id, osmKeys: Array.from(keys).sort() }));

  // =========================================================================
  // INVESTIGATION 1: All multi-pack overlaps across all 13 regional packs
  // =========================================================================
  const overlaps: OverlapRecord[] = [];
  const byRegionPair: Record<
    string,
    {
      total: number;
      locations: number;
      exits: number;
      byClassification: Record<string, number>;
    }
  > = {};
  const byCategory: Record<string, number> = {};
  const byRecordKind: Record<string, number> = {};
  const byOsmElementType: Record<string, number> = {};
  const byClassification: Record<string, number> = {};

  let extraLocationCopies = 0;
  let extraExitCopies = 0;
  let differingIdCount = 0;
  let differingCoordCount = 0;
  let differingCategoryCount = 0;
  let differingNameCount = 0;
  let differingTagCount = 0;
  let orderSensitiveProvinceCount = 0;

  let uniqueLocations = 0;
  let uniqueExits = 0;
  for (const [osmKey, copies] of copiesByOsmKey.entries()) {
    const first = copies[0];
    if (first.recordKind === 'location') uniqueLocations++;
    else uniqueExits++;

    if (copies.length < 2) continue;

    // Sort copies alphabetically for pair key and deterministically pick default-provider order
    const sortedAlpha = [...copies].sort((a, b) => a.regionCode.localeCompare(b.regionCode));
    const regions = sortedAlpha.map((c) => c.regionCode);
    const regionPairKey = regions.join('-');

    const sortedProvider = [...copies].sort(
      (a, b) =>
        (DEFAULT_PROVIDER_ORDER.get(a.regionCode) ?? 99) -
        (DEFAULT_PROVIDER_ORDER.get(b.regionCode) ?? 99)
    );
    const firstWins = sortedProvider[0];

    const idsByRegion: Record<string, string> = {};
    const categoryByRegion: Record<string, string> = {};
    const nameByRegion: Record<string, string | null> = {};
    const provinceCodeByRegion: Record<string, string | null> = {};
    const tagHashes = new Set<string>();
    const perRegion: PerRegionSnapshot[] = [];
    const distByRegion: Record<string, number> = {};

    let maxCoordSpreadMeters = 0;
    for (let i = 0; i < sortedAlpha.length; i++) {
      for (let j = i + 1; j < sortedAlpha.length; j++) {
        const d = haversineMeters(sortedAlpha[i].coordinates, sortedAlpha[j].coordinates);
        if (d > maxCoordSpreadMeters) maxCoordSpreadMeters = d;
      }
    }

    for (const c of sortedAlpha) {
      idsByRegion[c.regionCode] = c.id;
      categoryByRegion[c.regionCode] = c.category;
      nameByRegion[c.regionCode] = c.name;
      provinceCodeByRegion[c.regionCode] = c.provinceCodeField;
      const tagsHash = hashStableTags(c.osmTags);
      tagHashes.add(tagsHash);

      const boxCheck = checkCoordinateWithinRegionBounds(
        c.coordinates.lat,
        c.coordinates.lng,
        REGIONAL_DATASET_BOUNDS[c.regionCode],
        REGION_BOUNDS_TOLERANCE_DEG
      );
      const inPoly = isPointInRegionBoundary(c.coordinates, c.regionCode, 0);
      const distKm = distanceToRegionPolygonEdgeKm(
        c.coordinates.lat,
        c.coordinates.lng,
        c.regionCode
      );
      distByRegion[c.regionCode] = distKm;

      perRegion.push({
        regionCode: c.regionCode,
        id: c.id,
        name: c.name,
        category: c.category,
        provinceCodeField: c.provinceCodeField,
        coordinates: c.coordinates,
        insideAssignedSimplifiedPoly: inPoly,
        insideAssignedStrictBox: boxCheck.insideStrictBounds,
        passesAssignedBoxTolerance: boxCheck.valid,
        distanceToAssignedPolyEdgeKm: distKm,
        osmTagsHash: tagsHash,
      });
    }

    const hasDifferingIds = new Set(Object.values(idsByRegion)).size > 1;
    const hasDifferingCoords = maxCoordSpreadMeters > 0.01;
    const hasDifferingCategory = new Set(Object.values(categoryByRegion)).size > 1;
    const hasDifferingName = new Set(Object.values(nameByRegion)).size > 1;
    const hasDifferingTags = tagHashes.size > 1;

    const effectiveProvs = new Set(
      sortedAlpha.map((c) => c.provinceCodeField ?? c.regionCode)
    );
    const provinceCodeDependsOnQueryOrder =
      first.recordKind === 'location' && effectiveProvs.size > 1;

    if (hasDifferingIds) differingIdCount++;
    if (hasDifferingCoords) differingCoordCount++;
    if (hasDifferingCategory) differingCategoryCount++;
    if (hasDifferingName) differingNameCount++;
    if (hasDifferingTags) differingTagCount++;
    if (provinceCodeDependsOnQueryOrder) orderSensitiveProvinceCount++;

    if (first.recordKind === 'location') extraLocationCopies += copies.length - 1;
    else extraExitCopies += copies.length - 1;

    const pt = [firstWins.coordinates];
    const exactPoly = findRegionsAlongPoints(pt, 0);
    const pad005 = findRegionsAlongPoints(pt, 0.05);
    const pad025 = findRegionsAlongPoints(pt, 0.25);
    const addrProvRaw =
      firstWins.osmTags['addr:province'] || firstWins.osmTags['addr:state'] || null;
    const addrProvNorm = normalizeProvinceCode(addrProvRaw);

    const cls = classifyOverlap({
      regions,
      exactPoly,
      distByRegion,
      addrProvNorm,
      perRegion,
    });

    inc(byCategory, firstWins.category);
    inc(byRecordKind, firstWins.recordKind);
    inc(byOsmElementType, firstWins.osmElementType);
    inc(byClassification, cls.classification);

    if (!byRegionPair[regionPairKey]) {
      byRegionPair[regionPairKey] = {
        total: 0,
        locations: 0,
        exits: 0,
        byClassification: {},
      };
    }
    byRegionPair[regionPairKey].total++;
    if (firstWins.recordKind === 'location') byRegionPair[regionPairKey].locations++;
    else byRegionPair[regionPairKey].exits++;
    inc(byRegionPair[regionPairKey].byClassification, cls.classification);

    overlaps.push({
      osmKey,
      recordKind: firstWins.recordKind,
      osmElementType: firstWins.osmElementType,
      osmElementId: firstWins.osmElementId,
      osmElementUrl: firstWins.osmElementUrl,
      idsByRegion,
      hasDifferingIds,
      hasDifferingCoords,
      maxCoordSpreadMeters: Number(maxCoordSpreadMeters.toFixed(2)),
      hasDifferingCategory,
      hasDifferingName,
      hasDifferingTags,
      regions,
      regionPairKey,
      category: firstWins.category,
      categoryByRegion,
      name: firstWins.name,
      nameByRegion,
      provinceCodeByRegion,
      coordinates: firstWins.coordinates,
      exactSimplifiedPolygonRegions: exactPoly,
      padded005PolygonRegions: pad005,
      padded025PolygonRegions: pad025,
      distanceToEachRegionEdgeKm: distByRegion,
      addrProvinceRaw: addrProvRaw,
      addrProvinceNormalized: addrProvNorm,
      firstPackWinsDefaultOrder: firstWins.regionCode,
      firstPackWinsProvinceCode: firstWins.provinceCodeField ?? firstWins.regionCode,
      provinceCodeDependsOnQueryOrder,
      classification: cls.classification,
      reason: cls.reason,
      perRegion,
      osmTags: firstWins.osmTags,
    });
  }

  overlaps.sort(
    (a, b) =>
      a.regionPairKey.localeCompare(b.regionPairKey) ||
      a.classification.localeCompare(b.classification) ||
      a.osmKey.localeCompare(b.osmKey)
  );

  // Category inflation table matching LandingPage.tsx sums
  const categoryInflation = Object.keys(rawCategorySum)
    .sort()
    .map((cat) => {
      const raw = rawCategorySum[cat];
      const unique = uniqueCategorySet.get(cat)?.size ?? raw;
      return {
        category: cat,
        rawSumAcrossPacks: raw,
        uniqueAcrossPacks: unique,
        inflationDelta: raw - unique,
      };
    })
    .filter((row) => row.inflationDelta !== 0);

  // =========================================================================
  // INVESTIGATION 2: Suspected misassignments (7 QC in NL + 1 YT conservancy in BC)
  // =========================================================================
  const suspectedCandidates: Array<{
    focusGroup: SuspectedMisassignmentRecord['focusGroup'];
    selectionReasons: string[];
    copy: IndexedCopy;
  }> = [];
  const seenCandidateKey = new Set<string>();

  const pushCandidate = (
    focusGroup: SuspectedMisassignmentRecord['focusGroup'],
    reason: string,
    copy: IndexedCopy
  ) => {
    const key = `${copy.regionCode}:${copy.recordKind}:${copy.id}`;
    if (seenCandidateKey.has(key)) {
      const existing = suspectedCandidates.find(
        (c) =>
          c.copy.regionCode === copy.regionCode &&
          c.copy.recordKind === copy.recordKind &&
          c.copy.id === copy.id
      );
      if (existing && !existing.selectionReasons.includes(reason)) {
        existing.selectionReasons.push(reason);
      }
      return;
    }
    seenCandidateKey.add(key);
    suspectedCandidates.push({ focusGroup, selectionReasons: [reason], copy });
  };

  const inspectPackForCandidates = (regionCode: ProvinceTerritoryCode) => {
    const pack = packsByRegion.get(regionCode)!;
    const scan = (
      kind: 'location' | 'exit',
      rec: HighwayServiceLocation | HighwayExitNode,
      category: string,
      subcategory: string | null,
      provinceCodeField: string | null
    ) => {
      const tags = rec.osmTags ?? {};
      const addrProvNorm = normalizeProvinceCode(
        tags['addr:province'] || tags['addr:state'] || null
      );
      const exactPoly = findRegionsAlongPoints([rec.coordinates], 0);
      const copy: IndexedCopy = {
        regionCode,
        recordKind: kind,
        id: rec.id,
        osmElementType: rec.osmElementType ?? 'node',
        osmElementId: rec.osmElementId ?? null,
        osmElementUrl: rec.osmElementUrl ?? null,
        name: rec.name ?? null,
        category,
        subcategory,
        provinceCodeField,
        coordinates: { lat: rec.coordinates.lat, lng: rec.coordinates.lng },
        osmTags: tags,
      };
      const boxCheck = checkCoordinateWithinRegionBounds(
        rec.coordinates.lat,
        rec.coordinates.lng,
        REGIONAL_DATASET_BOUNDS[regionCode],
        REGION_BOUNDS_TOLERANCE_DEG
      );

      if (regionCode === 'QC') {
        if (exactPoly.includes('NL') && !exactPoly.includes('QC')) {
          pushCandidate(
            'qc_in_nl',
            'QC pack record resolves inside simplified NL polygon (outside QC simplified polygon).',
            copy
          );
        }
        if (addrProvNorm === 'NL') {
          pushCandidate('qc_in_nl', 'QC pack record has OSM addr:province/state resolving to NL.', copy);
        }
      }

      if (regionCode === 'NL') {
        if (exactPoly.includes('QC') && !exactPoly.includes('NL')) {
          pushCandidate(
            'nl_in_qc_check',
            'NL pack record resolves inside simplified QC polygon (outside NL simplified polygon).',
            copy
          );
        }
      }

      if (regionCode === 'YT' || regionCode === 'BC') {
        const textBlob = `${rec.name ?? ''} ${tags.name ?? ''} ${tags.operator ?? ''} ${tags.description ?? ''} ${tags.protection_title ?? ''} ${tags.is_in ?? ''}`;
        const matchesConservancyOrYukon = /conservancy/i.test(textBlob) && rec.coordinates.lat >= 59.0;
        const bcMentionedInYt = regionCode === 'YT' && (exactPoly.includes('BC') || addrProvNorm === 'BC' || !boxCheck.insideStrictBounds);
        const ytMentionedInBc = regionCode === 'BC' && (exactPoly.includes('YT') || addrProvNorm === 'YT' || (/yukon/i.test(textBlob) && rec.coordinates.lat >= 59.0));

        if (regionCode === 'YT' && (matchesConservancyOrYukon || (exactPoly.includes('BC') && !exactPoly.includes('YT')) || addrProvNorm === 'BC')) {
          const reason = matchesConservancyOrYukon
            ? 'YT pack conservancy record near BC border (>=59°N).'
            : bcMentionedInYt
            ? 'YT pack record resolves inside simplified BC polygon or has addr:province=BC.'
            : 'YT pack record near BC border.';
          pushCandidate('yt_conservancy_bc_check', reason, copy);
        }

        if (regionCode === 'BC' && (matchesConservancyOrYukon || ytMentionedInBc)) {
          const reason = matchesConservancyOrYukon
            ? 'BC pack conservancy record near YT border (>=59°N).'
            : 'BC pack record resolves inside simplified YT polygon, has addr:province=YT, or references Yukon near 60°N.';
          pushCandidate('yt_conservancy_bc_check', reason, copy);
        }
      }
    };

    for (const loc of pack.locations) {
      scan('location', loc, loc.category, loc.subcategory ?? null, loc.provinceCode ?? null);
    }
    for (const ex of pack.exits) {
      scan('exit', ex, 'motorway_junction', null, null);
    }
  };

  inspectPackForCandidates('QC');
  inspectPackForCandidates('NL');
  inspectPackForCandidates('YT');
  inspectPackForCandidates('BC');

  // Query authoritative Statistics Canada 2021 boundary service metadata + each candidate point
  const statCanCartoMeta = await fetchStatCanMetadata(
    'cartographic_2021',
    STATCAN_CARTO_BASE,
    args.queryAuthoritativeBoundaries
  );
  const statCanDigitalMeta = await fetchStatCanMetadata(
    'digital_2021',
    STATCAN_DIGITAL_BASE,
    args.queryAuthoritativeBoundaries
  );

  const suspectedRecords: SuspectedMisassignmentRecord[] = [];
  for (const cand of suspectedCandidates) {
    const c = cand.copy;
    const osmKey = `${c.recordKind}:${c.osmElementType}/${c.osmElementId ?? c.id}`;
    const presentInRegions = Array.from(
      new Set((copiesByOsmKey.get(osmKey) ?? [c]).map((x) => x.regionCode))
    ).sort();

    const strictBox = REGIONAL_DATASET_BOUNDS[c.regionCode];
    const boxCheck = checkCoordinateWithinRegionBounds(
      c.coordinates.lat,
      c.coordinates.lng,
      strictBox,
      REGION_BOUNDS_TOLERANCE_DEG
    );
    const rectBoxOffsetKm = kmFromOffsets(c.coordinates.lat, boxCheck.dLatDeg, boxCheck.dLngDeg);

    const pt = [c.coordinates];
    const exactPoly = findRegionsAlongPoints(pt, 0);
    const pad005 = findRegionsAlongPoints(pt, 0.05);
    const pad025 = findRegionsAlongPoints(pt, 0.25);
    const inAssignedPoly = isPointInRegionBoundary(c.coordinates, c.regionCode, 0);
    const distAssignedKm = distanceToRegionPolygonEdgeKm(
      c.coordinates.lat,
      c.coordinates.lng,
      c.regionCode
    );

    let nearestOther: ProvinceTerritoryCode | null = null;
    let nearestOtherKm: number | null = null;
    for (const other of ALL_REGION_CODES) {
      if (other === c.regionCode) continue;
      const d = distanceToRegionPolygonEdgeKm(c.coordinates.lat, c.coordinates.lng, other);
      if (nearestOtherKm === null || d < nearestOtherKm) {
        nearestOtherKm = d;
        nearestOther = other;
      }
    }

    const addrProvRaw = c.osmTags['addr:province'] || c.osmTags['addr:state'] || null;
    const addrProvNorm = normalizeProvinceCode(addrProvRaw);

    const cartoMatch = await queryStatCanPoint(
      'cartographic_2021',
      STATCAN_CARTO_BASE,
      c.coordinates.lat,
      c.coordinates.lng,
      args.queryAuthoritativeBoundaries
    );

    let digitalMatch: StatCanPointMatch | null = null;
    if (
      args.queryAuthoritativeBoundaries &&
      cartoMatch.status !== 'matched'
    ) {
      digitalMatch = await queryStatCanPoint(
        'digital_2021',
        STATCAN_DIGITAL_BASE,
        c.coordinates.lat,
        c.coordinates.lng,
        true
      );
    }

    const cls = classifyMisassignment({
      assignedRegion: c.regionCode,
      inAssignedSimplifiedPoly: inAssignedPoly,
      exactSimplifiedRegions: exactPoly,
      addrProvNorm,
      presentInRegions,
      carto: cartoMatch,
      digital: digitalMatch,
    });

    suspectedRecords.push({
      focusGroup: cand.focusGroup,
      selectionReasons: cand.selectionReasons,
      assignedRegion: c.regionCode,
      recordKind: c.recordKind,
      id: c.id,
      osmElementType: c.osmElementType,
      osmElementId: c.osmElementId,
      osmElementUrl: c.osmElementUrl,
      name: c.name,
      category: c.category,
      subcategory: c.subcategory,
      provinceCodeField: c.provinceCodeField,
      coordinates: c.coordinates,
      presentInRegions,
      strictBoxBounds: strictBox,
      insideAssignedStrictBox: boxCheck.insideStrictBounds,
      passesAssignedBoxTolerance: boxCheck.valid,
      rectBoxOffsetDeg: Number(boxCheck.maxOffsetDeg.toFixed(6)),
      rectBoxOffsetKm,
      simplifiedPolygon: {
        exactRegions: exactPoly,
        pad005Regions: pad005,
        pad025Regions: pad025,
        insideAssignedSimplifiedPoly: inAssignedPoly,
        distanceToAssignedEdgeKm: distAssignedKm,
        nearestOtherRegion: nearestOther,
        distanceToNearestOtherEdgeKm: nearestOtherKm,
      },
      tagSignals: {
        addrProvinceRaw: addrProvRaw,
        addrProvinceNormalized: addrProvNorm,
        addrCity:
          c.osmTags['addr:city'] || c.osmTags['addr:town'] || c.osmTags['addr:village'] || null,
        isIn: c.osmTags.is_in || null,
        boundary: c.osmTags.boundary || null,
        protectionTitle: c.osmTags.protection_title || null,
        operator: c.osmTags.operator || null,
        brand: c.osmTags.brand || null,
      },
      authoritativeBoundaryChecks: {
        cartographic2021: cartoMatch,
        digital2021: digitalMatch,
        resolvedProvinceCode: cls.resolvedCode,
        resolvedSource: cls.resolvedSource,
      },
      classification: cls.classification,
      confidence: cls.confidence,
      evidence: cls.evidence,
      smallestSafeCorrection: cls.smallestSafeCorrection,
      osmTags: c.osmTags,
    });
  }

  suspectedRecords.sort(
    (a, b) =>
      a.focusGroup.localeCompare(b.focusGroup) ||
      a.assignedRegion.localeCompare(b.assignedRegion) ||
      a.id.localeCompare(b.id)
  );

  const suspectedByClass: Record<string, number> = {};
  for (const r of suspectedRecords) inc(suspectedByClass, r.classification);

  const appCodeAudit = {
    verifiedFromRepoCode: true,
    storageLayer: {
      file: 'src/services/storage/regionalDatasetDb.ts',
      behavior:
        'Stores each regional pack separately in IndexedDB store "regional_records" keyed by regionCode, with metadata recordCount/exitCount per pack (lines 250-251). No cross-pack deduplication at storage or install time.',
    },
    validationLayer: {
      file: 'src/services/datasets/regionalDatasetManager.ts',
      function: 'validateDecompressedPack (lines 148-209)',
      behavior: 'Enforces uniqueness of id and OSM element key within a single pack only.',
    },
    queryLayer: {
      file: 'src/services/providers/regionalDatasetProvider.ts',
      functions: [
        'fetchInBounds (lines 161-277; seenLocs lines 184/215-216, seenExits lines 185/230-231)',
        'fetchAlongRoute (lines 279-400; seenLocs lines 308/329-330, seenExits lines 309/348-349)',
        'detectRegionsForBounds (lines 62-78)',
      ],
      deduplicatesIdenticalIds: true,
      tieBreakRule:
        'First-pack-wins by coverage.installedRegions order (explicitRegion first if provided, otherwise CANADIAN_REGIONS order).',
      subtleSideEffect:
        'loc.provinceCode ?? regionCode (lines 219, 333) depends on which pack happened to be queried first when provinceCode is null/undefined in the pack.',
    },
    compositeMergeLayer: {
      file: 'src/services/providers/compositeServiceProvider.ts',
      functions: [
        'normalizeDedupKey (lines 23-33)',
        'deduplicateLocations (lines 35-50)',
        'deduplicateExits (lines 52-71)',
      ],
      behavior:
        'Deduplicates regional packs merged with live Overpass results using exact /^(osm|exit)-(node|way|relation)-\\d+$/ id, otherwise rounded 4dp lat,lng:name.',
    },
    conservativeDedupLayer: {
      files: [
        'src/services/locationService.ts (line 214, enrichLocationsWithContext non-route path)',
        'src/services/routeIntelligence.ts (line 1092, applyRouteIntelligenceToStops route path)',
        'src/services/stopDeduplication.ts (lines 459-520, deduplicateConservativeLocations)',
      ],
      behavior:
        'Conservatively merges matching location records; exits are NOT passed through deduplicateConservativeLocations (only exact-ID deduplicated in regionalDatasetProvider and compositeServiceProvider).',
    },
    userFacingImpact: {
      duplicateMapMarkers:
        'NO for identical OSM IDs (src/components/map/CanadaMap.tsx lines 267-324 renders already-deduplicated locations and exits).',
      duplicateExploreListEntries:
        'NO for identical OSM IDs (src/components/views/MapExploreView.tsx lines 258-283, 830-897; React keys use loc.id and exit.id).',
      duplicateSearchResults:
        'NO for identical OSM IDs (src/components/views/SearchView.tsx lines 55-68, 234-297 filters already-deduplicated locations).',
      inflatedMapCategoryCounts:
        'NO for identical OSM IDs (MapExploreView.tsx categoryCounts lines 258-276 counts deduplicated scopedLocations).',
      inflatedLandingPageTotals:
        'YES — src/components/views/LandingPage.tsx (lines 141-153) sums manifest.regions recordCount, exitCount, and recordsByCategory directly across all 13 packs without cross-region deduplication.',
      perRegionSettingsCounts:
        'Raw per-pack counts (src/components/settings/RegionalDatasetsSection.tsx line 317 and LandingPage.tsx lines 823-826) include border pull-ins present inside each pack.',
    },
  };

  const qcInNlRecords = suspectedRecords.filter((r) => r.focusGroup === 'qc_in_nl');
  const ytBcRecords = suspectedRecords.filter((r) => r.focusGroup === 'yt_conservancy_bc_check');
  const nlInQcRecords = suspectedRecords.filter((r) => r.focusGroup === 'nl_in_qc_check');

  const reportJson = {
    schemaVersion: 1,
    investigationMode: 'read_only_overlaps_and_misassignments',
    generatedAt: new Date().toISOString(),
    source: {
      repository: 'hannanrathore/Roadahead',
      sourceRunId: args.sourceRunId,
      boundaryInvestigationRunId: args.boundaryInvestigationRunId,
      expectedCommit: args.expectedCommit || null,
      actualHeadSha: args.sourceHeadSha,
      artifactName: args.artifactName,
      artifactId: args.artifactId,
      artifactDigest: args.artifactDigest,
      artifactSizeBytes: args.artifactSizeBytes,
      artifactCreatedAt: args.artifactCreatedAt,
      sourceWorkflowUrl: args.sourceWorkflowUrl,
      sourceRunStatus: args.sourceRunStatus,
      sourceRunConclusion: args.sourceRunConclusion,
      isLocalBaselineDryRun: args.allowBaselineDryRun,
      manifestSha256,
      licenseFileSha256: licenseSha256,
      combinedArchivesSha256,
    },
    authoritativeBoundarySources: {
      censusYear: 2021,
      license: OGL_CANADA_LICENCE,
      queryInputCrs: 'EPSG:4326 (WGS84)',
      cartographic2021: statCanCartoMeta,
      digital2021: statCanDigitalMeta,
    },
    investigation1_multiPackOverlaps: {
      totals: {
        rawSumLocationsAcross13Packs: rawLocationSum,
        uniqueLocationsAcross13Packs: uniqueLocations,
        extraDuplicateLocationCopies: extraLocationCopies,
        rawSumExitsAcross13Packs: rawExitSum,
        uniqueExitsAcross13Packs: uniqueExits,
        extraDuplicateExitCopies: extraExitCopies,
        uniqueOverlappingOsmRecords: overlaps.length,
        totalExtraCopiesInflatingManifestSum: extraLocationCopies + extraExitCopies,
        idCollisionsAcrossDifferentOsmKeys: idCollisionsAcrossDifferentOsmKeys.length,
        overlapsWithDifferingIds: differingIdCount,
        overlapsWithDifferingCoords: differingCoordCount,
        overlapsWithDifferingCategory: differingCategoryCount,
        overlapsWithDifferingName: differingNameCount,
        overlapsWithDifferingTags: differingTagCount,
        overlapsWithOrderSensitiveProvinceCode: orderSensitiveProvinceCount,
      },
      landingPageCategoryInflation: categoryInflation,
      byRegionPair,
      byCategory,
      byRecordKind,
      byOsmElementType,
      byClassification,
      idCollisionsAcrossDifferentOsmKeys,
      appDeduplicationAudit: appCodeAudit,
      records: overlaps,
    },
    investigation2_suspectedMisassignments: {
      totals: {
        totalCandidatesInspected: suspectedRecords.length,
        qcInNlCount: qcInNlRecords.length,
        ytConservancyBcCount: ytBcRecords.length,
        nlInQcCrossCheckCount: nlInQcRecords.length,
        byClassification: suspectedByClass,
      },
      records: suspectedRecords,
    },
    investigation3_recommendedNextSteps: [
      'No production files, datasets, or extraction pipelines were modified in this read-only investigation.',
      `Landing page headline counts (src/components/views/LandingPage.tsx:141-153) sum raw per-pack manifest totals and are inflated by ${extraLocationCopies} location copies and ${extraExitCopies} exit copies. Smallest safe fix: add optional deduplicated unique counts to manifest.json in a future pipeline update (keeping per-pack counts for offline download size accuracy).`,
      'Regional query deduplication already prevents duplicate map markers, Explore list rows, category counts, and Search results for identical OSM IDs. Smallest safe fix for provinceCode tie-breaking: preserve authoritative provinceCode during build or prefer the pack matching the authoritative polygon.',
      'For any record marked "Confirmed wrong regional assignment" by Statistics Canada 2021 boundaries, do not manually delete it from a built archive. In a future pipeline update, clip or tag out-of-province records against an authoritative StatCan/OSM admin_level=4 boundary polygon during build.',
      'For records marked "Boundary geometry issue", leave the dataset pack unchanged and optionally refine simplified polygon rings in src/data/canadianRegionBoundaries.ts.',
      'For records marked "Still uncertain", inspect the OSM element URL and official admin_level=4 boundary manually before changing assignment.',
    ],
    regionChecksums,
  };

  // Markdown summary
  const md: string[] = [];
  md.push('# RoadAhead — Multi-Pack Overlaps & Suspected Misassignments Report');
  md.push('');
  md.push(`- **Generated:** ${reportJson.generatedAt}`);
  md.push(`- **Source Run ID:** \`${args.sourceRunId}\``);
  if (args.boundaryInvestigationRunId) {
    md.push(`- **Boundary Investigation Run ID:** \`${args.boundaryInvestigationRunId}\``);
  }
  md.push(`- **Source Commit SHA:** \`${args.sourceHeadSha ?? 'unknown'}\``);
  md.push(`- **Artifact Name:** \`${args.artifactName}\``);
  if (args.artifactId) md.push(`- **Artifact ID:** \`${args.artifactId}\``);
  md.push(`- **Artifact Digest:** ${args.artifactDigest ? `\`${args.artifactDigest}\`` : '_not provided_'}`);
  md.push(`- **Manifest SHA-256:** \`${manifestSha256}\``);
  md.push(`- **Combined Archives SHA-256:** \`${combinedArchivesSha256}\``);
  if (args.allowBaselineDryRun) {
    md.push('');
    md.push('> **WARNING:** Local `--allow-baseline-dry-run` smoke test — NOT GitHub Actions run `50920911899`.');
  }
  md.push('');

  md.push('## 1. Multi-Pack Overlap Summary');
  md.push('');
  md.push('| Metric | Count |');
  md.push('|---|---:|');
  md.push(`| Raw sum of locations across 13 packs | ${rawLocationSum.toLocaleString()} |`);
  md.push(`| Unique OSM locations across 13 packs | ${uniqueLocations.toLocaleString()} |`);
  md.push(`| Extra duplicate location copies | **${extraLocationCopies.toLocaleString()}** |`);
  md.push(`| Raw sum of exits across 13 packs | ${rawExitSum.toLocaleString()} |`);
  md.push(`| Unique OSM exits across 13 packs | ${uniqueExits.toLocaleString()} |`);
  md.push(`| Extra duplicate exit copies | **${extraExitCopies.toLocaleString()}** |`);
  md.push(`| **Unique OSM records appearing in 2+ packs** | **${overlaps.length.toLocaleString()}** |`);
  md.push(`| Overlaps with differing \`id\` strings across packs | ${differingIdCount} |`);
  md.push(`| Overlaps with differing coordinates (>0.01 m) | ${differingCoordCount} |`);
  md.push(`| Overlaps with differing categories | ${differingCategoryCount} |`);
  md.push(`| Overlaps with differing names | ${differingNameCount} |`);
  md.push(`| Overlaps with differing OSM tags | ${differingTagCount} |`);
  md.push(`| Overlaps where \`provinceCode\` depends on query order | ${orderSensitiveProvinceCount} |`);
  md.push(`| Distinct OSM elements colliding on same \`id\` | ${idCollisionsAcrossDifferentOsmKeys.length} |`);
  md.push('');

  md.push('### Overlaps by Classification');
  md.push('');
  md.push('| Classification | Count |');
  md.push('|---|---:|');
  for (const [k, v] of Object.entries(byClassification).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${k}\` | ${v} |`);
  }
  md.push('');

  md.push('### Overlaps by Region Pair');
  md.push('');
  md.push('| Region Pair | Total | Locations | Exits | Border Straddle | Buffer Overlap | Possible Wrong Assignment | Uncertain |');
  md.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const [pair, stats] of Object.entries(byRegionPair).sort((a, b) => b[1].total - a[1].total)) {
    md.push(
      `| \`${pair}\` | ${stats.total} | ${stats.locations} | ${stats.exits} | ${stats.byClassification.border_straddle_shared_edge ?? 0} | ${stats.byClassification.extraction_buffer_overlap ?? 0} | ${stats.byClassification.possible_wrong_regional_assignment ?? 0} | ${stats.byClassification.uncertain_border_overlap ?? 0} |`
    );
  }
  md.push('');

  md.push('### Overlaps by Category & Record Type');
  md.push('');
  md.push('| Category | Overlapping Unique Records | Raw Manifest Sum | Unique Count | Landing Page Inflation |');
  md.push('|---|---:|---:|---:|---:|');
  const inflByCat = new Map(categoryInflation.map((r) => [r.category, r]));
  for (const [cat, count] of Object.entries(byCategory).sort((a, b) => b[1] - a[1])) {
    const inf = inflByCat.get(cat);
    md.push(
      `| \`${cat}\` | ${count} | ${inf ? inf.rawSumAcrossPacks.toLocaleString() : '—'} | ${inf ? inf.uniqueAcrossPacks.toLocaleString() : '—'} | ${inf ? `+${inf.inflationDelta}` : '—'} |`
    );
  }
  md.push('');
  md.push(`- **By record kind:** ${Object.entries(byRecordKind).map(([k, v]) => `\`${k}\`: ${v}`).join(', ') || 'none'}`);
  md.push(`- **By OSM element type:** ${Object.entries(byOsmElementType).map(([k, v]) => `\`${k}\`: ${v}`).join(', ') || 'none'}`);
  md.push('');

  md.push('### Application Deduplication & User-Facing Impact (Verified in Code)');
  md.push('');
  md.push('- **Storage / Install:** `src/services/storage/regionalDatasetDb.ts` stores packs separately by `regionCode`; `validateDecompressedPack` (`src/services/datasets/regionalDatasetManager.ts:148-209`) checks uniqueness per pack only.');
  md.push('- **Multi-pack Queries:** `src/services/providers/regionalDatasetProvider.ts` deduplicates identical `id`s via `seenLocs` / `seenExits` in both `fetchInBounds` (`lines 161-277`) and `fetchAlongRoute` (`lines 279-400`) using **first-pack-wins** order (`detectRegionsForBounds`, `lines 62-78`).');
  md.push('- **Live Merge & Conservative Dedup:** `compositeServiceProvider.ts` (`normalizeDedupKey`, `deduplicateLocations`, `deduplicateExits`, `lines 23-71`) merges packs with live Overpass; `locationService.ts:214` and `routeIntelligence.ts:1092` run `deduplicateConservativeLocations` (`stopDeduplication.ts:459-520`) on locations only (not exits).');
  md.push(`- **Duplicate map markers / list rows / search results / map category counts:** **No** for identical OSM IDs (\`CanadaMap.tsx:267-324\`, \`MapExploreView.tsx:258-283,830-897\`, \`SearchView.tsx:55-68,234-297\`). Note: \`provinceCode ?? regionCode\` (\`regionalDatasetProvider.ts:219,333\`) depends on pack iteration order for ${orderSensitiveProvinceCount} overlapping location record(s).`);
  md.push(`- **Inflated national totals:** **Yes** — \`src/components/views/LandingPage.tsx:141-153\` sums raw per-pack \`recordCount\`, \`exitCount\`, and \`recordsByCategory\` across all 13 manifest entries (inflated by **+${extraLocationCopies}** locations and **+${extraExitCopies}** exits in this artifact).`);
  md.push('');

  md.push('## 2. Suspected Regional Misassignments');
  md.push('');
  md.push('### Authoritative Boundary Source');
  md.push('');
  md.push(`- **Cartographic 2021:** \`${STATCAN_CARTO_BASE}\` — status: \`${statCanCartoMeta.status}\`${statCanCartoMeta.layerName ? ` (\`${statCanCartoMeta.layerName}\`)` : ''}, native CRS: \`${statCanCartoMeta.nativeCrs ?? 'unknown'}\`, licence: ${OGL_CANADA_LICENCE}${statCanCartoMeta.error ? ` (error: ${statCanCartoMeta.error})` : ''}`);
  md.push(`- **Digital 2021 (fallback for coastal/no-hit):** \`${STATCAN_DIGITAL_BASE}\` — status: \`${statCanDigitalMeta.status}\`${statCanDigitalMeta.layerName ? ` (\`${statCanDigitalMeta.layerName}\`)` : ''}, native CRS: \`${statCanDigitalMeta.nativeCrs ?? 'unknown'}\`${statCanDigitalMeta.error ? ` (error: ${statCanDigitalMeta.error})` : ''}`);
  md.push(`- **Query CRS:** \`EPSG:4326\` (WGS84) | **Candidates inspected:** **${suspectedRecords.length}** (\`qc_in_nl\`: ${qcInNlRecords.length}, \`yt_conservancy_bc_check\`: ${ytBcRecords.length}, \`nl_in_qc_check\`: ${nlInQcRecords.length})`);
  md.push('');

  md.push('| Group | Assigned | OSM ID | Name | Category | Lat, Lng | Simplified Poly | StatCan 2021 | Classification | Packs |');
  md.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of suspectedRecords) {
    const statLabel = r.authoritativeBoundaryChecks.resolvedProvinceCode
      ? `${r.authoritativeBoundaryChecks.resolvedProvinceCode} (${r.authoritativeBoundaryChecks.resolvedSource})`
      : `${r.authoritativeBoundaryChecks.cartographic2021.status}`;
    md.push(
      `| \`${r.focusGroup}\` | \`${r.assignedRegion}\` | \`${r.osmElementType}/${r.osmElementId ?? r.id}\` | ${mdCell(r.name)} | \`${r.category}\` | \`${r.coordinates.lat.toFixed(6)}, ${r.coordinates.lng.toFixed(6)}\` | \`${r.simplifiedPolygon.exactRegions.join(',') || 'none'}\` | \`${statLabel}\` | **${r.classification}** | \`${r.presentInRegions.join(',')}\` |`
    );
  }
  md.push('');

  md.push('## 3. Recommended Smallest Safe Corrective Actions');
  md.push('');
  for (let i = 0; i < reportJson.investigation3_recommendedNextSteps.length; i++) {
    md.push(`${i + 1}. ${reportJson.investigation3_recommendedNextSteps[i]}`);
  }
  md.push('');
  md.push('Full record-level JSON (including all overlapping records, per-region comparisons, and original OSM tags for all overlaps and suspected misassignments) is attached in `OVERLAP_AND_MISASSIGNMENT_REPORT.json`.');

  fs.mkdirSync(args.outDir, { recursive: true });
  const jsonPath = path.join(args.outDir, 'OVERLAP_AND_MISASSIGNMENT_REPORT.json');
  const mdPath = path.join(args.outDir, 'OVERLAP_AND_MISASSIGNMENT_REPORT.md');
  fs.writeFileSync(jsonPath, `${JSON.stringify(reportJson, null, 2)}\n`, 'utf8');
  fs.writeFileSync(mdPath, `${md.join('\n')}\n`, 'utf8');

  console.log(
    `OK: Wrote ${jsonPath} and ${mdPath} (${overlaps.length} overlapping OSM records, ${suspectedRecords.length} suspected misassignment candidates).`
  );
}

main().catch((err) => {
  console.error(`FAIL: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
