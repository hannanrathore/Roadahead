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
  ServiceCategory,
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
import { findRegionsAlongPoints } from '../src/data/canadianRegions.ts';
import { validateDecompressedPack } from '../src/services/datasets/regionalDatasetManager.ts';
import {
  deduplicateConservativeLocations,
  isGenericServiceName,
} from '../src/services/stopDeduplication.ts';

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
  artifactName: string;
  artifactId: string | null;
  artifactDigest: string | null;
  artifactSizeBytes: number | null;
  artifactCreatedAt: string | null;
  sourceWorkflowUrl: string | null;
  sourceHeadSha: string | null;
  allowBaselineDryRun: boolean;
}

const EARTH_RADIUS_KM = 6371;
const ALL_REGION_CODES: ProvinceTerritoryCode[] = REGIONAL_SOURCE_CONFIGS.map(
  (cfg) => cfg.regionCode
);

const PHASE6_CATEGORIES: ServiceCategory[] = [
  'washroom',
  'drinking_water',
  'shower',
  'picnic_site',
  'beach',
  'park',
  'viewpoint',
  'attraction',
  'campsite',
  'playground',
];

const CORE_CATEGORIES: ServiceCategory[] = [
  'fuel',
  'ev_charging',
  'restaurant',
  'hotel',
  'rest_area',
  'truck_stop',
];

const ALL_CATEGORIES: ServiceCategory[] = [...CORE_CATEGORIES, ...PHASE6_CATEGORIES];

const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  fuel: 'Fuel stations',
  ev_charging: 'EV charging',
  restaurant: 'Restaurants / food',
  hotel: 'Hotels / lodging',
  rest_area: 'Rest areas',
  truck_stop: 'Truck stops',
  washroom: 'Public toilets / washrooms',
  drinking_water: 'Drinking water',
  shower: 'Public showers',
  picnic_site: 'Picnic facilities and sites',
  beach: 'Beaches',
  park: 'Parks',
  viewpoint: 'Viewpoints',
  attraction: 'Tourist attractions',
  campsite: 'Campsites',
  playground: 'Playgrounds',
};

const NAME_VARIANT_SUFFIXES = [
  'gas bar',
  'gas station',
  'service station',
  'fuel station',
  'petrol station',
  'coffee house',
  'coffee shop',
  'tim hortons',
  'drive thru',
  'drive through',
  'restaurant',
  'express',
  'plaza',
  'cafe',
  'coffee',
  'bakery',
  'pub',
  'bar',
  'grill',
  'bistro',
  'hotel',
  'motel',
  'inn',
  'suites',
  'lodge',
  'park',
  'beach',
  'campground',
  'campsite',
  'playground',
  'viewpoint',
  'lookout',
  'picnic area',
  'picnic site',
  'washroom',
  'washrooms',
  'restroom',
  'restrooms',
  'toilet',
  'toilets',
  'shower',
  'showers',
  'store',
  'market',
  'mart',
];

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
      'Refusing to audit public/datasets/ without explicit --allow-baseline-dry-run flag. This audit must run only against the downloaded GitHub Actions artifact.'
    );
  }

  const rawOutDir = map.get('out-dir') || 'audit-reports';
  const outDir = path.resolve(process.cwd(), rawOutDir);

  const sourceRunId = map.get('source-run-id') || (allowBaselineDryRun ? 'local-baseline-dry-run' : '');
  if (!sourceRunId) {
    fail('Missing required --source-run-id=<github-actions-run-id>.');
  }

  const sizeRaw = map.get('artifact-size-bytes');
  const artifactSizeBytes =
    sizeRaw && /^\d+$/.test(sizeRaw) ? Number.parseInt(sizeRaw, 10) : null;

  return {
    dir,
    outDir,
    sourceRunId,
    artifactName: map.get('artifact-name') || 'roadahead-regional-osm-datasets',
    artifactId: map.get('artifact-id') || null,
    artifactDigest: map.get('artifact-digest') || null,
    artifactSizeBytes,
    artifactCreatedAt: map.get('artifact-created-at') || null,
    sourceWorkflowUrl: map.get('source-workflow-url') || null,
    sourceHeadSha: map.get('source-head-sha') || null,
    allowBaselineDryRun,
  };
}

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_KM * 1000 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function normalizeName(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTrailingGenericSuffix(norm: string): string {
  let out = norm;
  for (const suffix of NAME_VARIANT_SUFFIXES) {
    if (out.endsWith(` ${suffix}`)) {
      const candidate = out.slice(0, -(suffix.length + 1)).trim();
      if (candidate.length >= 2) {
        out = candidate;
        break;
      }
    }
  }
  return out;
}

function getLevelKey(loc: HighwayServiceLocation): string | null {
  const raw = loc.osmTags?.level || loc.osmTags?.['addr:floor'] || loc.osmTags?.layer;
  return raw && raw.trim() ? raw.trim() : null;
}

function mdCell(value: unknown): string {
  return String(value ?? '—')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function pct(part: number, total: number): string {
  if (total <= 0) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

function topEntries(
  counts: Record<string, number>,
  limit = 10
): Array<{ value: string; count: number }> {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([value, count]) => ({ value, count }));
}

function inc(map: Record<string, number>, key: string | null | undefined): void {
  const k = key && key.trim() ? key.trim() : '(missing)';
  map[k] = (map[k] ?? 0) + 1;
}

function hasTagValue(
  tags: Record<string, string> | undefined,
  key: string
): boolean {
  if (!tags) return false;
  const val = tags[key];
  return typeof val === 'string' && val.trim().length > 0;
}

type BoundaryClassification =
  | 'outside_025_tolerance'
  | 'near_border_inside_polygon'
  | 'neighbouring_region_border_buffer'
  | 'near_border_or_offshore_outside_simplified_polygon';

interface BoundaryRecordReport {
  recordKind: 'location' | 'exit';
  id: string;
  regionCode: ProvinceTerritoryCode;
  name: string | null;
  category: string;
  lat: number;
  lng: number;
  dLatDeg: number;
  dLngDeg: number;
  maxOffsetDeg: number;
  passes025Tolerance: boolean;
  strictBoxPass: boolean;
  polygonRegionsAtPoint: ProvinceTerritoryCode[];
  polygonRegionsAt005Pad: ProvinceTerritoryCode[];
  polygonRegionsAt025Pad: ProvinceTerritoryCode[];
  osmTagsSubset: Record<string, string>;
  classification: BoundaryClassification;
  note: string;
}

type DuplicateClassification =
  | 'exact_duplicate_osm_record'
  | 'multi_level_indoor_distinct'
  | 'different_facilities_same_location'
  | 'legitimate_colocated_service'
  | 'possible_normalization_or_name_variant';

interface DuplicateMemberSummary {
  id: string;
  name: string;
  category: ServiceCategory;
  subcategory: string | null;
  osmElementType: string;
  osmElementId: number | null;
  lat: number;
  lng: number;
  level: string | null;
  direction: string | null;
  address: string | null;
  operator: string | null;
  brand: string | null;
  isGenericName: boolean;
}

interface DuplicateGroupReport {
  groupId: string;
  regionCode: ProvinceTerritoryCode;
  detectionSource: 'same_coord_5dp' | 'same_cat_name_proximity_60m' | 'name_variant_proximity_60m';
  maxDistanceMeters: number;
  classification: DuplicateClassification;
  reason: string;
  memberCount: number;
  members: DuplicateMemberSummary[];
}

interface MissingHighwayRefExitSummary {
  id: string;
  regionCode: ProvinceTerritoryCode;
  lat: number;
  lng: number;
  name: string | null;
  exitRef: string | null;
  exitHighwaySource: string;
  norefTag: string | null;
  candidateRefs: string | null;
  highwayNameTag: string | null;
  destinationTag: string | null;
  osmRefTag: string | null;
  bucket:
    | 'norefYesOnly'
    | 'bothNorefYesAndCandidateRefs'
    | 'ambiguousCandidateRefsOnly'
    | 'insufficientSourceInfo';
  insufficientSubBucket:
    | 'highwayNameAndExitRef'
    | 'highwayNameOnly'
    | 'exitRefOnly'
    | 'destinationOnly'
    | 'bareJunction'
    | null;
}

interface CategoryQualityReport {
  category: ServiceCategory;
  label: string;
  isPhase6Category: boolean;
  totalCount: number;
  byRegion: Record<ProvinceTerritoryCode, number>;
  subcategories: Array<{ value: string; count: number }>;
  namedCount: number;
  genericFallbackCount: number;
  hasOsmTagsCount: number;
  hasSourceAttributionCount: number;
  hasOpeningHoursCount: number;
  hasWheelchairTagCount: number;
  hasAccessTagCount: number;
  hasFeeTagCount: number;
  hasSeasonalTagCount: number;
  hasConfirmedAttributesCount: number;
  hasInferredAttributesCount: number;
  accessTypeBreakdown: Record<string, number>;
  feeStatusBreakdown: Record<string, number>;
  seasonalStatusBreakdown: Record<string, number>;
  topAccessRaw: Array<{ value: string; count: number }>;
  topFeeRaw: Array<{ value: string; count: number }>;
  topSeasonalRaw: Array<{ value: string; count: number }>;
  topWheelchairValues: Array<{ value: string; count: number }>;
  topConfirmedAttributes: Array<{ value: string; count: number }>;
  topInferredAttributes: Array<{ value: string; count: number }>;
}

function summarizeDuplicateMember(loc: HighwayServiceLocation): DuplicateMemberSummary {
  return {
    id: loc.id,
    name: loc.name,
    category: loc.category,
    subcategory: loc.subcategory ?? null,
    osmElementType: loc.osmElementType ?? 'node',
    osmElementId: loc.osmElementId ?? null,
    lat: loc.coordinates.lat,
    lng: loc.coordinates.lng,
    level: getLevelKey(loc),
    direction: loc.direction || loc.osmTags?.direction || loc.osmTags?.bound || null,
    address: loc.address ?? null,
    operator: loc.operator ?? null,
    brand: loc.brand ?? null,
    isGenericName: isGenericServiceName(loc),
  };
}

function classifyBoundaryRecord(params: {
  recordKind: 'location' | 'exit';
  id: string;
  regionCode: ProvinceTerritoryCode;
  name: string | null;
  category: string;
  lat: number;
  lng: number;
  osmTags?: Record<string, string>;
}): BoundaryRecordReport | null {
  const { recordKind, id, regionCode, name, category, lat, lng, osmTags } = params;
  const bounds = REGIONAL_DATASET_BOUNDS[regionCode];
  const check = checkCoordinateWithinRegionBounds(
    lat,
    lng,
    bounds,
    REGION_BOUNDS_TOLERANCE_DEG
  );
  if (check.valid && check.insideStrictBounds) {
    return null;
  }

  const point = [{ lat, lng }];
  const polyExact = findRegionsAlongPoints(point, 0);
  const polyPad005 = findRegionsAlongPoints(point, 0.05);
  const polyPad025 = findRegionsAlongPoints(point, 0.25);

  let classification: BoundaryClassification;
  let note: string;

  if (!check.valid) {
    classification = 'outside_025_tolerance';
    note = check.reason ?? `Outside ${REGION_BOUNDS_TOLERANCE_DEG}° tolerance for ${regionCode}.`;
  } else if (polyExact.includes(regionCode)) {
    classification = 'near_border_inside_polygon';
    note = `Inside authoritative ${regionCode} polygon; flagged only by simplified rectangular box.`;
  } else if (polyExact.length > 0) {
    classification = 'neighbouring_region_border_buffer';
    note = `Within ${REGION_BOUNDS_TOLERANCE_DEG}° tolerance of ${regionCode}, but exact polygon lookup resolves to ${polyExact.join(', ')}.`;
  } else if (polyPad025.includes(regionCode)) {
    classification = 'near_border_or_offshore_outside_simplified_polygon';
    note = `Outside simplified ${regionCode} polygon and strict box by ${check.maxOffsetDeg.toFixed(4)}° (coastal/border/island tolerance case).`;
  } else {
    classification = 'near_border_or_offshore_outside_simplified_polygon';
    note = `Within ${REGION_BOUNDS_TOLERANCE_DEG}° of ${regionCode} box (${check.maxOffsetDeg.toFixed(4)}° offset); outside simplified polygon at 0.25° pad.`;
  }

  const osmTagsSubset: Record<string, string> = {};
  if (osmTags) {
    for (const k of [
      'name',
      'addr:province',
      'addr:state',
      'addr:city',
      'is_in',
      'operator',
      'amenity',
      'tourism',
      'leisure',
      'natural',
      'highway',
      'ref',
      'noref',
    ]) {
      if (osmTags[k]) osmTagsSubset[k] = osmTags[k];
    }
  }

  return {
    recordKind,
    id,
    regionCode,
    name,
    category,
    lat,
    lng,
    dLatDeg: Number(check.dLatDeg.toFixed(6)),
    dLngDeg: Number(check.dLngDeg.toFixed(6)),
    maxOffsetDeg: Number(check.maxOffsetDeg.toFixed(6)),
    passes025Tolerance: check.valid,
    strictBoxPass: check.insideStrictBounds,
    polygonRegionsAtPoint: polyExact,
    polygonRegionsAt005Pad: polyPad005,
    polygonRegionsAt025Pad: polyPad025,
    osmTagsSubset,
    classification,
    note,
  };
}

function classifyDuplicateGroup(
  members: HighwayServiceLocation[],
  detectionSource: DuplicateGroupReport['detectionSource']
): { classification: DuplicateClassification; reason: string } {
  const categories = new Set(members.map((m) => m.category));
  if (categories.size > 1) {
    return {
      classification: 'different_facilities_same_location',
      reason: `Co-located distinct categories: ${Array.from(categories).sort().join(', ')}`,
    };
  }

  const uniqueOsmKeys = new Set(
    members.map((m) => `${m.osmElementType ?? 'node'}/${m.osmElementId ?? m.id}`)
  );
  if (uniqueOsmKeys.size < members.length) {
    return {
      classification: 'exact_duplicate_osm_record',
      reason: 'Contains repeated OSM element type/id inside the same region.',
    };
  }

  const distinctLevels = new Set(
    members.map((m) => getLevelKey(m)).filter((v): v is string => Boolean(v))
  );
  if (distinctLevels.size > 1) {
    return {
      classification: 'multi_level_indoor_distinct',
      reason: `Distinct indoor levels/layers: ${Array.from(distinctLevels).sort().join(', ')}`,
    };
  }

  const distinctDirections = new Set(
    members
      .map((m) => (m.direction || m.osmTags?.direction || m.osmTags?.bound || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (distinctDirections.size > 1) {
    return {
      classification: 'legitimate_colocated_service',
      reason: `Opposite/distinct travel directions: ${Array.from(distinctDirections).sort().join(', ')}`,
    };
  }

  const distinctHouseNumbers = new Set(
    members
      .map((m) => normalizeName(m.osmTags?.['addr:housenumber']))
      .filter(Boolean)
  );
  if (distinctHouseNumbers.size > 1) {
    return {
      classification: 'legitimate_colocated_service',
      reason: `Distinct street house numbers: ${Array.from(distinctHouseNumbers).sort().join(', ')}`,
    };
  }

  const genericCount = members.filter((m) => isGenericServiceName(m)).length;
  const nonGenericNorms = new Set(
    members.filter((m) => !isGenericServiceName(m)).map((m) => normalizeName(m.name))
  );
  const allNorms = new Set(members.map((m) => normalizeName(m.name)));
  const strippedNorms = new Set(
    members.map((m) => stripTrailingGenericSuffix(normalizeName(m.name)))
  );

  let maxDistMeters = 0;
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      const d = haversineMeters(members[i].coordinates, members[j].coordinates);
      if (d > maxDistMeters) maxDistMeters = d;
    }
  }

  const singleCategory = members[0].category;
  const types = new Set(members.map((m) => m.osmElementType ?? 'node'));
  const hasNodeAndArea = types.size > 1;

  if (singleCategory === 'ev_charging' && !hasNodeAndArea) {
    const distinctOps = new Set(
      members.map((m) => normalizeName(m.operator || m.brand || m.name)).filter(Boolean)
    );
    if (distinctOps.size > 1 || genericCount === members.length) {
      return {
        classification: 'legitimate_colocated_service',
        reason: 'Separate EV charger pedestal nodes at close proximity.',
      };
    }
  }

  if (genericCount > 0 && nonGenericNorms.size >= 1) {
    return {
      classification: 'possible_normalization_or_name_variant',
      reason: 'Named facility paired with a generic fallback record of the same category.',
    };
  }

  if (allNorms.size === 1 && genericCount === 0) {
    if (
      singleCategory === 'drinking_water' ||
      singleCategory === 'shower' ||
      singleCategory === 'playground' ||
      singleCategory === 'picnic_site' ||
      singleCategory === 'viewpoint'
    ) {
      if (!hasNodeAndArea) {
        return {
          classification: 'legitimate_colocated_service',
          reason: `Distinct same-type ${singleCategory} points mapped in the same facility area.`,
        };
      }
    }
    if (!hasNodeAndArea && maxDistMeters > 15) {
      return {
        classification: 'legitimate_colocated_service',
        reason: `Same category and name, same OSM element type, separated by ${maxDistMeters.toFixed(1)} m (likely distinct facilities/entrances/pads).`,
      };
    }
    return {
      classification: 'exact_duplicate_osm_record',
      reason: hasNodeAndArea
        ? 'Same category and exact normalized name represented by both point node and polygon/way.'
        : `Same category, exact normalized name, and very close proximity (${maxDistMeters.toFixed(1)} m).`,
    };
  }

  if (strippedNorms.size === 1 && genericCount === 0) {
    return {
      classification: 'possible_normalization_or_name_variant',
      reason: 'Same base name with trailing category suffix variation (e.g. name vs name + type).',
    };
  }

  if (detectionSource === 'name_variant_proximity_60m') {
    return {
      classification: 'possible_normalization_or_name_variant',
      reason: 'Same category within 60 m with normalized name suffix overlap.',
    };
  }

  if (allNorms.size > 1 && nonGenericNorms.size > 1) {
    return {
      classification: 'legitimate_colocated_service',
      reason: 'Same category with distinct proper names at the same address/building footprint.',
    };
  }

  return {
    classification: 'legitimate_colocated_service',
    reason: 'Unnamed/generic same-category facilities mapped closely together.',
  };
}

function emptyRegionMap(): Record<ProvinceTerritoryCode, number> {
  return ALL_REGION_CODES.reduce((acc, code) => {
    acc[code] = 0;
    return acc;
  }, {} as Record<ProvinceTerritoryCode, number>);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(args.dir) || !fs.statSync(args.dir).isDirectory()) {
    fail(`Audit dataset directory does not exist: ${args.dir}`);
  }

  const manifestPath = path.join(args.dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail(`Missing manifest.json in ${args.dir}.`);
  }

  const licensePath = path.join(args.dir, 'ODbL-LICENSE.txt');
  const licenseExists = fs.existsSync(licensePath);
  const licenseNonEmpty =
    licenseExists && fs.readFileSync(licensePath, 'utf8').trim().length > 0;
  const licenseSha256 = licenseExists ? sha256File(licensePath) : null;

  const manifestSha256 = sha256File(manifestPath);
  const manifest = JSON.parse(
    fs.readFileSync(manifestPath, 'utf8')
  ) as PipelineManifestDocument;

  if (!Array.isArray(manifest.regions)) {
    fail('manifest.json is missing regions array.');
  }

  const manifestErrors: string[] = [];
  if (manifest.license?.id !== OSM_ODBL_LICENSE) {
    manifestErrors.push(
      `Expected manifest license.id="${OSM_ODBL_LICENSE}", got "${String(manifest.license?.id)}"`
    );
  }
  if (!licenseExists || !licenseNonEmpty) {
    manifestErrors.push('ODbL-LICENSE.txt missing or empty.');
  }
  const unavailableCount = manifest.unavailableCount ?? 0;
  const unavailableList = manifest.unavailableRegions ?? [];
  if (unavailableCount !== 0 || unavailableList.length !== 0) {
    manifestErrors.push(
      `Manifest reports unavailable regions: unavailableCount=${unavailableCount}, list=${unavailableList.map((u) => u.regionCode).join(',') || 'none'}`
    );
  }
  if (manifest.availableCount !== ALL_REGION_CODES.length) {
    manifestErrors.push(
      `Manifest availableCount (${manifest.availableCount}) != ${ALL_REGION_CODES.length}`
    );
  }

  const entryByCode = new Map<string, (typeof manifest.regions)[number]>();
  for (const entry of manifest.regions) {
    if (entryByCode.has(entry.regionCode)) {
      manifestErrors.push(`Duplicate manifest entry for regionCode=${entry.regionCode}`);
    }
    entryByCode.set(entry.regionCode, entry);
  }

  const regionRows: Array<{
    regionCode: ProvinceTerritoryCode;
    regionName: string;
    fileName: string;
    snapshotDate: string;
    osmSnapshotTimestamp: string | null;
    datasetVersion: string;
    locations: number;
    exits: number;
    total: number;
    gzBytes: number;
    uncompressedBytes: number;
    sha256: string;
    archiveValid: boolean;
    frontendValid: boolean;
    archiveWarningCount: number;
    errors: string[];
  }> = [];

  const fileHashLines: string[] = [];
  let totalLocations = 0;
  let totalExits = 0;
  let totalGzBytes = 0;
  let totalUncompressedBytes = 0;
  let invalidCoordinatesCount = 0;
  let missingNamesCount = 0;
  let missingOsmAttributionLocations = 0;
  let missingOsmAttributionExits = 0;
  let missingOsmTagsLocations = 0;
  let wrongLicensePacks = 0;
  let wrongAttributionPacks = 0;
  let duplicateIdsWithinRegion = 0;
  let duplicateOsmKeysWithinRegion = 0;
  let crossRegionOverlapIds = 0;
  let crossRegionOverlapOsmKeys = 0;
  const crossRegionOverlapPairs: Record<string, number> = {};
  let totalConservativeMergeCandidates = 0;

  const globalIdToRegion = new Map<string, ProvinceTerritoryCode>();
  const globalOsmKeyToRegion = new Map<string, ProvinceTerritoryCode>();
  const archiveWarningsRaw: Array<{ regionCode: ProvinceTerritoryCode; message: string }> = [];
  const boundaryWarnings: BoundaryRecordReport[] = [];
  const boundaryErrors: BoundaryRecordReport[] = [];
  const duplicateGroups: DuplicateGroupReport[] = [];

  const exitHighwaySourceCounts: Record<string, number> = {};
  let exitsWithHighwayRef = 0;
  let exitsWithoutHighwayRef = 0;
  let norefYesWithExitRef = 0;
  let missingRefWithExitRef = 0;
  let missingRefWithOsmRefTag = 0;
  let missingRefWithName = 0;
  let missingRefWithHighwayNameTag = 0;
  let missingRefWithDestinationTag = 0;

  const missingRefBuckets = {
    norefYesOnly: 0,
    bothNorefYesAndCandidateRefs: 0,
    ambiguousCandidateRefsOnly: 0,
    insufficientSourceInfo: 0,
  };
  const insufficientSubBuckets = {
    highwayNameAndExitRef: 0,
    highwayNameOnly: 0,
    exitRefOnly: 0,
    destinationOnly: 0,
    bareJunction: 0,
  };
  const missingRefByRegion: Record<
    ProvinceTerritoryCode,
    {
      totalExits: number;
      withHighwayRef: number;
      withoutHighwayRef: number;
      norefYesOnly: number;
      bothNorefYesAndCandidateRefs: number;
      ambiguousCandidateRefsOnly: number;
      insufficientSourceInfo: number;
    }
  > = {} as Record<
    ProvinceTerritoryCode,
    {
      totalExits: number;
      withHighwayRef: number;
      withoutHighwayRef: number;
      norefYesOnly: number;
      bothNorefYesAndCandidateRefs: number;
      ambiguousCandidateRefsOnly: number;
      insufficientSourceInfo: number;
    }
  >;
  const candidateRefValueCounts: Record<string, number> = {};
  const missingRefSamples: MissingHighwayRefExitSummary[] = [];

  interface MutableCategoryStats {
    totalCount: number;
    byRegion: Record<ProvinceTerritoryCode, number>;
    subcategories: Record<string, number>;
    namedCount: number;
    genericFallbackCount: number;
    hasOsmTagsCount: number;
    hasSourceAttributionCount: number;
    hasOpeningHoursCount: number;
    hasWheelchairTagCount: number;
    hasAccessTagCount: number;
    hasFeeTagCount: number;
    hasSeasonalTagCount: number;
    hasConfirmedAttributesCount: number;
    hasInferredAttributesCount: number;
    accessTypeBreakdown: Record<string, number>;
    feeStatusBreakdown: Record<string, number>;
    seasonalStatusBreakdown: Record<string, number>;
    accessRaw: Record<string, number>;
    feeRaw: Record<string, number>;
    seasonalRaw: Record<string, number>;
    wheelchairValues: Record<string, number>;
    confirmedAttrs: Record<string, number>;
    inferredAttrs: Record<string, number>;
  }

  const categoryStats = new Map<ServiceCategory, MutableCategoryStats>();
  for (const cat of ALL_CATEGORIES) {
    categoryStats.set(cat, {
      totalCount: 0,
      byRegion: emptyRegionMap(),
      subcategories: {},
      namedCount: 0,
      genericFallbackCount: 0,
      hasOsmTagsCount: 0,
      hasSourceAttributionCount: 0,
      hasOpeningHoursCount: 0,
      hasWheelchairTagCount: 0,
      hasAccessTagCount: 0,
      hasFeeTagCount: 0,
      hasSeasonalTagCount: 0,
      hasConfirmedAttributesCount: 0,
      hasInferredAttributesCount: 0,
      accessTypeBreakdown: {},
      feeStatusBreakdown: {},
      seasonalStatusBreakdown: {},
      accessRaw: {},
      feeRaw: {},
      seasonalRaw: {},
      wheelchairValues: {},
      confirmedAttrs: {},
      inferredAttrs: {},
    });
  }

  for (const regionCode of ALL_REGION_CODES) {
    const entry = entryByCode.get(regionCode);
    const fileName = `${regionCode.toLowerCase()}.json.gz`;
    const archivePath = path.join(args.dir, fileName);

    if (!entry) {
      fail(`Missing manifest entry for required region ${regionCode} in ${manifestPath}`);
    }
    if (!fs.existsSync(archivePath)) {
      fail(`Missing required regional archive ${archivePath}`);
    }

    const archiveReport = validateRegionalPackArchive({
      archivePath,
      manifestEntry: entry,
    });
    for (const w of archiveReport.warnings) {
      archiveWarningsRaw.push({ regionCode, message: w });
    }

    const gzBuf = fs.readFileSync(archivePath);
    const rawJson = zlib.gunzipSync(gzBuf).toString('utf8');
    const pack = JSON.parse(rawJson) as RegionalDatasetPack;

    let frontendValid = true;
    const frontendErrors: string[] = [];
    try {
      validateDecompressedPack({
        pack,
        expectedRegionCode: regionCode,
        manifestEntry: entry,
      });
    } catch (err) {
      frontendValid = false;
      frontendErrors.push(err instanceof Error ? err.message : String(err));
    }

    if (pack.license !== OSM_ODBL_LICENSE) wrongLicensePacks++;
    if (pack.attribution !== OSM_ATTRIBUTION) wrongAttributionPacks++;

    fileHashLines.push(`${fileName}:${archiveReport.sha256}:${archiveReport.compressedBytes}`);
    totalLocations += pack.locations.length;
    totalExits += pack.exits.length;
    totalGzBytes += archiveReport.compressedBytes;
    totalUncompressedBytes += archiveReport.uncompressedBytes;

    regionRows.push({
      regionCode,
      regionName: entry.regionName ?? regionCode,
      fileName,
      snapshotDate: pack.snapshotDate,
      osmSnapshotTimestamp: pack.osmSnapshotTimestamp ?? entry.osmSnapshotTimestamp ?? null,
      datasetVersion: pack.datasetVersion,
      locations: pack.locations.length,
      exits: pack.exits.length,
      total: pack.locations.length + pack.exits.length,
      gzBytes: archiveReport.compressedBytes,
      uncompressedBytes: archiveReport.uncompressedBytes,
      sha256: archiveReport.sha256,
      archiveValid: archiveReport.valid,
      frontendValid,
      archiveWarningCount: archiveReport.warnings.length,
      errors: [...archiveReport.errors, ...frontendErrors],
    });

    // Dry-run conservative deduplication count (never mutating pack)
    const dedupCheck = deduplicateConservativeLocations(pack.locations);
    totalConservativeMergeCandidates += dedupCheck.mergedCount;

    // Duplicate detection indexes within region
    const regionIds = new Set<string>();
    const regionOsmKeys = new Set<string>();
    const coord5dpMap = new Map<string, HighwayServiceLocation[]>();
    const catNameMap = new Map<string, HighwayServiceLocation[]>();
    const catStrippedMap = new Map<string, HighwayServiceLocation[]>();

    for (const loc of pack.locations) {
      if (regionIds.has(loc.id)) {
        duplicateIdsWithinRegion++;
      } else {
        regionIds.add(loc.id);
        const prevReg = globalIdToRegion.get(loc.id);
        if (prevReg && prevReg !== regionCode) {
          crossRegionOverlapIds++;
          const pair = [prevReg, regionCode].sort().join('-');
          crossRegionOverlapPairs[pair] = (crossRegionOverlapPairs[pair] ?? 0) + 1;
        } else {
          globalIdToRegion.set(loc.id, regionCode);
        }
      }

      const osmKey = `loc:${loc.osmElementType ?? 'node'}/${loc.osmElementId ?? loc.id}`;
      if (regionOsmKeys.has(osmKey)) {
        duplicateOsmKeysWithinRegion++;
      } else {
        regionOsmKeys.add(osmKey);
        const prevOsmReg = globalOsmKeyToRegion.get(osmKey);
        if (prevOsmReg && prevOsmReg !== regionCode) {
          crossRegionOverlapOsmKeys++;
        } else {
          globalOsmKeyToRegion.set(osmKey, regionCode);
        }
      }

      if (
        !loc.coordinates ||
        !Number.isFinite(loc.coordinates.lat) ||
        !Number.isFinite(loc.coordinates.lng)
      ) {
        invalidCoordinatesCount++;
      } else {
        const bReport = classifyBoundaryRecord({
          recordKind: 'location',
          id: loc.id,
          regionCode,
          name: loc.name ?? null,
          category: loc.category,
          lat: loc.coordinates.lat,
          lng: loc.coordinates.lng,
          osmTags: loc.osmTags,
        });
        if (bReport) {
          if (bReport.passes025Tolerance) boundaryWarnings.push(bReport);
          else boundaryErrors.push(bReport);
        }

        const cKey = `${loc.coordinates.lat.toFixed(5)},${loc.coordinates.lng.toFixed(5)}`;
        const arr = coord5dpMap.get(cKey);
        if (arr) arr.push(loc);
        else coord5dpMap.set(cKey, [loc]);
      }

      if (!loc.name || !loc.name.trim()) missingNamesCount++;
      if (!loc.sourceAttribution || !loc.sourceAttribution.trim()) {
        missingOsmAttributionLocations++;
      }
      if (!loc.osmTags || Object.keys(loc.osmTags).length === 0) {
        missingOsmTagsLocations++;
      }

      const norm = normalizeName(loc.name);
      if (norm && !isGenericServiceName(loc)) {
        const cnKey = `${loc.category}:${norm}`;
        const cnArr = catNameMap.get(cnKey);
        if (cnArr) cnArr.push(loc);
        else catNameMap.set(cnKey, [loc]);

        const stripped = stripTrailingGenericSuffix(norm);
        if (stripped && stripped.length >= 2) {
          const csKey = `${loc.category}:${stripped}`;
          const csArr = catStrippedMap.get(csKey);
          if (csArr) csArr.push(loc);
          else catStrippedMap.set(csKey, [loc]);
        }
      }

      const stats = categoryStats.get(loc.category);
      if (stats) {
        stats.totalCount++;
        stats.byRegion[regionCode] = (stats.byRegion[regionCode] ?? 0) + 1;
        if (loc.subcategory) inc(stats.subcategories, loc.subcategory);
        if (isGenericServiceName(loc)) stats.genericFallbackCount++;
        else stats.namedCount++;

        if (loc.osmTags && Object.keys(loc.osmTags).length > 0) stats.hasOsmTagsCount++;
        if (loc.sourceAttribution && loc.sourceAttribution.trim()) {
          stats.hasSourceAttributionCount++;
        }
        if (loc.openingHours || hasTagValue(loc.osmTags, 'opening_hours')) {
          stats.hasOpeningHoursCount++;
        }
        if (
          hasTagValue(loc.osmTags, 'wheelchair') ||
          loc.amenities?.wheelchairAccessible === 'available' ||
          loc.amenities?.wheelchairAccessible === 'not_available'
        ) {
          stats.hasWheelchairTagCount++;
          inc(
            stats.wheelchairValues,
            loc.osmTags?.wheelchair || loc.amenities?.wheelchairAccessible || '(unknown)'
          );
        }

        const accessVal = loc.accessRaw || loc.osmTags?.access;
        if (accessVal || (loc.accessType && loc.accessType !== 'unknown')) {
          stats.hasAccessTagCount++;
        }
        inc(stats.accessTypeBreakdown, loc.accessType ?? 'unknown');
        if (accessVal) inc(stats.accessRaw, accessVal);

        const feeVal = loc.feeRaw || loc.osmTags?.fee;
        if (feeVal || (loc.feeStatus && loc.feeStatus !== 'unknown')) {
          stats.hasFeeTagCount++;
        }
        inc(stats.feeStatusBreakdown, loc.feeStatus ?? 'unknown');
        if (feeVal) inc(stats.feeRaw, feeVal);

        const seasonalVal = loc.seasonalRaw || loc.osmTags?.seasonal;
        if (seasonalVal || (loc.seasonalStatus && loc.seasonalStatus !== 'unknown')) {
          stats.hasSeasonalTagCount++;
        }
        inc(stats.seasonalStatusBreakdown, loc.seasonalStatus ?? 'unknown');
        if (seasonalVal) inc(stats.seasonalRaw, seasonalVal);

        if (loc.confirmedAttributes && loc.confirmedAttributes.length > 0) {
          stats.hasConfirmedAttributesCount++;
          for (const a of loc.confirmedAttributes) inc(stats.confirmedAttrs, a);
        }
        if (loc.inferredAttributes && loc.inferredAttributes.length > 0) {
          stats.hasInferredAttributesCount++;
          for (const a of loc.inferredAttributes) inc(stats.inferredAttrs, a);
        }
      }
    }

    // Collect duplicate groups without double-counting exact member ID sets
    const seenGroupMemberKeys = new Set<string>();
    let dupSeq = 0;

    const pushGroup = (
      members: HighwayServiceLocation[],
      source: DuplicateGroupReport['detectionSource']
    ) => {
      if (members.length < 2) return;
      const sortedIds = members
        .map((m) => m.id)
        .sort()
        .join('|');
      if (seenGroupMemberKeys.has(sortedIds)) return;
      seenGroupMemberKeys.add(sortedIds);

      let maxDist = 0;
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          const d = haversineMeters(members[i].coordinates, members[j].coordinates);
          if (d > maxDist) maxDist = d;
        }
      }

      const { classification, reason } = classifyDuplicateGroup(members, source);
      dupSeq++;
      duplicateGroups.push({
        groupId: `${regionCode}-DUP-${String(dupSeq).padStart(4, '0')}`,
        regionCode,
        detectionSource: source,
        maxDistanceMeters: Number(maxDist.toFixed(1)),
        classification,
        reason,
        memberCount: members.length,
        members: members
          .slice()
          .sort((a, b) => a.id.localeCompare(b.id))
          .map(summarizeDuplicateMember),
      });
    };

    // 1. Exact same coordinate groups (rounded 5 dp, ~1 m)
    for (const members of coord5dpMap.values()) {
      if (members.length >= 2) {
        pushGroup(members, 'same_coord_5dp');
      }
    }

    // 2. Same category + exact normalized non-generic name within 60 m
    for (const members of catNameMap.values()) {
      if (members.length < 2) continue;
      const visited = new Set<string>();
      for (let i = 0; i < members.length; i++) {
        if (visited.has(members[i].id)) continue;
        const cluster: HighwayServiceLocation[] = [members[i]];
        visited.add(members[i].id);
        for (let j = i + 1; j < members.length; j++) {
          if (visited.has(members[j].id)) continue;
          const dist = haversineMeters(members[i].coordinates, members[j].coordinates);
          if (dist <= 60) {
            cluster.push(members[j]);
            visited.add(members[j].id);
          }
        }
        if (cluster.length >= 2) {
          pushGroup(cluster, 'same_cat_name_proximity_60m');
        }
      }
    }

    // 3. Same category + stripped trailing generic suffix variant within 60 m
    for (const members of catStrippedMap.values()) {
      if (members.length < 2) continue;
      const distinctRawNorms = new Set(members.map((m) => normalizeName(m.name)));
      if (distinctRawNorms.size < 2) continue;
      const visited = new Set<string>();
      for (let i = 0; i < members.length; i++) {
        if (visited.has(members[i].id)) continue;
        const cluster: HighwayServiceLocation[] = [members[i]];
        visited.add(members[i].id);
        for (let j = i + 1; j < members.length; j++) {
          if (visited.has(members[j].id)) continue;
          const dist = haversineMeters(members[i].coordinates, members[j].coordinates);
          if (dist <= 60) {
            cluster.push(members[j]);
            visited.add(members[j].id);
          }
        }
        const clusterNorms = new Set(cluster.map((m) => normalizeName(m.name)));
        if (cluster.length >= 2 && clusterNorms.size >= 2) {
          pushGroup(cluster, 'name_variant_proximity_60m');
        }
      }
    }

    // Exits audit
    const regExitStats = {
      totalExits: pack.exits.length,
      withHighwayRef: 0,
      withoutHighwayRef: 0,
      norefYesOnly: 0,
      bothNorefYesAndCandidateRefs: 0,
      ambiguousCandidateRefsOnly: 0,
      insufficientSourceInfo: 0,
    };

    for (const ex of pack.exits) {
      if (regionIds.has(ex.id)) {
        duplicateIdsWithinRegion++;
      } else {
        regionIds.add(ex.id);
        const prevReg = globalIdToRegion.get(ex.id);
        if (prevReg && prevReg !== regionCode) {
          crossRegionOverlapIds++;
          const pair = [prevReg, regionCode].sort().join('-');
          crossRegionOverlapPairs[pair] = (crossRegionOverlapPairs[pair] ?? 0) + 1;
        } else {
          globalIdToRegion.set(ex.id, regionCode);
        }
      }

      const osmKey = `exit:${ex.osmElementType ?? 'node'}/${ex.osmElementId ?? ex.id}`;
      if (regionOsmKeys.has(osmKey)) {
        duplicateOsmKeysWithinRegion++;
      } else {
        regionOsmKeys.add(osmKey);
        const prevOsmReg = globalOsmKeyToRegion.get(osmKey);
        if (prevOsmReg && prevOsmReg !== regionCode) {
          crossRegionOverlapOsmKeys++;
        } else {
          globalOsmKeyToRegion.set(osmKey, regionCode);
        }
      }

      if (
        !ex.coordinates ||
        !Number.isFinite(ex.coordinates.lat) ||
        !Number.isFinite(ex.coordinates.lng)
      ) {
        invalidCoordinatesCount++;
      } else {
        const bReport = classifyBoundaryRecord({
          recordKind: 'exit',
          id: ex.id,
          regionCode,
          name: ex.name ?? null,
          category: 'motorway_junction',
          lat: ex.coordinates.lat,
          lng: ex.coordinates.lng,
          osmTags: ex.osmTags,
        });
        if (bReport) {
          if (bReport.passes025Tolerance) boundaryWarnings.push(bReport);
          else boundaryErrors.push(bReport);
        }
      }

      if (!ex.sourceAttribution || !ex.sourceAttribution.trim()) {
        missingOsmAttributionExits++;
      }

      const src = ex.exitHighwaySource ?? 'none';
      inc(exitHighwaySourceCounts, src);

      if (ex.highwayRef && ex.highwayRef.trim()) {
        exitsWithHighwayRef++;
        regExitStats.withHighwayRef++;
        continue;
      }

      exitsWithoutHighwayRef++;
      regExitStats.withoutHighwayRef++;

      const tags = ex.osmTags ?? {};
      const isNoRefYes = tags.noref?.trim().toLowerCase() === 'yes';
      const candidateRefs = tags['roadahead:candidate_highway_refs']?.trim() || null;
      const hasCandidateRefs = Boolean(candidateRefs);
      const hasExitRef = Boolean(ex.exitRef && ex.exitRef.trim());
      const hasOsmRef = hasTagValue(tags, 'ref');
      const hasName = Boolean(ex.name && ex.name.trim());
      const hasHighwayName = hasTagValue(tags, 'highway:name');
      const hasDestination = hasTagValue(tags, 'destination');

      if (hasExitRef) missingRefWithExitRef++;
      if (hasOsmRef) missingRefWithOsmRefTag++;
      if (hasName) missingRefWithName++;
      if (hasHighwayName) missingRefWithHighwayNameTag++;
      if (hasDestination) missingRefWithDestinationTag++;
      if (isNoRefYes && hasExitRef) norefYesWithExitRef++;
      if (candidateRefs) inc(candidateRefValueCounts, candidateRefs);

      let bucket: MissingHighwayRefExitSummary['bucket'];
      let insufficientSubBucket: MissingHighwayRefExitSummary['insufficientSubBucket'] = null;

      if (isNoRefYes && hasCandidateRefs) {
        bucket = 'bothNorefYesAndCandidateRefs';
        missingRefBuckets.bothNorefYesAndCandidateRefs++;
        regExitStats.bothNorefYesAndCandidateRefs++;
      } else if (isNoRefYes) {
        bucket = 'norefYesOnly';
        missingRefBuckets.norefYesOnly++;
        regExitStats.norefYesOnly++;
      } else if (hasCandidateRefs) {
        bucket = 'ambiguousCandidateRefsOnly';
        missingRefBuckets.ambiguousCandidateRefsOnly++;
        regExitStats.ambiguousCandidateRefsOnly++;
      } else {
        bucket = 'insufficientSourceInfo';
        missingRefBuckets.insufficientSourceInfo++;
        regExitStats.insufficientSourceInfo++;
        if (hasHighwayName && hasExitRef) {
          insufficientSubBucket = 'highwayNameAndExitRef';
          insufficientSubBuckets.highwayNameAndExitRef++;
        } else if (hasHighwayName) {
          insufficientSubBucket = 'highwayNameOnly';
          insufficientSubBuckets.highwayNameOnly++;
        } else if (hasExitRef) {
          insufficientSubBucket = 'exitRefOnly';
          insufficientSubBuckets.exitRefOnly++;
        } else if (hasDestination) {
          insufficientSubBucket = 'destinationOnly';
          insufficientSubBuckets.destinationOnly++;
        } else {
          insufficientSubBucket = 'bareJunction';
          insufficientSubBuckets.bareJunction++;
        }
      }

      missingRefSamples.push({
        id: ex.id,
        regionCode,
        lat: ex.coordinates.lat,
        lng: ex.coordinates.lng,
        name: ex.name ?? null,
        exitRef: ex.exitRef ?? null,
        exitHighwaySource: src,
        norefTag: tags.noref ?? null,
        candidateRefs,
        highwayNameTag: tags['highway:name'] ?? null,
        destinationTag: tags.destination ?? null,
        osmRefTag: tags.ref ?? null,
        bucket,
        insufficientSubBucket,
      });
    }

    missingRefByRegion[regionCode] = regExitStats;
  }

  fileHashLines.sort();
  const combinedArchivesSha256 = crypto
    .createHash('sha256')
    .update(`${fileHashLines.join('\n')}\n`)
    .digest('hex');

  const boundaryByClass: Record<string, number> = {};
  for (const r of [...boundaryWarnings, ...boundaryErrors]) {
    inc(boundaryByClass, r.classification);
  }

  const dupByClass: Record<string, number> = {};
  const dupBySource: Record<string, number> = {};
  for (const g of duplicateGroups) {
    inc(dupByClass, g.classification);
    inc(dupBySource, g.detectionSource);
  }

  // Also compute same-category duplicate group count (closely matching Audit v2 metric definitions)
  const sameCategoryDuplicateGroups = duplicateGroups.filter(
    (g) => g.classification !== 'different_facilities_same_location'
  );
  const exactDuplicateOsmGroups = duplicateGroups.filter(
    (g) => g.classification === 'exact_duplicate_osm_record'
  );
  const nameVariantGroups = duplicateGroups.filter(
    (g) => g.classification === 'possible_normalization_or_name_variant'
  );
  const differentFacilityGroups = duplicateGroups.filter(
    (g) => g.classification === 'different_facilities_same_location'
  );
  const colocatedServiceGroups = duplicateGroups.filter(
    (g) => g.classification === 'legitimate_colocated_service'
  );
  const multiLevelGroups = duplicateGroups.filter(
    (g) => g.classification === 'multi_level_indoor_distinct'
  );

  const categoryReports: CategoryQualityReport[] = ALL_CATEGORIES.map((cat) => {
    const s = categoryStats.get(cat)!;
    return {
      category: cat,
      label: CATEGORY_LABELS[cat],
      isPhase6Category: PHASE6_CATEGORIES.includes(cat),
      totalCount: s.totalCount,
      byRegion: s.byRegion,
      subcategories: topEntries(s.subcategories, 12),
      namedCount: s.namedCount,
      genericFallbackCount: s.genericFallbackCount,
      hasOsmTagsCount: s.hasOsmTagsCount,
      hasSourceAttributionCount: s.hasSourceAttributionCount,
      hasOpeningHoursCount: s.hasOpeningHoursCount,
      hasWheelchairTagCount: s.hasWheelchairTagCount,
      hasAccessTagCount: s.hasAccessTagCount,
      hasFeeTagCount: s.hasFeeTagCount,
      hasSeasonalTagCount: s.hasSeasonalTagCount,
      hasConfirmedAttributesCount: s.hasConfirmedAttributesCount,
      hasInferredAttributesCount: s.hasInferredAttributesCount,
      accessTypeBreakdown: s.accessTypeBreakdown,
      feeStatusBreakdown: s.feeStatusBreakdown,
      seasonalStatusBreakdown: s.seasonalStatusBreakdown,
      topAccessRaw: topEntries(s.accessRaw, 8),
      topFeeRaw: topEntries(s.feeRaw, 8),
      topSeasonalRaw: topEntries(s.seasonalRaw, 8),
      topWheelchairValues: topEntries(s.wheelchairValues, 6),
      topConfirmedAttributes: topEntries(s.confirmedAttrs, 12),
      topInferredAttributes: topEntries(s.inferredAttrs, 12),
    };
  });

  const archiveErrorsCount = regionRows.filter((r) => !r.archiveValid).length;
  const frontendErrorsCount = regionRows.filter((r) => !r.frontendValid).length;

  const confirmedProblems: string[] = [];
  if (manifestErrors.length > 0) {
    confirmedProblems.push(...manifestErrors);
  }
  if (archiveErrorsCount > 0) {
    confirmedProblems.push(`${archiveErrorsCount} region archive(s) failed validateRegionalPackArchive.`);
  }
  if (frontendErrorsCount > 0) {
    confirmedProblems.push(`${frontendErrorsCount} region archive(s) failed frontend validateDecompressedPack.`);
  }
  if (invalidCoordinatesCount > 0) {
    confirmedProblems.push(`${invalidCoordinatesCount} record(s) have invalid/non-finite coordinates.`);
  }
  if (duplicateIdsWithinRegion > 0) {
    confirmedProblems.push(`${duplicateIdsWithinRegion} duplicate record ID(s) found within individual regions.`);
  }
  if (duplicateOsmKeysWithinRegion > 0) {
    confirmedProblems.push(`${duplicateOsmKeysWithinRegion} duplicate OSM element key(s) found within individual regions.`);
  }
  if (missingNamesCount > 0) {
    confirmedProblems.push(`${missingNamesCount} location record(s) are missing a name.`);
  }
  if (boundaryErrors.length > 0) {
    confirmedProblems.push(
      `${boundaryErrors.length} record(s) lie outside the authoritative ${REGION_BOUNDS_TOLERANCE_DEG}° regional tolerance.`
    );
  }
  if (wrongLicensePacks > 0 || wrongAttributionPacks > 0) {
    confirmedProblems.push(
      `License/attribution mismatch on packs (wrongLicense=${wrongLicensePacks}, wrongAttribution=${wrongAttributionPacks}).`
    );
  }

  const acceptableLimitations: string[] = [
    `${exitsWithoutHighwayRef} of ${totalExits} motorway_junction exits (${pct(exitsWithoutHighwayRef, totalExits)}) lack an unambiguous highwayRef in OSM (${missingRefBuckets.norefYesOnly} tagged noref=yes only, ${missingRefBuckets.bothNorefYesAndCandidateRefs} tagged noref=yes plus candidate refs, ${missingRefBuckets.ambiguousCandidateRefsOnly} ambiguous multi-ref candidates, ${missingRefBuckets.insufficientSourceInfo} insufficient OSM source info).`,
    `${boundaryWarnings.length} record(s) sit outside strict rectangular boxes but within the authoritative ${REGION_BOUNDS_TOLERANCE_DEG}° tolerance (near-border/coastal/offshore tolerance cases; see full breakdown).`,
    `${crossRegionOverlapIds} record ID(s) (${crossRegionOverlapOsmKeys} OSM element key(s)) appear in more than one adjacent provincial/territorial Geofabrik extract along shared borders${Object.keys(crossRegionOverlapPairs).length > 0 ? ` (${topEntries(crossRegionOverlapPairs, 8).map((p) => `${p.value}=${p.count}`).join(', ')})` : ''}; frontend merges handle cross-region deduplication.`,
    `${differentFacilityGroups.length} same-coordinate group(s) represent different facility categories co-located at one site, ${colocatedServiceGroups.length} represent legitimate co-located services of the same category, and ${multiLevelGroups.length} represent distinct indoor levels.`,
    `Community-mapped OSM amenities (especially drinking water, showers, picnic tables, playgrounds) frequently omit optional metadata such as opening_hours, wheelchair, fee, or seasonal tags; missing values are preserved as unknown rather than fabricated.`,
  ];

  const futureImprovements: string[] = [
    exactDuplicateOsmGroups.length > 0
      ? `Review ${exactDuplicateOsmGroups.length} within-region exact duplicate / node-plus-polygon group(s) before changing conservative deduplication rules.`
      : 'No within-region exact duplicate OSM/node-plus-polygon groups flagged.',
    nameVariantGroups.length > 0
      ? `Review ${nameVariantGroups.length} possible normalization/name-variant duplicate group(s) (e.g., generic fallback paired with named record, or trailing category suffixes) to decide whether conservative alias handling is warranted.`
      : 'No trailing-suffix normalization/name-variant duplicate groups flagged in this artifact.',
    totalConservativeMergeCandidates > 0
      ? `The app's conservative deduplicator currently flags ${totalConservativeMergeCandidates} candidate merge(s) across the 13 regions; review whether pipeline-stage reporting should surface those counts alongside raw counts.`
      : 'Zero additional merges triggered by deduplicateConservativeLocations.',
    missingRefBuckets.ambiguousCandidateRefsOnly > 0 || missingRefBuckets.bothNorefYesAndCandidateRefs > 0
      ? `Inspect ${missingRefBuckets.ambiguousCandidateRefsOnly + missingRefBuckets.bothNorefYesAndCandidateRefs} exit(s) carrying roadahead:candidate_highway_refs to see whether ramp/way geometry can safely disambiguate additional highwayRef values without guessing.`
      : 'No exits carry unresolved roadahead:candidate_highway_refs.',
    boundaryByClass.neighbouring_region_border_buffer
      ? `Review ${boundaryByClass.neighbouring_region_border_buffer} border-buffer record(s) where exact polygon lookup resolves to a neighbouring province/territory inside the ${REGION_BOUNDS_TOLERANCE_DEG}° box tolerance.`
      : 'No neighbouring-region polygon mismatches inside the 0.25° tolerance band.',
    'Keep Phase 6 attribute coverage (access, fee, seasonal, opening_hours, wheelchair) visible in UI filters as unknown vs confirmed so drivers never misinterpret unmapped OSM tags as unavailable.',
  ];

  const reportJson = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: {
      sourceRunId: args.sourceRunId,
      artifactName: args.artifactName,
      artifactId: args.artifactId,
      artifactDigest: args.artifactDigest,
      artifactSizeBytes: args.artifactSizeBytes,
      artifactCreatedAt: args.artifactCreatedAt,
      sourceWorkflowUrl: args.sourceWorkflowUrl,
      sourceHeadSha: args.sourceHeadSha,
      datasetSourceDir: args.dir,
      isLocalBaselineDryRun: args.allowBaselineDryRun,
      manifestSha256,
      licenseFileSha256: licenseSha256,
      combinedArchivesSha256,
    },
    manifestSummary: {
      generatedAt: manifest.generatedAt ?? null,
      licenseId: manifest.license?.id ?? null,
      attribution: manifest.license?.attribution ?? null,
      availableCount: manifest.availableCount ?? null,
      unavailableCount: manifest.unavailableCount ?? null,
      regionCount: manifest.regions.length,
    },
    totals: {
      regionsAudited: regionRows.length,
      locations: totalLocations,
      exits: totalExits,
      totalRecords: totalLocations + totalExits,
      compressedBytes: totalGzBytes,
      uncompressedBytes: totalUncompressedBytes,
      invalidCoordinates: invalidCoordinatesCount,
      duplicateIdsWithinRegion,
      duplicateOsmKeysWithinRegion,
      crossRegionOverlapIds,
      crossRegionOverlapOsmKeys,
      crossRegionOverlapPairs,
      missingNames: missingNamesCount,
      missingOsmAttributionLocations,
      missingOsmAttributionExits,
      missingOsmTagsLocations,
      archiveValidationFailures: archiveErrorsCount,
      frontendValidationFailures: frontendErrorsCount,
      boundaryToleranceDeg: REGION_BOUNDS_TOLERANCE_DEG,
      boundaryStrictBoxWarnings: boundaryWarnings.length,
      boundaryToleranceFailures: boundaryErrors.length,
      archiveRawWarningLines: archiveWarningsRaw.length,
      duplicateGroupsTotal: duplicateGroups.length,
      sameCategoryDuplicateGroups: sameCategoryDuplicateGroups.length,
      conservativeDeduplicatorMergeCount: totalConservativeMergeCandidates,
      exitsWithHighwayRef,
      exitsWithoutHighwayRef,
    },
    regions: regionRows,
    findings: {
      confirmedProblems,
      acceptableOsmLimitations: acceptableLimitations,
      itemsRequiringFutureImprovement: futureImprovements,
    },
    boundaryAudit: {
      toleranceDeg: REGION_BOUNDS_TOLERANCE_DEG,
      classificationCounts: boundaryByClass,
      warningsWithinToleranceCount: boundaryWarnings.length,
      failuresOutsideToleranceCount: boundaryErrors.length,
      failuresOutsideTolerance: boundaryErrors,
      warningsWithinTolerance: boundaryWarnings,
    },
    duplicateAudit: {
      totalGroups: duplicateGroups.length,
      sameCategoryGroups: sameCategoryDuplicateGroups.length,
      conservativeDeduplicatorMergeCount: totalConservativeMergeCandidates,
      byClassification: dupByClass,
      byDetectionSource: dupBySource,
      groups: duplicateGroups,
    },
    exitHighwayRefAudit: {
      totalExits,
      withHighwayRef: exitsWithHighwayRef,
      withoutHighwayRef: exitsWithoutHighwayRef,
      exitHighwaySourceCounts,
      missingRefBuckets,
      insufficientSubBuckets,
      missingRefFieldCoverage: {
        withExitRef: missingRefWithExitRef,
        withOsmRefTag: missingRefWithOsmRefTag,
        withName: missingRefWithName,
        withHighwayNameTag: missingRefWithHighwayNameTag,
        withDestinationTag: missingRefWithDestinationTag,
        norefYesWithExitRef,
      },
      topCandidateHighwayRefValues: topEntries(candidateRefValueCounts, 20),
      byRegion: missingRefByRegion,
      // Include all missing-ref exit records for full drill-down in JSON
      missingRefExits: missingRefSamples,
    },
    categoryQuality: categoryReports,
  };

  // Build Markdown report
  const md: string[] = [];
  md.push('# RoadAhead — Phase 6 Dataset Quality Review');
  md.push('');
  md.push(`- **Generated:** ${reportJson.generatedAt}`);
  md.push(`- **Source GitHub Actions Run ID:** \`${args.sourceRunId}\``);
  md.push(`- **Artifact Name:** \`${args.artifactName}\``);
  if (args.artifactId) md.push(`- **Artifact ID:** \`${args.artifactId}\``);
  md.push(
    `- **GitHub Artifact Digest:** ${args.artifactDigest ? `\`${args.artifactDigest}\`` : '_not provided by GitHub API_'}`
  );
  if (args.artifactSizeBytes !== null) {
    md.push(
      `- **Artifact Zip Size:** ${args.artifactSizeBytes.toLocaleString()} B (${(args.artifactSizeBytes / (1024 * 1024)).toFixed(2)} MiB)`
    );
  }
  if (args.artifactCreatedAt) md.push(`- **Artifact Created At:** \`${args.artifactCreatedAt}\``);
  if (args.sourceHeadSha) md.push(`- **Source Workflow Commit SHA:** \`${args.sourceHeadSha}\``);
  if (args.sourceWorkflowUrl) md.push(`- **Source Workflow Run URL:** ${args.sourceWorkflowUrl}`);
  md.push(`- **Manifest SHA-256:** \`${manifestSha256}\``);
  md.push(`- **ODbL-LICENSE.txt SHA-256:** \`${licenseSha256 ?? 'missing'}\``);
  md.push(`- **Combined Archives SHA-256 (sorted fileName:sha256:bytes):** \`${combinedArchivesSha256}\``);
  md.push(`- **Manifest License:** \`${manifest.license?.id ?? 'unknown'}\` (${manifest.license?.attribution ?? 'missing'})`);
  if (args.allowBaselineDryRun) {
    md.push('');
    md.push('> **WARNING:** This run used `--allow-baseline-dry-run` against a local baseline directory — NOT a GitHub Actions artifact.');
  }
  md.push('');

  md.push('## 1. Executive Summary');
  md.push('');
  md.push('| Metric | Value |');
  md.push('|---|---:|');
  md.push(`| Regions audited | ${regionRows.length} / ${ALL_REGION_CODES.length} |`);
  md.push(`| Total service locations | ${totalLocations.toLocaleString()} |`);
  md.push(`| Total highway exits | ${totalExits.toLocaleString()} |`);
  md.push(`| Total records | ${(totalLocations + totalExits).toLocaleString()} |`);
  md.push(`| Compressed size (13 .json.gz) | ${(totalGzBytes / (1024 * 1024)).toFixed(2)} MiB (${totalGzBytes.toLocaleString()} B) |`);
  md.push(`| Uncompressed JSON size | ${(totalUncompressedBytes / (1024 * 1024)).toFixed(2)} MiB |`);
  md.push(`| Invalid coordinates | ${invalidCoordinatesCount} |`);
  md.push(`| Duplicate IDs (within region) | ${duplicateIdsWithinRegion} |`);
  md.push(`| Duplicate OSM keys (within region) | ${duplicateOsmKeysWithinRegion} |`);
  md.push(`| Cross-region border-overlap IDs | ${crossRegionOverlapIds} |`);
  md.push(`| Missing location names | ${missingNamesCount} |`);
  md.push(`| Archive validation failures | ${archiveErrorsCount} |`);
  md.push(`| Frontend validation failures | ${frontendErrorsCount} |`);
  md.push(`| Exits with highwayRef | ${exitsWithHighwayRef.toLocaleString()} (${pct(exitsWithHighwayRef, totalExits)}) |`);
  md.push(`| Exits missing highwayRef | ${exitsWithoutHighwayRef.toLocaleString()} (${pct(exitsWithoutHighwayRef, totalExits)}) |`);
  md.push(`| Boundary strict-box warnings (within ${REGION_BOUNDS_TOLERANCE_DEG}°) | ${boundaryWarnings.length} |`);
  md.push(`| Boundary failures (outside ${REGION_BOUNDS_TOLERANCE_DEG}°) | ${boundaryErrors.length} |`);
  md.push(`| Possible duplicate groups (all detections) | ${duplicateGroups.length} |`);
  md.push(`| Same-category duplicate groups | ${sameCategoryDuplicateGroups.length} |`);
  md.push(`| Conservative deduplicator merge candidates | ${totalConservativeMergeCandidates} |`);
  md.push('');

  md.push('### Key Verdict Breakdown');
  md.push('');
  md.push('#### Confirmed Problems');
  if (confirmedProblems.length === 0) {
    md.push('- None detected.');
  } else {
    for (const p of confirmedProblems) md.push(`- ${p}`);
  }
  md.push('');
  md.push('#### Acceptable OSM Limitations');
  for (const l of acceptableLimitations) md.push(`- ${l}`);
  md.push('');
  md.push('#### Items Requiring Future Improvement');
  for (const f of futureImprovements) md.push(`- ${f}`);
  md.push('');

  md.push('## 2. Regional Archives & Checksums (13 / 13)');
  md.push('');
  md.push('| Region | Snapshot | Locations | Exits | Total | Gzip (KB) | Warnings | Archive | Frontend | SHA-256 (prefix) |');
  md.push('|---|---|---:|---:|---:|---:|---:|---|---|---|');
  for (const r of regionRows) {
    md.push(
      `| ${r.regionCode} (${mdCell(r.regionName)}) | ${r.snapshotDate} | ${r.locations.toLocaleString()} | ${r.exits.toLocaleString()} | ${r.total.toLocaleString()} | ${(r.gzBytes / 1024).toFixed(1)} | ${r.archiveWarningCount} | ${r.archiveValid ? 'PASS' : 'FAIL'} | ${r.frontendValid ? 'PASS' : 'FAIL'} | \`${r.sha256.slice(0, 16)}\` |`
    );
  }
  md.push('');

  md.push(`## 3. Regional Boundary Audit (\`regionBoundsValidation.ts\`, tolerance = ${REGION_BOUNDS_TOLERANCE_DEG}°)`);
  md.push('');
  md.push(`- **Strict-box warnings passing ${REGION_BOUNDS_TOLERANCE_DEG}° tolerance:** ${boundaryWarnings.length}`);
  md.push(`- **True failures outside ${REGION_BOUNDS_TOLERANCE_DEG}° tolerance:** ${boundaryErrors.length}`);
  md.push('');
  if (Object.keys(boundaryByClass).length > 0) {
    md.push('| Classification | Count |');
    md.push('|---|---:|');
    for (const [cls, count] of Object.entries(boundaryByClass).sort((a, b) => b[1] - a[1])) {
      md.push(`| \`${cls}\` | ${count} |`);
    }
    md.push('');
  }
  const allFlaggedBoundary = [...boundaryErrors, ...boundaryWarnings];
  if (allFlaggedBoundary.length === 0) {
    md.push('No records fell outside strict rectangular region bounds.');
  } else {
    md.push('| Region | Kind | ID | Name | Category | Lat | Lng | Max Offset (°) | 0.25° Pass | Exact Poly | Classification |');
    md.push('|---|---|---|---|---|---:|---:|---:|---|---|---|');
    for (const b of allFlaggedBoundary) {
      md.push(
        `| ${b.regionCode} | ${b.recordKind} | \`${mdCell(b.id)}\` | ${mdCell(b.name)} | \`${b.category}\` | ${b.lat.toFixed(6)} | ${b.lng.toFixed(6)} | ${b.maxOffsetDeg.toFixed(4)} | ${b.passes025Tolerance ? 'YES' : 'NO'} | ${b.polygonRegionsAtPoint.join(', ') || 'none'} | \`${b.classification}\` |`
      );
    }
  }
  md.push('');

  md.push('## 4. Possible Duplicate Investigation');
  md.push('');
  md.push(`- **Total flagged groups:** ${duplicateGroups.length} (exact 5dp same-coordinate + same-category/name ≤60 m + trailing-suffix name variants ≤60 m)`);
  md.push(`- **Same-category groups (excluding multi-category co-location):** ${sameCategoryDuplicateGroups.length}`);
  md.push(`- **Conservative deduplicator (\`deduplicateConservativeLocations\`) merge candidates:** ${totalConservativeMergeCandidates}`);
  md.push('');
  md.push('| Classification | Groups |');
  md.push('|---|---:|');
  for (const [cls, count] of Object.entries(dupByClass).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${cls}\` | ${count} |`);
  }
  md.push('');
  md.push('| Detection Method | Groups |');
  md.push('|---|---:|');
  for (const [src, count] of Object.entries(dupBySource).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${src}\` | ${count} |`);
  }
  md.push('');
  if (duplicateGroups.length > 0) {
    const MAX_MD_GROUPS = 200;
    const shownGroups = duplicateGroups.slice(0, MAX_MD_GROUPS);
    md.push(
      `Showing ${shownGroups.length} of ${duplicateGroups.length} flagged group(s) (complete list is in \`DATASET_QUALITY_REVIEW.json\`).`
    );
    md.push('');
    md.push('| Group | Region | Source | Classification | Dist (m) | Members (ID / Category / Name / Type) | Reason |');
    md.push('|---|---|---|---|---:|---|---|');
    for (const g of shownGroups) {
      const membersStr = g.members
        .map((m) => `\`${m.id}\` (${m.category}: ${mdCell(m.name)} [${m.osmElementType}${m.level ? `, lvl=${m.level}` : ''}])`)
        .join('; ');
      md.push(
        `| \`${g.groupId}\` | ${g.regionCode} | \`${g.detectionSource}\` | \`${g.classification}\` | ${g.maxDistanceMeters} | ${membersStr} | ${mdCell(g.reason)} |`
      );
    }
    md.push('');
  }

  md.push('## 5. Missing `highwayRef` Exits Investigation');
  md.push('');
  md.push(`- **Total exits:** ${totalExits.toLocaleString()}`);
  md.push(`- **With \`highwayRef\`:** ${exitsWithHighwayRef.toLocaleString()} (${pct(exitsWithHighwayRef, totalExits)})`);
  md.push(`- **Missing \`highwayRef\`:** ${exitsWithoutHighwayRef.toLocaleString()} (${pct(exitsWithoutHighwayRef, totalExits)})`);
  md.push('');
  md.push('### `exitHighwaySource` Distribution (All Exits)');
  md.push('');
  md.push('| Source | Exits | Share |');
  md.push('|---|---:|---:|');
  for (const [src, count] of Object.entries(exitHighwaySourceCounts).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${src}\` | ${count.toLocaleString()} | ${pct(count, totalExits)} |`);
  }
  md.push('');
  md.push('### Exclusive Classification of Missing-`highwayRef` Exits');
  md.push('');
  md.push('| Bucket | Count | Share of Missing |');
  md.push('|---|---:|---:|');
  md.push(`| \`noref=yes\` only | ${missingRefBuckets.norefYesOnly.toLocaleString()} | ${pct(missingRefBuckets.norefYesOnly, exitsWithoutHighwayRef)} |`);
  md.push(`| Both \`noref=yes\` and \`roadahead:candidate_highway_refs\` | ${missingRefBuckets.bothNorefYesAndCandidateRefs.toLocaleString()} | ${pct(missingRefBuckets.bothNorefYesAndCandidateRefs, exitsWithoutHighwayRef)} |`);
  md.push(`| \`roadahead:candidate_highway_refs\` only (ambiguous) | ${missingRefBuckets.ambiguousCandidateRefsOnly.toLocaleString()} | ${pct(missingRefBuckets.ambiguousCandidateRefsOnly, exitsWithoutHighwayRef)} |`);
  md.push(`| Insufficient source info (neither tag) | ${missingRefBuckets.insufficientSourceInfo.toLocaleString()} | ${pct(missingRefBuckets.insufficientSourceInfo, exitsWithoutHighwayRef)} |`);
  md.push('');
  md.push('#### Breakdown of `insufficientSourceInfo`');
  md.push('');
  md.push('| Sub-bucket | Count |');
  md.push('|---|---:|');
  md.push(`| \`highway:name\` + \`exitRef\` | ${insufficientSubBuckets.highwayNameAndExitRef} |`);
  md.push(`| \`highway:name\` only | ${insufficientSubBuckets.highwayNameOnly} |`);
  md.push(`| \`exitRef\` only | ${insufficientSubBuckets.exitRefOnly} |`);
  md.push(`| \`destination\` only | ${insufficientSubBuckets.destinationOnly} |`);
  md.push(`| Bare junction (none of the above) | ${insufficientSubBuckets.bareJunction} |`);
  md.push('');
  md.push('#### Tag Presence on Missing-`highwayRef` Exits');
  md.push('');
  md.push(`- \`exitRef\` populated: **${missingRefWithExitRef}** (of which \`noref=yes\`: **${norefYesWithExitRef}**)`);
  md.push(`- \`osmTags.ref\` populated: **${missingRefWithOsmRefTag}**`);
  md.push(`- \`name\` populated: **${missingRefWithName}**`);
  md.push(`- \`osmTags['highway:name']\` populated: **${missingRefWithHighwayNameTag}**`);
  md.push(`- \`osmTags.destination\` populated: **${missingRefWithDestinationTag}**`);
  md.push('');
  const topCand = topEntries(candidateRefValueCounts, 15);
  if (topCand.length > 0) {
    md.push('#### Top `roadahead:candidate_highway_refs` Values');
    md.push('');
    md.push('| Candidate Refs | Count |');
    md.push('|---|---:|');
    for (const c of topCand) md.push(`| \`${mdCell(c.value)}\` | ${c.count} |`);
    md.push('');
  }
  md.push('#### Missing `highwayRef` by Region');
  md.push('');
  md.push('| Region | Total Exits | With Ref | Missing Ref | `noref` only | Both | Candidates only | Insufficient |');
  md.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const code of ALL_REGION_CODES) {
    const r = missingRefByRegion[code];
    md.push(
      `| ${code} | ${r.totalExits} | ${r.withHighwayRef} | ${r.withoutHighwayRef} | ${r.norefYesOnly} | ${r.bothNorefYesAndCandidateRefs} | ${r.ambiguousCandidateRefsOnly} | ${r.insufficientSourceInfo} |`
    );
  }
  md.push('');

  md.push('## 6. Category Coverage & Attribute Quality (Phase 6 + Core)');
  md.push('');
  md.push('### Summary Across All 16 Categories');
  md.push('');
  md.push('| Category | Phase 6? | Total | OSM Named | Generic Fallback | `access` | `fee` | `seasonal` | `opening_hours` | `wheelchair` | Confirmed Attrs | Inferred Attrs |');
  md.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const c of categoryReports) {
    md.push(
      `| \`${c.category}\` (${c.label}) | ${c.isPhase6Category ? 'Yes' : 'Core'} | ${c.totalCount.toLocaleString()} | ${c.namedCount.toLocaleString()} (${pct(c.namedCount, c.totalCount)}) | ${c.genericFallbackCount.toLocaleString()} | ${pct(c.hasAccessTagCount, c.totalCount)} | ${pct(c.hasFeeTagCount, c.totalCount)} | ${pct(c.hasSeasonalTagCount, c.totalCount)} | ${pct(c.hasOpeningHoursCount, c.totalCount)} | ${pct(c.hasWheelchairTagCount, c.totalCount)} | ${pct(c.hasConfirmedAttributesCount, c.totalCount)} | ${pct(c.hasInferredAttributesCount, c.totalCount)} |`
    );
  }
  md.push('');

  md.push('### Phase 6 Categories — 13-Region Matrix');
  md.push('');
  md.push(`| Category | Total | ${ALL_REGION_CODES.join(' | ')} |`);
  md.push(`|---|---:|${ALL_REGION_CODES.map(() => '---:').join('|')}|`);
  for (const c of categoryReports.filter((r) => r.isPhase6Category)) {
    md.push(
      `| \`${c.category}\` | ${c.totalCount.toLocaleString()} | ${ALL_REGION_CODES.map((code) => (c.byRegion[code] ?? 0).toLocaleString()).join(' | ')} |`
    );
  }
  md.push('');

  md.push('### Phase 6 Categories — Detailed Attribute Breakdown');
  md.push('');
  for (const c of categoryReports.filter((r) => r.isPhase6Category)) {
    md.push(`#### ${c.label} (\`${c.category}\`) — ${c.totalCount.toLocaleString()} records`);
    md.push('');
    md.push(
      `- **Names:** ${c.namedCount.toLocaleString()} OSM-named (${pct(c.namedCount, c.totalCount)}), ${c.genericFallbackCount.toLocaleString()} generic fallback (${pct(c.genericFallbackCount, c.totalCount)})`
    );
    md.push(
      `- **Provenance:** \`osmTags\`=${pct(c.hasOsmTagsCount, c.totalCount)}, \`sourceAttribution\`=${pct(c.hasSourceAttributionCount, c.totalCount)}`
    );
    md.push(
      `- **Attributes:** \`access\`=${c.hasAccessTagCount.toLocaleString()} (${pct(c.hasAccessTagCount, c.totalCount)}), \`fee\`=${c.hasFeeTagCount.toLocaleString()} (${pct(c.hasFeeTagCount, c.totalCount)}), \`seasonal\`=${c.hasSeasonalTagCount.toLocaleString()} (${pct(c.hasSeasonalTagCount, c.totalCount)}), \`opening_hours\`=${c.hasOpeningHoursCount.toLocaleString()} (${pct(c.hasOpeningHoursCount, c.totalCount)}), \`wheelchair\`=${c.hasWheelchairTagCount.toLocaleString()} (${pct(c.hasWheelchairTagCount, c.totalCount)})`
    );
    if (c.subcategories.length > 0) {
      md.push(
        `- **Subcategories:** ${c.subcategories.map((s) => `\`${s.value}\`=${s.count}`).join(', ')}`
      );
    }
    if (c.topAccessRaw.length > 0) {
      md.push(
        `- **Top \`access\` values:** ${c.topAccessRaw.map((s) => `\`${s.value}\`=${s.count}`).join(', ')}`
      );
    }
    if (c.topFeeRaw.length > 0) {
      md.push(
        `- **Top \`fee\` values:** ${c.topFeeRaw.map((s) => `\`${s.value}\`=${s.count}`).join(', ')}`
      );
    }
    if (c.topSeasonalRaw.length > 0) {
      md.push(
        `- **Top \`seasonal\` values:** ${c.topSeasonalRaw.map((s) => `\`${s.value}\`=${s.count}`).join(', ')}`
      );
    }
    if (c.topConfirmedAttributes.length > 0) {
      md.push(
        `- **Confirmed attributes:** ${c.topConfirmedAttributes.map((s) => `\`${s.value}\`=${s.count}`).join(', ')}`
      );
    }
    if (c.topInferredAttributes.length > 0) {
      md.push(
        `- **Inferred attributes:** ${c.topInferredAttributes.map((s) => `\`${s.value}\`=${s.count}`).join(', ')}`
      );
    }
    md.push('');
  }

  fs.mkdirSync(args.outDir, { recursive: true });
  const jsonOutPath = path.join(args.outDir, 'DATASET_QUALITY_REVIEW.json');
  const mdOutPath = path.join(args.outDir, 'DATASET_QUALITY_REVIEW.md');
  fs.writeFileSync(jsonOutPath, JSON.stringify(reportJson, null, 2), 'utf8');
  fs.writeFileSync(mdOutPath, `${md.join('\n')}\n`, 'utf8');

  console.log(`Audit complete for source run ${args.sourceRunId} (${args.artifactName})`);
  console.log(`Artifact digest: ${args.artifactDigest ?? 'not provided'}`);
  console.log(`Manifest SHA-256: ${manifestSha256}`);
  console.log(`Combined archives SHA-256: ${combinedArchivesSha256}`);
  console.log(
    `Totals: ${regionRows.length}/13 regions | locations=${totalLocations} | exits=${totalExits} | total=${totalLocations + totalExits} | boundaryWarnings=${boundaryWarnings.length} | boundaryErrors=${boundaryErrors.length} | dupGroups=${duplicateGroups.length} | missingHighwayRef=${exitsWithoutHighwayRef}`
  );
  console.log(`Reports written to: ${mdOutPath} and ${jsonOutPath}`);

  if (
    manifestErrors.length > 0 ||
    archiveErrorsCount > 0 ||
    frontendErrorsCount > 0 ||
    invalidCoordinatesCount > 0 ||
    duplicateIdsWithinRegion > 0 ||
    duplicateOsmKeysWithinRegion > 0 ||
    missingNamesCount > 0 ||
    boundaryErrors.length > 0
  ) {
    console.error('Audit detected hard integrity failure(s) — see report for details.');
    process.exitCode = 1;
  }
}

main();
