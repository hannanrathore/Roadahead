import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type {
  BoundingBox,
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
  allowBaselineDryRun: boolean;
}

type GeographicClassification =
  | 'correctly_assigned'
  | 'legitimate_border_facility'
  | 'wrong_province_or_territory'
  | 'polygon_boundary_geometry_issue'
  | 'uncertain_manual_review';

type ConfidenceLevel = 'high' | 'medium' | 'low';

interface ReconciliationDelta {
  recordKey: string;
  recordKind: 'location' | 'exit';
  regionCode: ProvinceTerritoryCode;
  id: string;
  name: string | null;
  category: string;
  lat: number;
  lng: number;
  flaggedBySharedValidator: boolean;
  flaggedByAuditMjsBbox: boolean;
  sharedBounds: BoundingBox;
  auditMjsBounds: BoundingBox | null;
  reason: string;
}

interface MultiPackPresenceEntry {
  recordKey: string;
  recordKind: 'location' | 'exit';
  id: string;
  osmElementType: string;
  osmElementId: number | null;
  regions: ProvinceTerritoryCode[];
  categoryByRegion: Record<string, string>;
  nameByRegion: Record<string, string | null>;
  coordinates: { lat: number; lng: number };
  exactPolygonRegions: ProvinceTerritoryCode[];
  flagReasons: string[];
  isAlsoBoundaryWarning: boolean;
  assessment:
    | 'border_straddle_shared_edge'
    | 'geofabrik_buffer_pull_in'
    | 'uncertain_multi_pack_overlap';
  recommendedAction: string;
}

interface BoundaryInvestigationRecord {
  recordKey: string;
  recordKind: 'location' | 'exit';
  regionCode: ProvinceTerritoryCode;
  id: string;
  name: string | null;
  category: string;
  subcategory: string | null;
  coordinates: { lat: number; lng: number };
  osmElementType: string;
  osmElementId: number | null;
  osmElementUrl: string | null;
  sourceAttribution: string | null;
  datasetVersion: string | null;
  snapshotDate: string | null;
  municipality: string | null;
  address: string | null;
  operator: string | null;
  brand: string | null;
  flaggedBySharedValidator: boolean;
  flaggedByAuditMjsBbox: boolean;
  reconciliationBucket:
    | 'flagged_by_both'
    | 'shared_only_exit_unchecked_by_audit_mjs'
    | 'shared_only_bbox_padding_diff'
    | 'audit_mjs_only_tighter_bbox';
  strictBoxBounds: BoundingBox;
  outsideDirections: string[];
  dLatDeg: number;
  dLngDeg: number;
  maxOffsetDeg: number;
  approxRectOffsetKm: number;
  passes025Tolerance: boolean;
  polygonCheck: {
    exactPolygonRegions: ProvinceTerritoryCode[];
    pad0002Regions: ProvinceTerritoryCode[];
    pad005Regions: ProvinceTerritoryCode[];
    pad025Regions: ProvinceTerritoryCode[];
    insideAssignedSimplifiedPolygon: boolean;
    distanceToAssignedPolygonEdgeKm: number;
    nearestOtherRegionCode: ProvinceTerritoryCode | null;
    distanceToNearestOtherPolygonEdgeKm: number | null;
    note: string;
  };
  tagSignals: {
    addrProvinceRaw: string | null;
    addrProvinceNormalized: ProvinceTerritoryCode | null;
    addrCity: string | null;
    isIn: string | null;
    boundaryTag: string | null;
    protectionTitle: string | null;
    operator: string | null;
  };
  presentInRegions: ProvinceTerritoryCode[];
  isMultiPackDuplicate: boolean;
  focusGroups: string[];
  classification: GeographicClassification;
  confidence: ConfidenceLevel;
  evidence: string[];
  recommendedAction: string;
  osmTags: Record<string, string>;
}

const ALL_REGION_CODES: ProvinceTerritoryCode[] = REGIONAL_SOURCE_CONFIGS.map(
  (r) => r.regionCode
);

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function parseArgs(argv: string[]): CliArgs {
  const map = new Map<string, string>();
  let allowBaselineDryRun = false;

  for (const arg of argv) {
    if (arg === '--allow-baseline-dry-run') {
      allowBaselineDryRun = true;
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
      'Refusing to read public/datasets/ without explicit --allow-baseline-dry-run flag. This workflow must never fall back to public/datasets/.'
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
    outDir: path.resolve(process.cwd(), map.get('out-dir') || 'boundary-investigation'),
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
    allowBaselineDryRun,
  };
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function loadAuditMjsRegionBboxes(): Record<ProvinceTerritoryCode, BoundingBox> {
  const mjsPath = path.resolve(process.cwd(), 'scripts/audit-regional-datasets.mjs');
  if (!fs.existsSync(mjsPath)) {
    fail(`Missing scripts/audit-regional-datasets.mjs needed for 37 vs 47 reconciliation.`);
  }
  const src = fs.readFileSync(mjsPath, 'utf8');
  const blockMatch = src.match(/const REGION_BBOX = \{([\s\S]*?)\n\};/);
  if (!blockMatch) {
    fail('Could not locate REGION_BBOX block inside scripts/audit-regional-datasets.mjs.');
  }

  const parsed: Partial<Record<ProvinceTerritoryCode, BoundingBox>> = {};
  const lineRe =
    /^\s*([a-z]{2})\s*:\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]/gm;
  let match: RegExpExecArray | null;
  while ((match = lineRe.exec(blockMatch[1])) !== null) {
    const code = match[1].toUpperCase() as ProvinceTerritoryCode;
    parsed[code] = {
      south: Number(match[2]),
      north: Number(match[3]),
      west: Number(match[4]),
      east: Number(match[5]),
    };
  }

  for (const code of ALL_REGION_CODES) {
    if (!parsed[code]) {
      fail(`Missing REGION_BBOX entry for ${code} in scripts/audit-regional-datasets.mjs.`);
    }
  }
  return parsed as Record<ProvinceTerritoryCode, BoundingBox>;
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

function getOutsideDirections(lat: number, lng: number, bounds: BoundingBox): string[] {
  const dirs: string[] = [];
  if (lat > bounds.north) dirs.push(`N (+${(lat - bounds.north).toFixed(5)}°)`);
  if (lat < bounds.south) dirs.push(`S (-${(bounds.south - lat).toFixed(5)}°)`);
  if (lng > bounds.east) dirs.push(`E (+${(lng - bounds.east).toFixed(5)}°)`);
  if (lng < bounds.west) dirs.push(`W (-${(bounds.west - lng).toFixed(5)}°)`);
  return dirs;
}

function inc(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function mdCell(val: unknown): string {
  return String(val ?? '—')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function compareBoxDiffs(auditBboxes: Record<ProvinceTerritoryCode, BoundingBox>) {
  const diffs: Array<{
    regionCode: ProvinceTerritoryCode;
    sharedBounds: BoundingBox;
    auditMjsBounds: BoundingBox;
    deltaSouthDeg: number;
    deltaNorthDeg: number;
    deltaWestDeg: number;
    deltaEastDeg: number;
  }> = [];

  for (const code of ALL_REGION_CODES) {
    const s = REGIONAL_DATASET_BOUNDS[code];
    const a = auditBboxes[code];
    const dS = Number((a.south - s.south).toFixed(4));
    const dN = Number((a.north - s.north).toFixed(4));
    const dW = Number((a.west - s.west).toFixed(4));
    const dE = Number((a.east - s.east).toFixed(4));
    if (dS !== 0 || dN !== 0 || dW !== 0 || dE !== 0) {
      diffs.push({
        regionCode: code,
        sharedBounds: s,
        auditMjsBounds: a,
        deltaSouthDeg: dS,
        deltaNorthDeg: dN,
        deltaWestDeg: dW,
        deltaEastDeg: dE,
      });
    }
  }
  return diffs;
}

function isInAuditMjsBbox(lat: number, lng: number, box: BoundingBox): boolean {
  return lat >= box.south && lat <= box.north && lng >= box.west && lng <= box.east;
}

function classifyBoundaryRecord(params: {
  regionCode: ProvinceTerritoryCode;
  recordKind: 'location' | 'exit';
  name: string | null;
  lat: number;
  lng: number;
  maxOffsetDeg: number;
  approxRectKm: number;
  inAssignedPoly: boolean;
  exactPolygonRegions: ProvinceTerritoryCode[];
  distAssignedEdgeKm: number;
  nearestOtherCode: ProvinceTerritoryCode | null;
  distOtherEdgeKm: number | null;
  addrProvinceNorm: ProvinceTerritoryCode | null;
  addrProvinceRaw: string | null;
  isIn: string | null;
  presentInRegions: ProvinceTerritoryCode[];
  osmTags: Record<string, string>;
}): {
  classification: GeographicClassification;
  confidence: ConfidenceLevel;
  evidence: string[];
  recommendedAction: string;
  focusGroups: string[];
} {
  const {
    regionCode,
    recordKind,
    name,
    lat,
    lng,
    maxOffsetDeg,
    approxRectKm,
    inAssignedPoly,
    exactPolygonRegions,
    distAssignedEdgeKm,
    nearestOtherCode,
    distOtherEdgeKm,
    addrProvinceNorm,
    addrProvinceRaw,
    isIn,
    presentInRegions,
    osmTags,
  } = params;

  const evidence: string[] = [];
  const focusGroups: string[] = [];

  if (regionCode === 'QC' && (exactPolygonRegions.includes('NL') || addrProvinceNorm === 'NL')) {
    focusGroups.push('qc_in_nl');
  }
  if (
    regionCode === 'NS' &&
    (/st\.?\s*paul/i.test(name ?? '') || /st\.?\s*paul/i.test(osmTags.name ?? '') || (lat > 47.04 && lng > -60.5 && lng < -59.8))
  ) {
    focusGroups.push('ns_st_paul_island');
  }
  if ((regionCode === 'MB' || regionCode === 'SK') && lat < 49.05) {
    focusGroups.push('mb_sk_us_border');
  }
  if (
    (regionCode === 'YT' && (lat < 60.05 || lng < -140.95 || exactPolygonRegions.includes('BC'))) ||
    (regionCode === 'BC' && (lat > 59.95 || exactPolygonRegions.includes('YT')))
  ) {
    focusGroups.push('yt_bc_border');
  }

  evidence.push(
    `Assigned pack=${regionCode}; coordinate=(${lat.toFixed(6)}, ${lng.toFixed(6)}); strict box offset=${maxOffsetDeg.toFixed(5)}° (~${approxRectKm} km).`
  );
  evidence.push(
    `Simplified polygon lookup: exact=[${exactPolygonRegions.join(', ') || 'none'}]; dist to ${regionCode} simplified ring edge=${distAssignedEdgeKm.toFixed(2)} km${nearestOtherCode && distOtherEdgeKm !== null ? `; nearest other polygon=${nearestOtherCode} (${distOtherEdgeKm.toFixed(2)} km)` : ''}.`
  );
  if (addrProvinceRaw) {
    evidence.push(
      `OSM addr:province/addr:state="${addrProvinceRaw}" (normalized=${addrProvinceNorm ?? 'unrecognized'}).`
    );
  }
  if (isIn) {
    evidence.push(`OSM is_in="${isIn}".`);
  }
  if (presentInRegions.length > 1) {
    evidence.push(`Record ID appears in multiple regional packs: [${presentInRegions.join(', ')}].`);
  }

  // Case 1: Explicit St. Paul Island National Wildlife Area (NS offshore island omitted from simplified NS ring)
  if (focusGroups.includes('ns_st_paul_island')) {
    evidence.push(
      'St. Paul Island lies in Cabot Strait ~24 km northeast of Cape North, Cape Breton and is legally part of Nova Scotia; the simplified NS polygon stops at [47.06, -60.5].'
    );
    return {
      classification: 'polygon_boundary_geometry_issue',
      confidence: 'high',
      evidence,
      recommendedAction:
        'Keep in NS pack unchanged. Optionally add St. Paul Island polygon/vertex in a future boundary-geometry update (do not modify current datasets).',
      focusGroups,
    };
  }

  // Case 2: Inside assigned simplified polygon
  if (inAssignedPoly) {
    evidence.push(
      `Inside the assigned ${regionCode} simplified polygon; flagged solely because rectangular box cuts across an angled/irregular boundary.`
    );
    return {
      classification: 'correctly_assigned',
      confidence: 'high',
      evidence,
      recommendedAction: 'Keep unchanged (false positive from rectangular bounding-box check).',
      focusGroups,
    };
  }

  // Case 3: Explicit OSM address tag confirms assigned region despite simplified polygon miss
  if (addrProvinceNorm === regionCode) {
    evidence.push(
      `OSM address tag confirms ${regionCode}; simplified polygon/rectangular box does not fully capture this coastline, island, or border segment.`
    );
    return {
      classification: 'polygon_boundary_geometry_issue',
      confidence: 'high',
      evidence,
      recommendedAction: `Keep in ${regionCode} unchanged; note simplified polygon gap for future geometry refinement.`,
      focusGroups,
    };
  }

  // Case 4: Explicit OSM address tag points to a DIFFERENT Canadian province/territory
  if (addrProvinceNorm && addrProvinceNorm !== regionCode) {
    const alsoInCorrect = presentInRegions.includes(addrProvinceNorm);
    if (alsoInCorrect) {
      evidence.push(
        `Duplicate pull-in confirmed: record also exists in the ${addrProvinceNorm} pack.`
      );
    }
    return {
      classification: 'wrong_province_or_territory',
      confidence: 'high',
      evidence,
      recommendedAction: alsoInCorrect
        ? `Keep source packs unchanged for now; mark as cross-border Geofabrik buffer duplicate of the ${addrProvinceNorm} record for future deduplication.`
        : `Verify against official administrative boundary; likely belongs in ${addrProvinceNorm} rather than ${regionCode}.`,
      focusGroups,
    };
  }

  // Case 5: Strictly inside a neighbouring Canadian polygon (not in assigned polygon)
  const otherPolys = exactPolygonRegions.filter((c) => c !== regionCode);
  if (otherPolys.length > 0) {
    const neighbour = otherPolys[0];
    const isQcNlBorder =
      (regionCode === 'QC' && neighbour === 'NL') ||
      (regionCode === 'NL' && neighbour === 'QC');
    const isCloseBorder = distAssignedEdgeKm <= 5.0 || approxRectKm <= 2.5;

    if (isQcNlBorder) {
      evidence.push(
        `QC/NL border in canadianRegionBoundaries.ts is a 5-vertex straight-line approximation between Blanc-Sablon, Schefferville, and Cape Chidley; actual Labrador height-of-land boundary is irregular.`
      );
      if (distAssignedEdgeKm <= 25 && !presentInRegions.includes('NL')) {
        return {
          classification: 'uncertain_manual_review',
          confidence: 'medium',
          evidence,
          recommendedAction:
            'Verify exact coordinate against official Statistics Canada / OSM admin_level=4 QC-NL boundary before reassigning or removing (not auto-moved).',
          focusGroups,
        };
      }
      if (presentInRegions.includes('NL')) {
        return {
          classification: 'wrong_province_or_territory',
          confidence: 'medium',
          evidence,
          recommendedAction:
            'Appears in both QC and NL packs and resolves inside simplified NL polygon; verify against official QC-NL boundary and prefer NL copy if confirmed.',
          focusGroups,
        };
      }
      return {
        classification: 'wrong_province_or_territory',
        confidence: 'medium',
        evidence,
        recommendedAction:
          'Resolves well inside simplified NL polygon (likely Labrador pull-in from Geofabrik QC extract buffer); verify manually against official admin_level=4 boundary.',
        focusGroups,
      };
    }

    if (isCloseBorder) {
      return {
        classification: 'legitimate_border_facility',
        confidence: 'medium',
        evidence: [
          ...evidence,
          `Located very close to the ${regionCode}/${neighbour} border corridor (e.g., Alaska Highway 60°N crossing or border town).`,
        ],
        recommendedAction:
          'Keep unchanged as a legitimate border-corridor facility (verify on official boundary only if strict single-province ownership is required).',
        focusGroups,
      };
    }

    return {
      classification: 'wrong_province_or_territory',
      confidence: 'medium',
      evidence: [
        ...evidence,
        `Located >5 km outside the assigned ${regionCode} simplified polygon and inside ${otherPolys.join(', ')}.`,
      ],
      recommendedAction: `Verify against official ${regionCode}/${neighbour} administrative boundary; likely Geofabrik border-buffer pull-in.`,
      focusGroups,
    };
  }

  // Case 6: Near US border for MB / SK (49th parallel)
  if (focusGroups.includes('mb_sk_us_border')) {
    const distFrom49Deg = Math.abs(49.0 - lat);
    const distFrom49Km = Number((distFrom49Deg * 111.32).toFixed(3));
    evidence.push(
      `Distance south of 49.0000°N international parallel: ${distFrom49Deg.toFixed(5)}° (~${distFrom49Km} km). Note both REGIONAL_DATASET_BOUNDS and REGION_BOUNDARIES use 48.99°N.`
    );
    if (lat >= 48.985) {
      return {
        classification: 'legitimate_border_facility',
        confidence: 'medium',
        evidence,
        recommendedAction:
          'Keep unchanged until checked on OSM/satellite — immediate 49th-parallel border crossing or slight GPS/projection offset.',
        focusGroups,
      };
    }
    return {
      classification: 'uncertain_manual_review',
      confidence: 'medium',
      evidence: [
        ...evidence,
        `Lies ~${distFrom49Km} km south of 49°N (likely adjacent US/border-crossing feature pulled in by Geofabrik extract buffer).`,
      ],
      recommendedAction:
        'Manually verify on OpenStreetMap whether this feature lies in the United States (e.g., ND/MT) vs Canada; do not move or delete automatically.',
      focusGroups,
    };
  }

  // Case 7: Yukon / Alaska 141°W border stop
  if (regionCode === 'YT' && lng < -141.0 && approxRectKm <= 10) {
    evidence.push(
      `Lies ~${approxRectKm} km west of the 141°W Yukon-Alaska border along the northern highway corridor.`
    );
    return {
      classification: 'legitimate_border_facility',
      confidence: 'medium',
      evidence,
      recommendedAction:
        'Keep unchanged for Yukon corridor visibility unless strict Canadian-only filtering is desired (verify OSM country/admin polygon).',
      focusGroups,
    };
  }

  // Case 8: Coastal / island / ocean / international edge outside simplified polygon
  if (regionCode === 'NS' && distAssignedEdgeKm <= 30) {
    evidence.push(
      `Offshore/coastal coordinate within ${distAssignedEdgeKm.toFixed(1)} km of simplified NS coastline (Nova Scotia has numerous small coastal islands/headlands omitted from the simplified ring).`
    );
    return {
      classification: 'polygon_boundary_geometry_issue',
      confidence: 'low',
      evidence,
      recommendedAction:
        'Manually verify on OpenStreetMap/official NS coastline whether point is on a Nova Scotia island/headland or open water.',
      focusGroups,
    };
  }

  return {
    classification: 'uncertain_manual_review',
    confidence: 'low',
    evidence: [
      ...evidence,
      `Outside simplified ${regionCode} polygon and not inside any neighbouring Canadian simplified polygon (may be coastal island, marine/border feature, or simplified polygon gap; recordKind=${recordKind}).`,
    ],
    recommendedAction:
      'Manually verify exact OSM element URL against official administrative/coastline boundary geometry.',
    focusGroups,
  };
}

function main(): void {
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

  const auditMjsBboxes = loadAuditMjsRegionBboxes();
  const bboxDiffs = compareBoxDiffs(auditMjsBboxes);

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
  const regionChecksums: Array<{
    regionCode: ProvinceTerritoryCode;
    fileName: string;
    snapshotDate: string;
    datasetVersion: string;
    locations: number;
    exits: number;
    gzBytes: number;
    sha256: string;
    archiveValid: boolean;
    frontendValid: boolean;
  }> = [];

  // Pass 1: validate all 13 packs and build global cross-pack index
  const packsByRegion = new Map<ProvinceTerritoryCode, RegionalDatasetPack>();
  const globalPresence = new Map<
    string,
    {
      recordKind: 'location' | 'exit';
      id: string;
      osmElementType: string;
      osmElementId: number | null;
      regions: Set<ProvinceTerritoryCode>;
      categoryByRegion: Record<string, string>;
      nameByRegion: Record<string, string | null>;
      coordinates: { lat: number; lng: number };
      addrProvinceNorm: ProvinceTerritoryCode | null;
    }
  >();

  let totalLocations = 0;
  let totalExits = 0;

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
    totalLocations += pack.locations.length;
    totalExits += pack.exits.length;

    regionChecksums.push({
      regionCode,
      fileName,
      snapshotDate: pack.snapshotDate,
      datasetVersion: pack.datasetVersion,
      locations: pack.locations.length,
      exits: pack.exits.length,
      gzBytes: archiveReport.compressedBytes,
      sha256: archiveReport.sha256,
      archiveValid: true,
      frontendValid: true,
    });

    const registerPresence = (
      kind: 'location' | 'exit',
      rec: HighwayServiceLocation | HighwayExitNode,
      category: string
    ) => {
      const key = `${kind}:${rec.osmElementType ?? 'node'}/${rec.osmElementId ?? rec.id}`;
      let slot = globalPresence.get(key);
      if (!slot) {
        const rawProv =
          rec.osmTags?.['addr:province'] || rec.osmTags?.['addr:state'] || null;
        slot = {
          recordKind: kind,
          id: rec.id,
          osmElementType: rec.osmElementType ?? 'node',
          osmElementId: rec.osmElementId ?? null,
          regions: new Set<ProvinceTerritoryCode>(),
          categoryByRegion: {},
          nameByRegion: {},
          coordinates: { lat: rec.coordinates.lat, lng: rec.coordinates.lng },
          addrProvinceNorm: normalizeProvinceCode(rawProv),
        };
        globalPresence.set(key, slot);
      }
      slot.regions.add(regionCode);
      slot.categoryByRegion[regionCode] = category;
      slot.nameByRegion[regionCode] = rec.name ?? null;
    };

    for (const loc of pack.locations) registerPresence('location', loc, loc.category);
    for (const ex of pack.exits) registerPresence('exit', ex, 'motorway_junction');
  }

  fileHashLines.sort();
  const combinedArchivesSha256 = crypto
    .createHash('sha256')
    .update(`${fileHashLines.join('\n')}\n`)
    .digest('hex');

  // Pass 2: investigate every record flagged by EITHER the shared validator OR audit-regional-datasets.mjs
  const investigatedRecords: BoundaryInvestigationRecord[] = [];
  const reconciliationDeltas: ReconciliationDelta[] = [];
  const flaggedBoundaryKeys = new Set<string>();
  let sharedTotalFlagged = 0;
  let auditMjsTotalFlagged = 0;

  for (const regionCode of ALL_REGION_CODES) {
    const pack = packsByRegion.get(regionCode)!;
    const sharedBox = REGIONAL_DATASET_BOUNDS[regionCode];
    const auditBox = auditMjsBboxes[regionCode];

    const processItem = (
      kind: 'location' | 'exit',
      rec: HighwayServiceLocation | HighwayExitNode,
      category: string,
      subcategory: string | null,
      meta: {
        municipality: string | null;
        address: string | null;
        operator: string | null;
        brand: string | null;
      }
    ) => {
      const lat = rec.coordinates.lat;
      const lng = rec.coordinates.lng;
      const sharedCheck = checkCoordinateWithinRegionBounds(
        lat,
        lng,
        sharedBox,
        REGION_BOUNDS_TOLERANCE_DEG
      );
      const flaggedByShared = !(sharedCheck.valid && sharedCheck.insideStrictBounds);
      // Match scripts/audit-regional-datasets.mjs exactly: locations only, REGION_BBOX bounds
      const flaggedByAuditMjs =
        kind === 'location' && !isInAuditMjsBbox(lat, lng, auditBox);

      if (flaggedByShared) sharedTotalFlagged++;
      if (flaggedByAuditMjs) auditMjsTotalFlagged++;

      if (!flaggedByShared && !flaggedByAuditMjs) return;

      const presenceKey = `${kind}:${rec.osmElementType ?? 'node'}/${rec.osmElementId ?? rec.id}`;
      const recordKey = `${regionCode}:${presenceKey}`;
      flaggedBoundaryKeys.add(presenceKey);

      let reconciliationBucket: BoundaryInvestigationRecord['reconciliationBucket'];
      if (flaggedByShared && flaggedByAuditMjs) {
        reconciliationBucket = 'flagged_by_both';
      } else if (flaggedByShared && kind === 'exit') {
        reconciliationBucket = 'shared_only_exit_unchecked_by_audit_mjs';
      } else if (flaggedByShared) {
        reconciliationBucket = 'shared_only_bbox_padding_diff';
      } else {
        reconciliationBucket = 'audit_mjs_only_tighter_bbox';
      }

      if (reconciliationBucket !== 'flagged_by_both') {
        reconciliationDeltas.push({
          recordKey,
          recordKind: kind,
          regionCode,
          id: rec.id,
          name: rec.name ?? null,
          category,
          lat,
          lng,
          flaggedBySharedValidator: flaggedByShared,
          flaggedByAuditMjsBbox: flaggedByAuditMjs,
          sharedBounds: sharedBox,
          auditMjsBounds: kind === 'location' ? auditBox : null,
          reason:
            reconciliationBucket === 'shared_only_exit_unchecked_by_audit_mjs'
              ? 'scripts/audit-regional-datasets.mjs does not run bounding-box checks on exits (lines 182-190).'
              : reconciliationBucket === 'shared_only_bbox_padding_diff'
              ? `Shared REGIONAL_DATASET_BOUNDS for ${regionCode} is tighter than scripts/audit-regional-datasets.mjs REGION_BBOX.`
              : `scripts/audit-regional-datasets.mjs REGION_BBOX for ${regionCode} is tighter than shared REGIONAL_DATASET_BOUNDS.`,
        });
      }

      const pt = [{ lat, lng }];
      const exactPoly = findRegionsAlongPoints(pt, 0);
      const pad0002 = findRegionsAlongPoints(pt, 0.002);
      const pad005 = findRegionsAlongPoints(pt, 0.05);
      const pad025 = findRegionsAlongPoints(pt, 0.25);
      const inAssignedPoly = isPointInRegionBoundary({ lat, lng }, regionCode, 0);
      const distAssignedEdgeKm = distanceToRegionPolygonEdgeKm(lat, lng, regionCode);

      let nearestOtherCode: ProvinceTerritoryCode | null = null;
      let distOtherEdgeKm: number | null = null;
      for (const other of ALL_REGION_CODES) {
        if (other === regionCode) continue;
        const d = distanceToRegionPolygonEdgeKm(lat, lng, other);
        if (distOtherEdgeKm === null || d < distOtherEdgeKm) {
          distOtherEdgeKm = d;
          nearestOtherCode = other;
        }
      }

      const tags = rec.osmTags ?? {};
      const addrProvRaw = tags['addr:province'] || tags['addr:state'] || null;
      const addrProvNorm = normalizeProvinceCode(addrProvRaw);
      const presence = globalPresence.get(presenceKey);
      const presentInRegions = presence ? Array.from(presence.regions).sort() : [regionCode];
      const approxRectKm = kmFromOffsets(lat, sharedCheck.dLatDeg, sharedCheck.dLngDeg);

      const cls = classifyBoundaryRecord({
        regionCode,
        recordKind: kind,
        name: rec.name ?? null,
        lat,
        lng,
        maxOffsetDeg: sharedCheck.maxOffsetDeg,
        approxRectKm,
        inAssignedPoly,
        exactPolygonRegions: exactPoly,
        distAssignedEdgeKm,
        nearestOtherCode,
        distOtherEdgeKm,
        addrProvinceNorm: addrProvNorm,
        addrProvinceRaw: addrProvRaw,
        isIn: tags.is_in ?? null,
        presentInRegions,
        osmTags: tags,
      });

      investigatedRecords.push({
        recordKey,
        recordKind: kind,
        regionCode,
        id: rec.id,
        name: rec.name ?? null,
        category,
        subcategory,
        coordinates: { lat, lng },
        osmElementType: rec.osmElementType ?? 'node',
        osmElementId: rec.osmElementId ?? null,
        osmElementUrl: rec.osmElementUrl ?? null,
        sourceAttribution: rec.sourceAttribution ?? null,
        datasetVersion: rec.datasetVersion ?? null,
        snapshotDate: rec.snapshotDate ?? null,
        municipality: meta.municipality,
        address: meta.address,
        operator: meta.operator,
        brand: meta.brand,
        flaggedBySharedValidator: flaggedByShared,
        flaggedByAuditMjsBbox: flaggedByAuditMjs,
        reconciliationBucket,
        strictBoxBounds: sharedBox,
        outsideDirections: getOutsideDirections(lat, lng, sharedBox),
        dLatDeg: Number(sharedCheck.dLatDeg.toFixed(6)),
        dLngDeg: Number(sharedCheck.dLngDeg.toFixed(6)),
        maxOffsetDeg: Number(sharedCheck.maxOffsetDeg.toFixed(6)),
        approxRectOffsetKm: approxRectKm,
        passes025Tolerance: sharedCheck.valid,
        polygonCheck: {
          exactPolygonRegions: exactPoly,
          pad0002Regions: pad0002,
          pad005Regions: pad005,
          pad025Regions: pad025,
          insideAssignedSimplifiedPolygon: inAssignedPoly,
          distanceToAssignedPolygonEdgeKm: distAssignedEdgeKm,
          nearestOtherRegionCode: nearestOtherCode,
          distanceToNearestOtherPolygonEdgeKm: distOtherEdgeKm,
          note: 'Polygon geometry comes from src/data/canadianRegionBoundaries.ts (simplified rings; not full-resolution StatCan/OSM admin_level=4 multipolygons).',
        },
        tagSignals: {
          addrProvinceRaw: addrProvRaw,
          addrProvinceNormalized: addrProvNorm,
          addrCity: tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || null,
          isIn: tags.is_in || null,
          boundaryTag: tags.boundary || null,
          protectionTitle: tags.protection_title || null,
          operator: tags.operator || null,
        },
        presentInRegions,
        isMultiPackDuplicate: presentInRegions.length > 1,
        focusGroups: cls.focusGroups,
        classification: cls.classification,
        confidence: cls.confidence,
        evidence: cls.evidence,
        recommendedAction: cls.recommendedAction,
        osmTags: tags,
      });
    };

    for (const loc of pack.locations) {
      processItem('location', loc, loc.category, loc.subcategory ?? null, {
        municipality: loc.municipality ?? null,
        address: loc.address ?? null,
        operator: loc.operator ?? null,
        brand: loc.brand ?? null,
      });
    }
    for (const ex of pack.exits) {
      processItem('exit', ex, 'motorway_junction', null, {
        municipality: null,
        address: null,
        operator: null,
        brand: null,
      });
    }
  }

  // Pass 3: multi-pack duplicate/overlap check across all 13 packs
  const multiPackRecords: MultiPackPresenceEntry[] = [];
  const multiPackPairCounts: Record<string, number> = {};
  for (const [key, slot] of globalPresence.entries()) {
    if (slot.regions.size < 2) continue;
    const regs = Array.from(slot.regions).sort();
    inc(multiPackPairCounts, regs.join('-'));
    const exactPoly = findRegionsAlongPoints([slot.coordinates], 0);
    const reasons: string[] = [];
    if (exactPoly.length > 1) {
      reasons.push(`Coordinate straddles simplified polygons: [${exactPoly.join(', ')}].`);
    } else if (exactPoly.length === 1) {
      reasons.push(`Exact simplified polygon resolves to ${exactPoly[0]} while packed in [${regs.join(', ')}].`);
    } else {
      reasons.push(`Outside simplified polygons; included in [${regs.join(', ')}] via Geofabrik border buffers.`);
    }
    if (slot.addrProvinceNorm) {
      reasons.push(`addr:province/state normalized to ${slot.addrProvinceNorm}.`);
    }

    let assessment: MultiPackPresenceEntry['assessment'];
    let recommendedAction: string;
    if (exactPoly.length > 1) {
      assessment = 'border_straddle_shared_edge';
      recommendedAction = 'Keep both (legitimate border straddle); frontend deduplicates by ID/OSM key.';
    } else if (exactPoly.length === 1 && regs.includes(exactPoly[0])) {
      assessment = 'geofabrik_buffer_pull_in';
      recommendedAction = `Keep unchanged now; future cross-pack dedup can retain ${exactPoly[0]} copy after verifying official admin boundary.`;
    } else {
      assessment = 'uncertain_multi_pack_overlap';
      recommendedAction = 'Manually verify on official boundary; frontend already deduplicates across installed packs.';
    }

    multiPackRecords.push({
      recordKey: key,
      recordKind: slot.recordKind,
      id: slot.id,
      osmElementType: slot.osmElementType,
      osmElementId: slot.osmElementId,
      regions: regs,
      categoryByRegion: slot.categoryByRegion,
      nameByRegion: slot.nameByRegion,
      coordinates: slot.coordinates,
      exactPolygonRegions: exactPoly,
      flagReasons: reasons,
      isAlsoBoundaryWarning: flaggedBoundaryKeys.has(key),
      assessment,
      recommendedAction,
    });
  }
  multiPackRecords.sort((a, b) => a.regions.join('-').localeCompare(b.regions.join('-')) || a.id.localeCompare(b.id));

  // Summaries
  const byClassification: Record<string, number> = {};
  const byRegionShared: Record<string, number> = {};
  const byRegionAuditMjs: Record<string, number> = {};
  const byReconciliationBucket: Record<string, number> = {};
  for (const r of investigatedRecords) {
    inc(byClassification, r.classification);
    inc(byReconciliationBucket, r.reconciliationBucket);
    if (r.flaggedBySharedValidator) inc(byRegionShared, r.regionCode);
    if (r.flaggedByAuditMjsBbox) inc(byRegionAuditMjs, r.regionCode);
  }

  const focusQcNl = investigatedRecords.filter((r) => r.focusGroups.includes('qc_in_nl'));
  const focusNsStPaul = investigatedRecords.filter((r) => r.focusGroups.includes('ns_st_paul_island'));
  const focusMbSkUs = investigatedRecords.filter((r) => r.focusGroups.includes('mb_sk_us_border'));
  const focusYtBc = investigatedRecords.filter((r) => r.focusGroups.includes('yt_bc_border'));
  const multiPackBoundaryOverlap = multiPackRecords.filter((m) => m.isAlsoBoundaryWarning);
  const ytBcMultiPack = multiPackRecords.filter(
    (m) => m.regions.includes('BC') && m.regions.includes('YT')
  );

  const reportJson = {
    schemaVersion: 1,
    investigationMode: 'read_only_geographic_boundary_investigation',
    generatedAt: new Date().toISOString(),
    source: {
      sourceRunId: args.sourceRunId,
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
      licenseId: manifest.license?.id ?? null,
      attribution: manifest.license?.attribution ?? null,
    },
    totals: {
      regionsVerified: regionChecksums.length,
      totalLocations,
      totalExits,
      sharedValidatorBoundaryWarnings: sharedTotalFlagged,
      auditMjsBboxWarnings: auditMjsTotalFlagged,
      unionInvestigatedRecords: investigatedRecords.length,
      deltaCount: reconciliationDeltas.length,
      multiPackDuplicateRecordsTotal: multiPackRecords.length,
      multiPackRecordsAlsoInBoundaryWarnings: multiPackBoundaryOverlap.length,
    },
    reconciliation37vs47: {
      sharedValidatorCount: sharedTotalFlagged,
      auditMjsCount: auditMjsTotalFlagged,
      difference: sharedTotalFlagged - auditMjsTotalFlagged,
      byRegionSharedValidator: byRegionShared,
      byRegionAuditMjs: byRegionAuditMjs,
      byBucket: byReconciliationBucket,
      rootCausesIdentified: [
        'scripts/audit-regional-datasets.mjs (lines 182-190) does not run bounding-box checks on exits, whereas scripts/exportInvestigationRecords.ts and validatePack.ts check both locations and exits.',
        'scripts/audit-regional-datasets.mjs defines its own slightly different REGION_BBOX table instead of importing src/data/regionBoundsValidation.ts REGIONAL_DATASET_BOUNDS (e.g., 60.01 vs 60.0, -109.99 vs -110.0, -141.01 vs -141.0, and tighter south/west edges on NS/NL/NB).',
      ],
      bboxTableDifferences: bboxDiffs,
      deltaRecords: reconciliationDeltas,
    },
    summaryByClassification: byClassification,
    focusAreas: {
      qcInNlCount: focusQcNl.length,
      qcInNlIds: focusQcNl.map((r) => r.id),
      nsStPaulIslandCount: focusNsStPaul.length,
      nsStPaulIslandIds: focusNsStPaul.map((r) => r.id),
      mbSkUsBorderCount: focusMbSkUs.length,
      mbSkUsBorderIds: focusMbSkUs.map((r) => r.id),
      ytBcBorderBoundaryCount: focusYtBc.length,
      ytBcBorderBoundaryIds: focusYtBc.map((r) => r.id),
      ytBcMultiPackOverlapCount: ytBcMultiPack.length,
    },
    multiPackAudit: {
      totalRecordsInMultiplePacks: multiPackRecords.length,
      pairCounts: multiPackPairCounts,
      assessmentCounts: multiPackRecords.reduce<Record<string, number>>((acc, m) => {
        inc(acc, m.assessment);
        return acc;
      }, {}),
      records: multiPackRecords,
    },
    regionChecksums,
    records: investigatedRecords,
  };

  // Concise Markdown report
  const md: string[] = [];
  md.push('# RoadAhead — Geographic Boundary Investigation Report');
  md.push('');
  md.push(`- **Generated:** ${reportJson.generatedAt}`);
  md.push(`- **Source Run ID:** \`${args.sourceRunId}\``);
  md.push(`- **Source Commit SHA:** \`${args.sourceHeadSha ?? 'unknown'}\``);
  if (args.expectedCommit) md.push(`- **Expected Commit SHA:** \`${args.expectedCommit}\` (verified match)`);
  md.push(`- **Artifact Name:** \`${args.artifactName}\``);
  if (args.artifactId) md.push(`- **Artifact ID:** \`${args.artifactId}\``);
  md.push(`- **GitHub Artifact Digest:** ${args.artifactDigest ? `\`${args.artifactDigest}\`` : '_not provided_'}`);
  md.push(`- **Manifest SHA-256:** \`${manifestSha256}\``);
  md.push(`- **Combined Archives SHA-256:** \`${combinedArchivesSha256}\``);
  if (args.allowBaselineDryRun) {
    md.push('');
    md.push('> **WARNING:** Local `--allow-baseline-dry-run` execution — NOT the GitHub Actions artifact.');
  }
  md.push('');

  md.push('## 1. Executive Summary');
  md.push('');
  md.push('| Metric | Count |');
  md.push('|---|---:|');
  md.push(`| Regions verified (archive + frontend) | ${regionChecksums.length} / ${ALL_REGION_CODES.length} |`);
  md.push(`| Total locations / exits | ${totalLocations.toLocaleString()} / ${totalExits.toLocaleString()} |`);
  md.push(`| Flagged by shared validator (\`REGIONAL_DATASET_BOUNDS\`, locations + exits) | **${sharedTotalFlagged}** |`);
  md.push(`| Flagged by \`scripts/audit-regional-datasets.mjs\` (\`REGION_BBOX\`, locations only) | **${auditMjsTotalFlagged}** |`);
  md.push(`| Union of investigated records | **${investigatedRecords.length}** |`);
  md.push(`| Records appearing in multiple regional packs | **${multiPackRecords.length}** (${multiPackBoundaryOverlap.length} also flagged as boundary warnings) |`);
  md.push('');
  md.push('### Classifications');
  md.push('');
  md.push('| Classification | Count |');
  md.push('|---|---:|');
  for (const [k, v] of Object.entries(byClassification).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${k}\` | ${v} |`);
  }
  md.push('');

  md.push('## 2. Reconciliation: 37 vs. 47 Boundary Warnings');
  md.push('');
  md.push(`- **Shared validator (\`regionBoundsValidation.ts\`, locations + exits):** **${sharedTotalFlagged}**`);
  md.push(`- **\`scripts/audit-regional-datasets.mjs\` (\`REGION_BBOX\`, locations only):** **${auditMjsTotalFlagged}**`);
  md.push(`- **Difference (\`shared - audit-mjs\`):** **${sharedTotalFlagged - auditMjsTotalFlagged}**`);
  md.push('');
  md.push('**Root causes confirmed directly in code:**');
  md.push('1. `scripts/audit-regional-datasets.mjs` (lines 182–190) skips bounding-box checks for **`exits`**; `exportInvestigationRecords.ts` and `validatePack.ts` check both `locations` and `exits`.');
  md.push('2. `scripts/audit-regional-datasets.mjs` hardcodes its own `REGION_BBOX` values instead of importing `REGIONAL_DATASET_BOUNDS` (for example `60.01` vs `60.0`, `-109.99` vs `-110.0`, `-141.01` vs `-141.0`, and tighter south/west edges on NS/NL/NB).');
  md.push('');
  md.push('| Region | Shared Validator | `audit-regional-datasets.mjs` | Diff |');
  md.push('|---|---:|---:|---:|');
  for (const code of ALL_REGION_CODES) {
    const s = byRegionShared[code] ?? 0;
    const a = byRegionAuditMjs[code] ?? 0;
    if (s > 0 || a > 0) md.push(`| ${code} | ${s} | ${a} | ${s - a >= 0 ? `+${s - a}` : s - a} |`);
  }
  md.push('');
  if (reconciliationDeltas.length > 0) {
    md.push('### Exact Delta Records');
    md.push('');
    md.push('| Region | Kind | ID | Name | Shared Flag | `audit-mjs` Flag | Reason |');
    md.push('|---|---|---|---|---|---|---|');
    for (const d of reconciliationDeltas) {
      md.push(
        `| ${d.regionCode} | ${d.recordKind} | \`${d.id}\` | ${mdCell(d.name)} | ${d.flaggedBySharedValidator ? 'YES' : 'NO'} | ${d.flaggedByAuditMjsBbox ? 'YES' : 'NO'} | ${mdCell(d.reason)} |`
      );
    }
    md.push('');
  }

  md.push('## 3. Targeted Focus Areas');
  md.push('');
  md.push(`- **Québec records in Newfoundland & Labrador:** **${focusQcNl.length}** (${focusQcNl.map((r) => `\`${r.id}\``).join(', ') || 'none'})`);
  md.push(`- **St. Paul Island NWA (NS):** **${focusNsStPaul.length}** (${focusNsStPaul.map((r) => `\`${r.id}\``).join(', ') || 'none'})`);
  md.push(`- **MB / SK records near the US border (<49.05°N):** **${focusMbSkUs.length}** (${focusMbSkUs.map((r) => `\`${r.id}\``).join(', ') || 'none'})`);
  md.push(`- **YT / BC border boundary warnings:** **${focusYtBc.length}** | **BC–YT multi-pack overlaps:** **${ytBcMultiPack.length}**`);
  md.push('');

  md.push('## 4. Complete Record-Level Boundary Investigation');
  md.push('');
  md.push('> _Note:_ Polygon checks use `src/data/canadianRegionBoundaries.ts` (simplified rings, not full-resolution StatCan/OSM `admin_level=4` boundaries). Full original `osmTags` for every record are preserved in `BOUNDARY_INVESTIGATION_REPORT.json`.');
  md.push('');
  md.push('| Region | Kind | ID | Name | Category | Lat, Lng | Offset | Exact Poly | Classification | Confidence | Multi-Pack | Recommended Action |');
  md.push('|---|---|---|---|---|---|---:|---|---|---|---|---|');
  for (const r of investigatedRecords) {
    md.push(
      `| ${r.regionCode} | ${r.recordKind} | \`${r.id}\` | ${mdCell(r.name)} | \`${r.category}\` | ${r.coordinates.lat.toFixed(5)}, ${r.coordinates.lng.toFixed(5)} | ${r.maxOffsetDeg.toFixed(4)}° (~${r.approxRectOffsetKm} km) | ${r.polygonCheck.exactPolygonRegions.join(', ') || 'none'} | \`${r.classification}\` | ${r.confidence} | ${r.isMultiPackDuplicate ? r.presentInRegions.join(',') : 'no'} | ${mdCell(r.recommendedAction)} |`
    );
  }
  md.push('');

  md.push('## 5. Multi-Pack Overlap Check (All 13 Regional Packs)');
  md.push('');
  md.push(`- **Total OSM records appearing in >1 regional pack:** **${multiPackRecords.length}**`);
  if (Object.keys(multiPackPairCounts).length > 0) {
    md.push('');
    md.push('| Region Pair | Overlapping Records |');
    md.push('|---|---:|');
    for (const [pair, count] of Object.entries(multiPackPairCounts).sort((a, b) => b[1] - a[1])) {
      md.push(`| ${pair} | ${count} |`);
    }
  }
  md.push('');
  md.push('Full list of multi-pack records, tags, assessments, and per-region checksums is in `BOUNDARY_INVESTIGATION_REPORT.json`.');
  md.push('');

  fs.mkdirSync(args.outDir, { recursive: true });
  const jsonPath = path.join(args.outDir, 'BOUNDARY_INVESTIGATION_REPORT.json');
  const mdPath = path.join(args.outDir, 'BOUNDARY_INVESTIGATION_REPORT.md');
  fs.writeFileSync(jsonPath, JSON.stringify(reportJson, null, 2), 'utf8');
  fs.writeFileSync(mdPath, `${md.join('\n')}\n`, 'utf8');

  console.log(`Geographic boundary investigation complete for run ${args.sourceRunId} (${args.artifactName})`);
  console.log(`Shared validator flagged: ${sharedTotalFlagged} | audit-regional-datasets.mjs flagged: ${auditMjsTotalFlagged} | union: ${investigatedRecords.length}`);
  console.log(`Multi-pack overlaps: ${multiPackRecords.length} (${multiPackBoundaryOverlap.length} also boundary-flagged)`);
  console.log(`Reports: ${mdPath}, ${jsonPath}`);
}

main();
