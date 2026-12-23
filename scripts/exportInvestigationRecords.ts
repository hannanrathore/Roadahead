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
  sourceRunStatus: string | null;
  sourceRunConclusion: string | null;
  allowBaselineDryRun: boolean;
}

const EARTH_RADIUS_KM = 6371;
const ALL_REGION_CODES: ProvinceTerritoryCode[] = REGIONAL_SOURCE_CONFIGS.map(
  (cfg) => cfg.regionCode
);

const ALL_CATEGORIES: ServiceCategory[] = [
  'fuel',
  'ev_charging',
  'restaurant',
  'hotel',
  'rest_area',
  'truck_stop',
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

const CATEGORY_OSM_SOURCE_MAP: Record<ServiceCategory, string[]> = {
  fuel: ['amenity=fuel (non-HGV)'],
  ev_charging: ['amenity=charging_station'],
  restaurant: ['amenity=restaurant', 'amenity=fast_food', 'amenity=cafe'],
  hotel: ['tourism=hotel', 'tourism=motel'],
  rest_area: ['highway=rest_area', 'highway=services'],
  truck_stop: ['amenity=fuel (HGV/diesel/truck_stop)', 'amenity=parking (HGV)'],
  washroom: ['amenity=toilets'],
  drinking_water: ['amenity=drinking_water', 'man_made=water_tap (potable/unspecified)'],
  shower: ['amenity=shower'],
  picnic_site: [
    'tourism=picnic_site',
    'amenity=shelter + shelter_type=picnic_shelter',
    'leisure=picnic_table',
  ],
  beach: ['natural=beach', 'leisure=beach_resort'],
  park: ['leisure=park', 'leisure=nature_reserve', 'boundary=national_park'],
  viewpoint: ['tourism=viewpoint'],
  attraction: ['tourism=attraction'],
  campsite: ['tourism=camp_site', 'tourism=caravan_site'],
  playground: ['leisure=playground'],
};

const NAME_VARIANT_SUFFIXES = [
  'gas bar',
  'gas station',
  'service station',
  'fuel station',
  'petrol station',
  'coffee house',
  'coffee shop',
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

type BoundaryClassification =
  | 'outside_025_tolerance'
  | 'inside_assigned_polygon_bbox_artifact'
  | 'neighbouring_region_border_buffer'
  | 'coastal_or_border_outside_simplified_polygon';

interface ExportedBoundaryRecord {
  recordKind: 'location' | 'exit';
  id: string;
  regionCode: ProvinceTerritoryCode;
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
  strictBoxBounds: { south: number; west: number; north: number; east: number };
  dLatDeg: number;
  dLngDeg: number;
  maxOffsetDeg: number;
  approxRectOffsetKm: number;
  passes025Tolerance: boolean;
  strictBoxPass: boolean;
  polygonRegionsAtPoint: ProvinceTerritoryCode[];
  polygonRegionsAt0002Pad: ProvinceTerritoryCode[];
  polygonRegionsAt005Pad: ProvinceTerritoryCode[];
  polygonRegionsAt025Pad: ProvinceTerritoryCode[];
  assignedRegionInExactPolygon: boolean;
  classification: BoundaryClassification;
  note: string;
  municipality: string | null;
  address: string | null;
  operator: string | null;
  brand: string | null;
  osmTags: Record<string, string>;
}

type DuplicatePrimaryClassification =
  | 'confirmed_duplicate'
  | 'legitimate_separate_facilities'
  | 'uncertain';

interface ExportedDuplicateMember {
  id: string;
  name: string;
  category: ServiceCategory;
  subcategory: string | null;
  provinceCode: ProvinceTerritoryCode | null;
  coordinates: { lat: number; lng: number };
  osmElementType: string;
  osmElementId: number | null;
  osmElementUrl: string | null;
  sourceAttribution: string | null;
  sourceLabel: string;
  datasetVersion: string | null;
  snapshotDate: string | null;
  municipality: string | null;
  address: string | null;
  brand: string | null;
  operator: string | null;
  direction: string | null;
  openingHours: string | null;
  phone: string | null;
  website: string | null;
  accessType: string | null;
  accessRaw: string | null;
  feeStatus: string | null;
  feeRaw: string | null;
  seasonalStatus: string | null;
  seasonalRaw: string | null;
  evDetails: HighwayServiceLocation['evDetails'];
  highwayInfo: HighwayServiceLocation['highwayInfo'];
  confirmedAttributes: string[];
  inferredAttributes: string[];
  isGenericName: boolean;
  osmTags: Record<string, string>;
}

interface ExportedDuplicateGroup {
  groupId: string;
  regionCode: ProvinceTerritoryCode;
  detectionSource:
    | 'same_coord_5dp'
    | 'same_cat_name_proximity_60m'
    | 'name_variant_proximity_60m';
  primaryClassification: DuplicatePrimaryClassification;
  subClassification: string;
  reason: string;
  memberCount: number;
  minDistanceMeters: number;
  maxDistanceMeters: number;
  pairwiseDistancesMeters: Array<{ fromId: string; toId: string; distanceMeters: number }>;
  members: ExportedDuplicateMember[];
}

type MissingHighwayRefClassification =
  | 'explicit_noref_yes'
  | 'multiple_or_ambiguous_candidates'
  | 'recoverable_from_reliable_source'
  | 'insufficient_source_info'
  | 'other';

interface ExportedMissingHighwayRefExit {
  id: string;
  regionCode: ProvinceTerritoryCode;
  name: string | null;
  coordinates: { lat: number; lng: number };
  exitRef: string | null;
  highwayRef: string | null;
  exitHighwaySource: string;
  direction: string | null;
  highwayNameTag: string | null;
  destinationTag: string | null;
  norefTag: string | null;
  candidateHighwayRefsRaw: string | null;
  candidateHighwayRefs: string[];
  osmRefTag: string | null;
  junctionRefTag: string | null;
  highwayRefTag: string | null;
  highway_refTag: string | null;
  osmElementType: string;
  osmElementId: number | null;
  osmElementUrl: string | null;
  sourceAttribution: string | null;
  sourceLabel: string | null;
  datasetVersion: string | null;
  snapshotDate: string | null;
  classification: MissingHighwayRefClassification;
  subClassification: string;
  reason: string;
  osmTags: Record<string, string>;
}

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
      'Refusing to read public/datasets/ without explicit --allow-baseline-dry-run flag. This export must run only against the downloaded GitHub Actions artifact.'
    );
  }

  const rawOutDir = map.get('out-dir') || 'investigation-export';
  const outDir = path.resolve(process.cwd(), rawOutDir);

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
    outDir,
    sourceRunId,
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

function approxRectOffsetKm(lat: number, dLatDeg: number, dLngDeg: number): number {
  const latKm = dLatDeg * 111.32;
  const lngKm = dLngDeg * 111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  return Number(Math.hypot(latKm, lngKm).toFixed(3));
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

function inc(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function splitCandidateRefs(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function exportBoundaryRecord(params: {
  recordKind: 'location' | 'exit';
  id: string;
  regionCode: ProvinceTerritoryCode;
  name: string | null;
  category: string;
  subcategory: string | null;
  lat: number;
  lng: number;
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
  osmTags: Record<string, string>;
}): ExportedBoundaryRecord | null {
  const bounds = REGIONAL_DATASET_BOUNDS[params.regionCode];
  const check = checkCoordinateWithinRegionBounds(
    params.lat,
    params.lng,
    bounds,
    REGION_BOUNDS_TOLERANCE_DEG
  );
  if (check.valid && check.insideStrictBounds) {
    return null;
  }

  const pt = [{ lat: params.lat, lng: params.lng }];
  const polyExact = findRegionsAlongPoints(pt, 0);
  const poly0002 = findRegionsAlongPoints(pt, 0.002);
  const poly005 = findRegionsAlongPoints(pt, 0.05);
  const poly025 = findRegionsAlongPoints(pt, 0.25);
  const inAssigned = polyExact.includes(params.regionCode);

  let classification: BoundaryClassification;
  let note: string;
  if (!check.valid) {
    classification = 'outside_025_tolerance';
    note = check.reason ?? `Outside ${REGION_BOUNDS_TOLERANCE_DEG}° tolerance for ${params.regionCode}.`;
  } else if (inAssigned) {
    classification = 'inside_assigned_polygon_bbox_artifact';
    note = `Inside ${params.regionCode} boundary polygon; flagged only by simplified rectangular box.`;
  } else if (polyExact.length > 0) {
    classification = 'neighbouring_region_border_buffer';
    note = `Within ${REGION_BOUNDS_TOLERANCE_DEG}° of ${params.regionCode} box; exact polygon resolves to ${polyExact.join(', ')}.`;
  } else {
    classification = 'coastal_or_border_outside_simplified_polygon';
    note = `Within ${REGION_BOUNDS_TOLERANCE_DEG}° of ${params.regionCode} box (${check.maxOffsetDeg.toFixed(4)}°); outside simplified polygon lookup (check coastal/island/international border position).`;
  }

  return {
    recordKind: params.recordKind,
    id: params.id,
    regionCode: params.regionCode,
    name: params.name,
    category: params.category,
    subcategory: params.subcategory,
    coordinates: { lat: params.lat, lng: params.lng },
    osmElementType: params.osmElementType,
    osmElementId: params.osmElementId,
    osmElementUrl: params.osmElementUrl,
    sourceAttribution: params.sourceAttribution,
    datasetVersion: params.datasetVersion,
    snapshotDate: params.snapshotDate,
    strictBoxBounds: { ...bounds },
    dLatDeg: Number(check.dLatDeg.toFixed(6)),
    dLngDeg: Number(check.dLngDeg.toFixed(6)),
    maxOffsetDeg: Number(check.maxOffsetDeg.toFixed(6)),
    approxRectOffsetKm: approxRectOffsetKm(params.lat, check.dLatDeg, check.dLngDeg),
    passes025Tolerance: check.valid,
    strictBoxPass: check.insideStrictBounds,
    polygonRegionsAtPoint: polyExact,
    polygonRegionsAt0002Pad: poly0002,
    polygonRegionsAt005Pad: poly005,
    polygonRegionsAt025Pad: poly025,
    assignedRegionInExactPolygon: inAssigned,
    classification,
    note,
    municipality: params.municipality,
    address: params.address,
    operator: params.operator,
    brand: params.brand,
    osmTags: params.osmTags,
  };
}

function exportDuplicateMember(loc: HighwayServiceLocation): ExportedDuplicateMember {
  return {
    id: loc.id,
    name: loc.name,
    category: loc.category,
    subcategory: loc.subcategory ?? null,
    provinceCode: loc.provinceCode,
    coordinates: { lat: loc.coordinates.lat, lng: loc.coordinates.lng },
    osmElementType: loc.osmElementType ?? 'node',
    osmElementId: loc.osmElementId ?? null,
    osmElementUrl: loc.osmElementUrl ?? null,
    sourceAttribution: loc.sourceAttribution ?? null,
    sourceLabel: loc.sourceLabel,
    datasetVersion: loc.datasetVersion ?? null,
    snapshotDate: loc.snapshotDate ?? null,
    municipality: loc.municipality ?? null,
    address: loc.address ?? null,
    brand: loc.brand ?? null,
    operator: loc.operator ?? null,
    direction: loc.direction || loc.osmTags?.direction || loc.osmTags?.bound || null,
    openingHours: loc.openingHours ?? null,
    phone: loc.phone ?? null,
    website: loc.website ?? null,
    accessType: loc.accessType ?? null,
    accessRaw: loc.accessRaw ?? null,
    feeStatus: loc.feeStatus ?? null,
    feeRaw: loc.feeRaw ?? null,
    seasonalStatus: loc.seasonalStatus ?? null,
    seasonalRaw: loc.seasonalRaw ?? null,
    evDetails: loc.evDetails ?? null,
    highwayInfo: loc.highwayInfo,
    confirmedAttributes: loc.confirmedAttributes ?? [],
    inferredAttributes: loc.inferredAttributes ?? [],
    isGenericName: isGenericServiceName(loc),
    osmTags: loc.osmTags ?? {},
  };
}

function classifyDuplicateGroup(
  members: HighwayServiceLocation[],
  detectionSource: ExportedDuplicateGroup['detectionSource'],
  maxDistMeters: number
): {
  primaryClassification: DuplicatePrimaryClassification;
  subClassification: string;
  reason: string;
} {
  const categories = new Set(members.map((m) => m.category));
  if (categories.size > 1) {
    return {
      primaryClassification: 'legitimate_separate_facilities',
      subClassification: 'different_categories_same_coord',
      reason: `Co-located distinct categories: ${Array.from(categories).sort().join(', ')}.`,
    };
  }

  const uniqueOsmKeys = new Set(
    members.map((m) => `${m.osmElementType ?? 'node'}/${m.osmElementId ?? m.id}`)
  );
  if (uniqueOsmKeys.size < members.length) {
    return {
      primaryClassification: 'confirmed_duplicate',
      subClassification: 'repeated_osm_element_id',
      reason: 'Contains repeated OSM element type/id inside the same region.',
    };
  }

  const distinctLevels = new Set(
    members.map((m) => getLevelKey(m)).filter((v): v is string => Boolean(v))
  );
  if (distinctLevels.size > 1) {
    return {
      primaryClassification: 'legitimate_separate_facilities',
      subClassification: 'multi_level_indoor_distinct',
      reason: `Distinct indoor levels/layers: ${Array.from(distinctLevels).sort().join(', ')}.`,
    };
  }

  const distinctDirections = new Set(
    members
      .map((m) => (m.direction || m.osmTags?.direction || m.osmTags?.bound || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (distinctDirections.size > 1) {
    return {
      primaryClassification: 'legitimate_separate_facilities',
      subClassification: 'distinct_travel_directions',
      reason: `Distinct directions: ${Array.from(distinctDirections).sort().join(', ')}.`,
    };
  }

  const distinctHouseNumbers = new Set(
    members.map((m) => normalizeName(m.osmTags?.['addr:housenumber'])).filter(Boolean)
  );
  if (distinctHouseNumbers.size > 1) {
    return {
      primaryClassification: 'legitimate_separate_facilities',
      subClassification: 'distinct_street_addresses',
      reason: `Distinct house numbers: ${Array.from(distinctHouseNumbers).sort().join(', ')}.`,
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

  const singleCategory = members[0].category;
  const types = new Set(members.map((m) => m.osmElementType ?? 'node'));
  const hasNodeAndArea = types.size > 1;

  if (singleCategory === 'ev_charging' && !hasNodeAndArea) {
    return {
      primaryClassification: 'legitimate_separate_facilities',
      subClassification: 'separate_ev_charger_nodes',
      reason: 'Separate EV charging station/pedestal nodes at close proximity.',
    };
  }

  if (genericCount > 0 && nonGenericNorms.size >= 1) {
    return {
      primaryClassification: 'uncertain',
      subClassification: 'generic_plus_named_pair',
      reason: 'Named facility paired with a generic fallback record of the same category.',
    };
  }

  if (allNorms.size === 1 && genericCount === 0) {
    if (
      (singleCategory === 'drinking_water' ||
        singleCategory === 'shower' ||
        singleCategory === 'playground' ||
        singleCategory === 'picnic_site' ||
        singleCategory === 'viewpoint') &&
      !hasNodeAndArea
    ) {
      return {
        primaryClassification: 'legitimate_separate_facilities',
        subClassification: 'separate_same_type_outdoor_points',
        reason: `Distinct same-type ${singleCategory} elements mapped inside the same area.`,
      };
    }

    if (hasNodeAndArea) {
      return {
        primaryClassification: 'confirmed_duplicate',
        subClassification: 'node_and_area_same_name',
        reason: `Same category and exact normalized name represented by both point node and polygon/way (${maxDistMeters.toFixed(1)} m apart).`,
      };
    }

    if (maxDistMeters <= 15) {
      return {
        primaryClassification: 'confirmed_duplicate',
        subClassification: 'same_name_within_15m',
        reason: `Same category, exact normalized name, no conflicting tags, and ${maxDistMeters.toFixed(1)} m apart.`,
      };
    }

    return {
      primaryClassification: 'uncertain',
      subClassification: 'same_name_15m_to_60m_same_type',
      reason: `Same category, name, and OSM element type separated by ${maxDistMeters.toFixed(1)} m (needs tag/imagery check to separate duplicate from twin entrances/buildings).`,
    };
  }

  if (strippedNorms.size === 1 && genericCount === 0) {
    return {
      primaryClassification: 'uncertain',
      subClassification: 'name_suffix_variant',
      reason: 'Same base name with trailing category suffix variation (needs review).',
    };
  }

  if (detectionSource === 'name_variant_proximity_60m') {
    return {
      primaryClassification: 'uncertain',
      subClassification: 'name_suffix_variant',
      reason: 'Same category within 60 m with normalized name suffix overlap.',
    };
  }

  if (allNorms.size > 1 && nonGenericNorms.size > 1) {
    return {
      primaryClassification: 'legitimate_separate_facilities',
      subClassification: 'distinct_named_facilities',
      reason: 'Same category with distinct proper names at the same coordinate.',
    };
  }

  return {
    primaryClassification: 'uncertain',
    subClassification: 'unnamed_generic_same_category',
    reason: 'Unnamed/generic same-category facilities at close proximity; check tags to distinguish duplicates from separate units.',
  };
}

function classifyMissingHighwayRefExit(ex: HighwayExitNode): {
  classification: MissingHighwayRefClassification;
  subClassification: string;
  reason: string;
} {
  const tags = ex.osmTags ?? {};
  const norefRaw = tags.noref?.trim() || null;
  const norefLower = norefRaw?.toLowerCase() ?? '';
  const candRaw = tags['roadahead:candidate_highway_refs']?.trim() || null;
  const cands = splitCandidateRefs(candRaw);
  const explicitHighwayRef = tags['highway:ref']?.trim() || tags.highway_ref?.trim() || null;
  const hasHighwayName = Boolean(tags['highway:name']?.trim());
  const hasExitRef = Boolean((ex.exitRef && ex.exitRef.trim()) || tags.ref?.trim() || tags['junction:ref']?.trim());
  const hasDestination = Boolean(tags.destination?.trim());

  if (explicitHighwayRef) {
    return {
      classification: 'recoverable_from_reliable_source',
      subClassification: 'explicit_highway_ref_tag_present',
      reason: `Explicit OSM tag highway:ref/highway_ref present (${explicitHighwayRef}) while highwayRef field is null.`,
    };
  }

  if (cands.length === 1 && norefLower !== 'yes') {
    return {
      classification: 'recoverable_from_reliable_source',
      subClassification: 'single_candidate_ref',
      reason: `Single unambiguous roadahead:candidate_highway_refs value (${cands[0]}).`,
    };
  }

  if (norefLower === 'yes' && cands.length > 0) {
    return {
      classification: 'explicit_noref_yes',
      subClassification: 'noref_yes_and_candidate_refs',
      reason: `Explicitly tagged noref=yes while also carrying candidate refs (${cands.join('; ')}).`,
    };
  }

  if (norefLower === 'yes') {
    return {
      classification: 'explicit_noref_yes',
      subClassification: 'noref_yes_only',
      reason: 'Explicitly tagged noref=yes in OpenStreetMap.',
    };
  }

  if (cands.length > 1) {
    return {
      classification: 'multiple_or_ambiguous_candidates',
      subClassification: 'multiple_candidate_highway_refs',
      reason: `Multiple candidate highway refs attached (${cands.join('; ')}); cannot assign one unambiguously without guessing.`,
    };
  }

  if (norefRaw && norefLower !== 'yes') {
    return {
      classification: 'other',
      subClassification: `noref_${norefLower}`,
      reason: `Non-standard noref tag value: "${norefRaw}".`,
    };
  }

  let sub = 'bare_junction';
  if (hasHighwayName && hasExitRef) sub = 'highway_name_and_exit_ref';
  else if (hasHighwayName) sub = 'highway_name_only';
  else if (hasExitRef) sub = 'exit_ref_only';
  else if (hasDestination) sub = 'destination_only';

  return {
    classification: 'insufficient_source_info',
    subClassification: sub,
    reason: 'No unambiguous highway reference, noref=yes, or candidate refs present in OSM tags.',
  };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(args.dir) || !fs.statSync(args.dir).isDirectory()) {
    fail(`Dataset directory does not exist: ${args.dir}`);
  }

  const manifestPath = path.join(args.dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail(`Missing manifest.json in ${args.dir}.`);
  }

  const licensePath = path.join(args.dir, 'ODbL-LICENSE.txt');
  if (!fs.existsSync(licensePath) || fs.readFileSync(licensePath, 'utf8').trim().length === 0) {
    fail(`Missing or empty ODbL-LICENSE.txt in ${args.dir}.`);
  }

  const manifestSha256 = sha256File(manifestPath);
  const licenseSha256 = sha256File(licensePath);
  const manifest = JSON.parse(
    fs.readFileSync(manifestPath, 'utf8')
  ) as PipelineManifestDocument;

  if (!Array.isArray(manifest.regions)) {
    fail('manifest.json is missing regions array.');
  }
  if (manifest.license?.id !== OSM_ODBL_LICENSE) {
    fail(`Invalid manifest license.id: expected "${OSM_ODBL_LICENSE}", got "${String(manifest.license?.id)}"`);
  }
  if ((manifest.unavailableCount ?? 0) !== 0 || (manifest.unavailableRegions ?? []).length !== 0) {
    fail('Manifest reports unavailable regions — refusing partial export.');
  }
  if (manifest.availableCount !== ALL_REGION_CODES.length) {
    fail(`Manifest availableCount (${manifest.availableCount}) != ${ALL_REGION_CODES.length}`);
  }

  const entryByCode = new Map<string, (typeof manifest.regions)[number]>();
  for (const entry of manifest.regions) {
    entryByCode.set(entry.regionCode, entry);
  }

  const fileHashLines: string[] = [];
  const regionSummaries: Array<{
    regionCode: ProvinceTerritoryCode;
    regionName: string;
    fileName: string;
    snapshotDate: string;
    osmSnapshotTimestamp: string | null;
    datasetVersion: string;
    locations: number;
    exits: number;
    gzBytes: number;
    uncompressedBytes: number;
    sha256: string;
    archiveValid: boolean;
    frontendValid: boolean;
    boundaryWarningCount: number;
    boundaryErrorCount: number;
    duplicateGroupCount: number;
    missingHighwayRefExitCount: number;
    recordsByCategory: Record<string, number>;
  }> = [];

  const boundaryWarnings: ExportedBoundaryRecord[] = [];
  const duplicateGroups: ExportedDuplicateGroup[] = [];
  const missingHighwayRefExits: ExportedMissingHighwayRefExit[] = [];

  const categoryTotals: Record<string, number> = {};
  for (const cat of ALL_CATEGORIES) categoryTotals[cat] = 0;

  let totalLocations = 0;
  let totalExits = 0;
  let exitsWithHighwayRef = 0;
  let totalConservativeMergeCandidates = 0;
  let duplicateIdsWithinRegion = 0;
  let crossRegionOverlapIds = 0;
  const crossRegionOverlapPairs: Record<string, number> = {};
  const globalIdToRegion = new Map<string, ProvinceTerritoryCode>();

  for (const regionCode of ALL_REGION_CODES) {
    const entry = entryByCode.get(regionCode);
    const fileName = `${regionCode.toLowerCase()}.json.gz`;
    const archivePath = path.join(args.dir, fileName);

    if (!entry) fail(`Missing manifest entry for ${regionCode}`);
    if (!fs.existsSync(archivePath)) fail(`Missing archive file: ${archivePath}`);

    // Reuse authoritative archive validator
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

    // Reuse authoritative frontend decompressed pack validator
    validateDecompressedPack({
      pack,
      expectedRegionCode: regionCode,
      manifestEntry: entry,
    });

    if (pack.license !== OSM_ODBL_LICENSE || pack.attribution !== OSM_ATTRIBUTION) {
      fail(`${regionCode} failed license/attribution check.`);
    }

    fileHashLines.push(`${fileName}:${archiveReport.sha256}:${archiveReport.compressedBytes}`);
    totalLocations += pack.locations.length;
    totalExits += pack.exits.length;

    const dedupDryRun = deduplicateConservativeLocations(pack.locations);
    totalConservativeMergeCandidates += dedupDryRun.mergedCount;

    let regBoundaryWarn = 0;
    let regBoundaryErr = 0;
    let regDupGroups = 0;
    let regMissingRefExits = 0;
    const regCatCounts: Record<string, number> = {};

    const regionIds = new Set<string>();
    const coord5dpMap = new Map<string, HighwayServiceLocation[]>();
    const catNameMap = new Map<string, HighwayServiceLocation[]>();
    const catStrippedMap = new Map<string, HighwayServiceLocation[]>();

    for (const loc of pack.locations) {
      if (regionIds.has(loc.id)) {
        duplicateIdsWithinRegion++;
      } else {
        regionIds.add(loc.id);
        const prev = globalIdToRegion.get(loc.id);
        if (prev && prev !== regionCode) {
          crossRegionOverlapIds++;
          inc(crossRegionOverlapPairs, [prev, regionCode].sort().join('-'));
        } else {
          globalIdToRegion.set(loc.id, regionCode);
        }
      }

      regCatCounts[loc.category] = (regCatCounts[loc.category] ?? 0) + 1;
      categoryTotals[loc.category] = (categoryTotals[loc.category] ?? 0) + 1;

      const bRec = exportBoundaryRecord({
        recordKind: 'location',
        id: loc.id,
        regionCode,
        name: loc.name ?? null,
        category: loc.category,
        subcategory: loc.subcategory ?? null,
        lat: loc.coordinates.lat,
        lng: loc.coordinates.lng,
        osmElementType: loc.osmElementType ?? 'node',
        osmElementId: loc.osmElementId ?? null,
        osmElementUrl: loc.osmElementUrl ?? null,
        sourceAttribution: loc.sourceAttribution ?? null,
        datasetVersion: loc.datasetVersion ?? null,
        snapshotDate: loc.snapshotDate ?? null,
        municipality: loc.municipality ?? null,
        address: loc.address ?? null,
        operator: loc.operator ?? null,
        brand: loc.brand ?? null,
        osmTags: loc.osmTags ?? {},
      });
      if (bRec) {
        boundaryWarnings.push(bRec);
        if (bRec.passes025Tolerance) regBoundaryWarn++;
        else regBoundaryErr++;
      }

      const cKey = `${loc.coordinates.lat.toFixed(5)},${loc.coordinates.lng.toFixed(5)}`;
      const cArr = coord5dpMap.get(cKey);
      if (cArr) cArr.push(loc);
      else coord5dpMap.set(cKey, [loc]);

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
    }

    const seenGroupKeys = new Set<string>();
    const pushGroup = (
      members: HighwayServiceLocation[],
      source: ExportedDuplicateGroup['detectionSource']
    ) => {
      if (members.length < 2) return;
      const sorted = members.slice().sort((a, b) => a.id.localeCompare(b.id));
      const key = sorted.map((m) => m.id).join('|');
      if (seenGroupKeys.has(key)) return;
      seenGroupKeys.add(key);

      const pairwise: Array<{ fromId: string; toId: string; distanceMeters: number }> = [];
      let minDist = Number.POSITIVE_INFINITY;
      let maxDist = 0;
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const d = Number(
            haversineMeters(sorted[i].coordinates, sorted[j].coordinates).toFixed(2)
          );
          pairwise.push({ fromId: sorted[i].id, toId: sorted[j].id, distanceMeters: d });
          if (d < minDist) minDist = d;
          if (d > maxDist) maxDist = d;
        }
      }
      if (!Number.isFinite(minDist)) minDist = 0;

      const cls = classifyDuplicateGroup(sorted, source, maxDist);
      regDupGroups++;
      duplicateGroups.push({
        groupId: `${regionCode}-DUP-${String(regDupGroups).padStart(4, '0')}`,
        regionCode,
        detectionSource: source,
        primaryClassification: cls.primaryClassification,
        subClassification: cls.subClassification,
        reason: cls.reason,
        memberCount: sorted.length,
        minDistanceMeters: minDist,
        maxDistanceMeters: maxDist,
        pairwiseDistancesMeters: pairwise,
        members: sorted.map(exportDuplicateMember),
      });
    };

    for (const members of coord5dpMap.values()) {
      if (members.length >= 2) pushGroup(members, 'same_coord_5dp');
    }

    for (const members of catNameMap.values()) {
      if (members.length < 2) continue;
      const visited = new Set<string>();
      for (let i = 0; i < members.length; i++) {
        if (visited.has(members[i].id)) continue;
        const cluster: HighwayServiceLocation[] = [members[i]];
        visited.add(members[i].id);
        for (let j = i + 1; j < members.length; j++) {
          if (visited.has(members[j].id)) continue;
          if (haversineMeters(members[i].coordinates, members[j].coordinates) <= 60) {
            cluster.push(members[j]);
            visited.add(members[j].id);
          }
        }
        if (cluster.length >= 2) pushGroup(cluster, 'same_cat_name_proximity_60m');
      }
    }

    for (const members of catStrippedMap.values()) {
      if (members.length < 2) continue;
      const distinctRaw = new Set(members.map((m) => normalizeName(m.name)));
      if (distinctRaw.size < 2) continue;
      const visited = new Set<string>();
      for (let i = 0; i < members.length; i++) {
        if (visited.has(members[i].id)) continue;
        const cluster: HighwayServiceLocation[] = [members[i]];
        visited.add(members[i].id);
        for (let j = i + 1; j < members.length; j++) {
          if (visited.has(members[j].id)) continue;
          if (haversineMeters(members[i].coordinates, members[j].coordinates) <= 60) {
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

    for (const ex of pack.exits) {
      if (regionIds.has(ex.id)) {
        duplicateIdsWithinRegion++;
      } else {
        regionIds.add(ex.id);
        const prev = globalIdToRegion.get(ex.id);
        if (prev && prev !== regionCode) {
          crossRegionOverlapIds++;
          inc(crossRegionOverlapPairs, [prev, regionCode].sort().join('-'));
        } else {
          globalIdToRegion.set(ex.id, regionCode);
        }
      }

      const bRec = exportBoundaryRecord({
        recordKind: 'exit',
        id: ex.id,
        regionCode,
        name: ex.name ?? null,
        category: 'motorway_junction',
        subcategory: null,
        lat: ex.coordinates.lat,
        lng: ex.coordinates.lng,
        osmElementType: ex.osmElementType ?? 'node',
        osmElementId: ex.osmElementId ?? null,
        osmElementUrl: ex.osmElementUrl ?? null,
        sourceAttribution: ex.sourceAttribution ?? null,
        datasetVersion: ex.datasetVersion ?? null,
        snapshotDate: ex.snapshotDate ?? null,
        municipality: null,
        address: null,
        operator: null,
        brand: null,
        osmTags: ex.osmTags ?? {},
      });
      if (bRec) {
        boundaryWarnings.push(bRec);
        if (bRec.passes025Tolerance) regBoundaryWarn++;
        else regBoundaryErr++;
      }

      if (ex.highwayRef && ex.highwayRef.trim()) {
        exitsWithHighwayRef++;
        continue;
      }

      regMissingRefExits++;
      const tags = ex.osmTags ?? {};
      const candRaw = tags['roadahead:candidate_highway_refs']?.trim() || null;
      const cls = classifyMissingHighwayRefExit(ex);

      missingHighwayRefExits.push({
        id: ex.id,
        regionCode,
        name: ex.name ?? null,
        coordinates: { lat: ex.coordinates.lat, lng: ex.coordinates.lng },
        exitRef: ex.exitRef ?? null,
        highwayRef: ex.highwayRef ?? null,
        exitHighwaySource: ex.exitHighwaySource ?? 'none',
        direction: ex.direction ?? null,
        highwayNameTag: tags['highway:name']?.trim() || null,
        destinationTag: tags.destination?.trim() || null,
        norefTag: tags.noref?.trim() || null,
        candidateHighwayRefsRaw: candRaw,
        candidateHighwayRefs: splitCandidateRefs(candRaw),
        osmRefTag: tags.ref?.trim() || null,
        junctionRefTag: tags['junction:ref']?.trim() || null,
        highwayRefTag: tags['highway:ref']?.trim() || null,
        highway_refTag: tags.highway_ref?.trim() || null,
        osmElementType: ex.osmElementType ?? 'node',
        osmElementId: ex.osmElementId ?? null,
        osmElementUrl: ex.osmElementUrl ?? null,
        sourceAttribution: ex.sourceAttribution ?? null,
        sourceLabel: ex.sourceLabel ?? null,
        datasetVersion: ex.datasetVersion ?? null,
        snapshotDate: ex.snapshotDate ?? null,
        classification: cls.classification,
        subClassification: cls.subClassification,
        reason: cls.reason,
        osmTags: tags,
      });
    }

    regionSummaries.push({
      regionCode,
      regionName: entry.regionName ?? regionCode,
      fileName,
      snapshotDate: pack.snapshotDate,
      osmSnapshotTimestamp: pack.osmSnapshotTimestamp ?? entry.osmSnapshotTimestamp ?? null,
      datasetVersion: pack.datasetVersion,
      locations: pack.locations.length,
      exits: pack.exits.length,
      gzBytes: archiveReport.compressedBytes,
      uncompressedBytes: archiveReport.uncompressedBytes,
      sha256: archiveReport.sha256,
      archiveValid: archiveReport.valid,
      frontendValid: true,
      boundaryWarningCount: regBoundaryWarn,
      boundaryErrorCount: regBoundaryErr,
      duplicateGroupCount: regDupGroups,
      missingHighwayRefExitCount: regMissingRefExits,
      recordsByCategory: regCatCounts,
    });
  }

  fileHashLines.sort();
  const combinedArchivesSha256 = crypto
    .createHash('sha256')
    .update(`${fileHashLines.join('\n')}\n`)
    .digest('hex');

  const boundaryByRegion: Record<string, number> = {};
  const boundaryByClass: Record<string, number> = {};
  for (const b of boundaryWarnings) {
    inc(boundaryByRegion, b.regionCode);
    inc(boundaryByClass, b.classification);
  }

  const dupByPrimary: Record<string, number> = {};
  const dupBySub: Record<string, number> = {};
  const dupBySource: Record<string, number> = {};
  const dupByRegion: Record<string, number> = {};
  for (const g of duplicateGroups) {
    inc(dupByPrimary, g.primaryClassification);
    inc(dupBySub, g.subClassification);
    inc(dupBySource, g.detectionSource);
    inc(dupByRegion, g.regionCode);
  }

  const exitByClass: Record<string, number> = {};
  const exitBySub: Record<string, number> = {};
  const exitByRegion: Record<string, number> = {};
  for (const e of missingHighwayRefExits) {
    inc(exitByClass, e.classification);
    inc(exitBySub, e.subClassification);
    inc(exitByRegion, e.regionCode);
  }

  const outputPayload = {
    schemaVersion: 1,
    exportMode: 'read_only_record_level_investigation',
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
      regionsVerified: regionSummaries.length,
      locations: totalLocations,
      exits: totalExits,
      totalRecords: totalLocations + totalExits,
      exitsWithHighwayRef,
      exitsMissingHighwayRef: missingHighwayRefExits.length,
      duplicateIdsWithinRegion,
      crossRegionOverlapIds,
      crossRegionOverlapPairs,
      conservativeDeduplicatorMergeCount: totalConservativeMergeCandidates,
      boundaryWarningAndErrorCount: boundaryWarnings.length,
      boundaryWarningsWithin025: boundaryWarnings.filter((b) => b.passes025Tolerance).length,
      boundaryFailuresOutside025: boundaryWarnings.filter((b) => !b.passes025Tolerance).length,
      duplicateGroupCount: duplicateGroups.length,
      duplicateMemberRecordsTotal: duplicateGroups.reduce((sum, g) => sum + g.memberCount, 0),
    },
    categoryTotals,
    categoryOsmSourceMap: CATEGORY_OSM_SOURCE_MAP,
    regions: regionSummaries,
    summaryCounts: {
      boundaryWarnings: {
        byRegion: boundaryByRegion,
        byClassification: boundaryByClass,
      },
      duplicateGroups: {
        byPrimaryClassification: dupByPrimary,
        bySubClassification: dupBySub,
        byDetectionSource: dupBySource,
        byRegion: dupByRegion,
      },
      missingHighwayRefExits: {
        byClassification: exitByClass,
        bySubClassification: exitBySub,
        byRegion: exitByRegion,
      },
    },
    boundaryWarnings,
    duplicateGroups,
    missingHighwayRefExits,
  };

  // Write summary Markdown
  const md: string[] = [];
  md.push('# RoadAhead — Record-Level Investigation Export Summary');
  md.push('');
  md.push(`- **Generated:** ${outputPayload.generatedAt}`);
  md.push(`- **Source GitHub Actions Run ID:** \`${args.sourceRunId}\``);
  md.push(`- **Artifact Name:** \`${args.artifactName}\``);
  if (args.artifactId) md.push(`- **Artifact ID:** \`${args.artifactId}\``);
  md.push(
    `- **GitHub Artifact Digest:** ${args.artifactDigest ? `\`${args.artifactDigest}\`` : '_not provided_'}`
  );
  if (args.artifactSizeBytes !== null) {
    md.push(
      `- **Artifact Size:** ${args.artifactSizeBytes.toLocaleString()} B (${(args.artifactSizeBytes / (1024 * 1024)).toFixed(2)} MiB)`
    );
  }
  if (args.artifactCreatedAt) md.push(`- **Artifact Created At:** \`${args.artifactCreatedAt}\``);
  if (args.sourceHeadSha) md.push(`- **Source Commit SHA:** \`${args.sourceHeadSha}\``);
  if (args.sourceWorkflowUrl) md.push(`- **Source Workflow URL:** ${args.sourceWorkflowUrl}`);
  md.push(`- **Manifest SHA-256:** \`${manifestSha256}\``);
  md.push(`- **ODbL-LICENSE.txt SHA-256:** \`${licenseSha256}\``);
  md.push(`- **Combined Archives SHA-256:** \`${combinedArchivesSha256}\``);
  if (args.allowBaselineDryRun) {
    md.push('');
    md.push('> **WARNING:** Local `--allow-baseline-dry-run` run — NOT a GitHub Actions artifact.');
  }
  md.push('');
  md.push('## Totals & Verification');
  md.push('');
  md.push('| Metric | Count |');
  md.push('|---|---:|');
  md.push(`| Regions verified (archive + frontend) | ${regionSummaries.length} / ${ALL_REGION_CODES.length} |`);
  md.push(`| Total locations | ${totalLocations.toLocaleString()} |`);
  md.push(`| Total exits | ${totalExits.toLocaleString()} |`);
  md.push(`| Boundary warnings (within ${REGION_BOUNDS_TOLERANCE_DEG}°) | ${outputPayload.totals.boundaryWarningsWithin025} |`);
  md.push(`| Boundary failures (outside ${REGION_BOUNDS_TOLERANCE_DEG}°) | ${outputPayload.totals.boundaryFailuresOutside025} |`);
  md.push(`| Possible duplicate groups exported | ${duplicateGroups.length} (${outputPayload.totals.duplicateMemberRecordsTotal} member records) |`);
  md.push(`| Conservative deduplicator merge candidates | ${totalConservativeMergeCandidates} |`);
  md.push(`| Exits with \`highwayRef\` | ${exitsWithHighwayRef.toLocaleString()} |`);
  md.push(`| Exits missing \`highwayRef\` exported | ${missingHighwayRefExits.length.toLocaleString()} |`);
  md.push(`| Within-region duplicate IDs | ${duplicateIdsWithinRegion} |`);
  md.push(`| Cross-region border-overlap IDs | ${crossRegionOverlapIds} |`);
  md.push('');

  md.push('## 1. Boundary Warnings Exported');
  md.push('');
  md.push('| Classification | Count |');
  md.push('|---|---:|');
  for (const [k, v] of Object.entries(boundaryByClass).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${k}\` | ${v} |`);
  }
  md.push('');
  if (boundaryWarnings.length > 0) {
    md.push('| Region | Kind | ID | Name | Category | Lat | Lng | Offset (° / km) | Exact Polygon | Classification |');
    md.push('|---|---|---|---|---|---:|---:|---:|---|---|');
    for (const b of boundaryWarnings) {
      md.push(
        `| ${b.regionCode} | ${b.recordKind} | \`${b.id}\` | ${mdCell(b.name)} | \`${b.category}\` | ${b.coordinates.lat.toFixed(6)} | ${b.coordinates.lng.toFixed(6)} | ${b.maxOffsetDeg.toFixed(4)}° (~${b.approxRectOffsetKm} km) | ${b.polygonRegionsAtPoint.join(', ') || 'none'} | \`${b.classification}\` |`
      );
    }
    md.push('');
  }

  md.push('## 2. Possible Duplicate Groups Exported');
  md.push('');
  md.push('| Primary Classification | Groups |');
  md.push('|---|---:|');
  for (const [k, v] of Object.entries(dupByPrimary).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${k}\` | ${v} |`);
  }
  md.push('');
  md.push('| Sub-Classification | Groups |');
  md.push('|---|---:|');
  for (const [k, v] of Object.entries(dupBySub).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${k}\` | ${v} |`);
  }
  md.push('');
  md.push('Complete group records with full original `osmTags` and pairwise distances are in `investigation-records.json` (`duplicateGroups`).');
  md.push('');

  md.push('## 3. Missing `highwayRef` Exits Exported');
  md.push('');
  md.push('| Classification | Exits |');
  md.push('|---|---:|');
  for (const [k, v] of Object.entries(exitByClass).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${k}\` | ${v.toLocaleString()} |`);
  }
  md.push('');
  md.push('| Sub-Classification | Exits |');
  md.push('|---|---:|');
  for (const [k, v] of Object.entries(exitBySub).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${k}\` | ${v.toLocaleString()} |`);
  }
  md.push('');
  md.push('| Region | Missing `highwayRef` Exits |');
  md.push('|---|---:|');
  for (const code of ALL_REGION_CODES) {
    md.push(`| ${code} | ${exitByRegion[code] ?? 0} |`);
  }
  md.push('');
  md.push('All individual exits with full original `osmTags` are in `investigation-records.json` (`missingHighwayRefExits`).');
  md.push('');

  md.push('## 4. Canonical Category Counts');
  md.push('');
  md.push('| Canonical Category | OSM Source Tags | Count |');
  md.push('|---|---|---:|');
  for (const cat of ALL_CATEGORIES) {
    md.push(
      `| \`${cat}\` | ${CATEGORY_OSM_SOURCE_MAP[cat].map((t) => `\`${t}\``).join(', ')} | ${(categoryTotals[cat] ?? 0).toLocaleString()} |`
    );
  }
  md.push('');

  md.push('## 5. Per-Region SHA-256 Checksums');
  md.push('');
  md.push('| Region | Snapshot | Locations | Exits | Gzip (KB) | SHA-256 |');
  md.push('|---|---|---:|---:|---:|---|');
  for (const r of regionSummaries) {
    md.push(
      `| ${r.regionCode} | ${r.snapshotDate} | ${r.locations.toLocaleString()} | ${r.exits.toLocaleString()} | ${(r.gzBytes / 1024).toFixed(1)} | \`${r.sha256}\` |`
    );
  }
  md.push('');

  fs.mkdirSync(args.outDir, { recursive: true });
  const jsonPath = path.join(args.outDir, 'investigation-records.json');
  const mdPath = path.join(args.outDir, 'investigation-summary.md');
  fs.writeFileSync(jsonPath, JSON.stringify(outputPayload, null, 2), 'utf8');
  fs.writeFileSync(mdPath, `${md.join('\n')}\n`, 'utf8');

  const jsonBytes = fs.statSync(jsonPath).size;
  const mdBytes = fs.statSync(mdPath).size;

  console.log(`Investigation export complete for run ${args.sourceRunId} (${args.artifactName})`);
  console.log(`Artifact digest: ${args.artifactDigest ?? 'not provided'}`);
  console.log(`Manifest SHA-256: ${manifestSha256}`);
  console.log(`Combined archives SHA-256: ${combinedArchivesSha256}`);
  console.log(
    `Exported: boundaryWarnings=${boundaryWarnings.length} | duplicateGroups=${duplicateGroups.length} | missingHighwayRefExits=${missingHighwayRefExits.length}`
  );
  console.log(
    `Files: ${jsonPath} (${(jsonBytes / 1024).toFixed(1)} KB), ${mdPath} (${(mdBytes / 1024).toFixed(1)} KB)`
  );
}

main();
