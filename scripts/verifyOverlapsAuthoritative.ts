import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  CompactOverlapReviewRecord,
  OverlapRecordLevelReviewReport,
} from './exportOverlapRecordReview.ts';

export const DEFAULT_MAX_SUMMARY_BYTES = 850_000;
export const DEFAULT_NODE_BORDER_TOLERANCES_M = [5, 10, 25, 50, 100] as const;
export const DEFAULT_CROSS_BOUNDARY_SHARE_THRESHOLDS_PCT = [0.1, 0.5, 1.0, 2.0, 5.0] as const;
export const BASELINE_NODE_TOLERANCE_M = 10;
export const BASELINE_SHARE_THRESHOLD_PCT = 1.0;
export const EXPECTED_STATCAN_REGION_CODES = [
  'AB',
  'BC',
  'MB',
  'NB',
  'NL',
  'NS',
  'NT',
  'NU',
  'ON',
  'PE',
  'QC',
  'SK',
  'YT',
] as const;
export const EXPECTED_STATCAN_CRS = 'EPSG:3347';

export type AuthoritativeClassification =
  | 'single_province_with_buffer_duplication'
  | 'potential_exclusive_assignment_anomaly'
  | 'genuine_cross_boundary_geometry'
  | 'unresolved_on_boundary_line'
  | 'unresolved_missing_or_incomplete_geometry'
  | 'unresolved_boundary_lookup_failed'
  | 'unresolved_post_snapshot_change'
  | 'unresolved_ambiguous_evidence';

export type PackPresenceRole =
  | 'canonical_owner_pack'
  | 'cross_boundary_member_pack'
  | 'extraction_buffer_duplication'
  | 'potential_exclusive_assignment_anomaly'
  | 'unresolved_pack_presence';

export type TagConflictStatus =
  | 'no_address_tags'
  | 'matches_authoritative'
  | 'intra_record_conflict'
  | 'conflicts_with_authoritative'
  | 'supporting_only_unresolved_geography';

export interface SpatialDistributionEntry {
  regionCode: string;
  measure: number;
  sharePercent: number;
}

export interface SpatialGeometryEvidence {
  source: 'review_json_node_point' | 'pbf_exact_snapshot' | 'overpass_live_fallback' | 'none';
  sourceMeta?: Record<string, unknown>;
  retrievalStatus: 'ok' | 'incomplete' | 'missing' | 'invalid_geometry';
  geometryClass: 'point' | 'line' | 'polygon' | 'multipolygon' | 'collection' | 'invalid';
  isComplete: boolean;
  expectedMemberCount: number;
  resolvedMemberCount: number;
  missingMemberRefs: number;
  nestedRelationRefs: number;
  osmVersion: number | null;
  osmTimestamp: string | null;
  queryTimestamp: string | null;
  changedAfterSnapshot: boolean | null;
  metric: 'point' | 'length_m' | 'area_m2' | 'member_count' | 'none';
  totalMeasure: number;
  distributions: SpatialDistributionEntry[];
}

export interface RecordSpatialEvidence {
  osmKey: string;
  osmElementType: 'node' | 'way' | 'relation' | string;
  boundaryLayerUsed: 'cartographic_2021' | 'digital_2021' | 'none';
  boundaryLookupStatus:
    | 'matched'
    | 'no_feature_returned'
    | 'error'
    | 'skipped_missing_geometry'
    | 'skipped_invalid_geometry';
  boundaryLookupError: string | null;
  matchedProvinces: string[];
  distanceToNearestSharedBorderM: number | null;
  nearestSharedBorderPair: string | null;
  geometry: SpatialGeometryEvidence;
}

export interface SpatialEvidenceBundle {
  schemaVersion: 1;
  generatedAt: string;
  snapshotCutoffIso: string | null;
  boundaries: {
    cartographic_2021: Record<string, unknown>;
    digital_2021: Record<string, unknown>;
  };
  pbfProvenance: Array<Record<string, unknown>>;
  overpassFallbackLogs: Array<Record<string, unknown>>;
  totalRecords: number;
  evidenceByOsmKey: Record<string, RecordSpatialEvidence>;
}

export interface PackPresenceAssessment {
  regionCode: string;
  presentInPack: boolean;
  role: PackPresenceRole;
}

export interface AuthoritativeRecordResult {
  osmKey: string;
  osmElementType: string;
  osmElementId: number | null;
  osmElementUrl: string | null;
  recordKind: 'location' | 'exit';
  name: string | null;
  category: string;
  coordinates: { lat: number; lng: number };
  regionPairKey: string;
  regionalPacks: string[];
  oldPreliminaryClassification: string;
  simplifiedPolygonNote: string;
  proposedClassification: AuthoritativeClassification;
  confidence: 'high' | 'medium' | 'low';
  canonicalGeographicOwnership: {
    provinceCode: string | null;
    provinces: string[];
    status: 'single_province' | 'multi_province' | 'unresolved';
    basis: string;
  };
  packPresence: PackPresenceAssessment[];
  extractionBufferDuplication: boolean;
  potentialExclusiveAssignmentAnomaly: boolean;
  genuineCrossBoundaryGeometry: boolean;
  addressTagAssessment: {
    addrProvinceRaw: string | null;
    addrProvinceNormalized: string | null;
    addrStateRaw: string | null;
    addrStateNormalized: string | null;
    tagConflictStatus: TagConflictStatus;
    note: string;
  };
  geometryCompleteness: SpatialGeometryEvidence;
  boundarySource: {
    layerUsed: string;
    lookupStatus: string;
    lookupError: string | null;
    distanceToNearestSharedBorderM: number | null;
    nearestSharedBorderPair: string | null;
  };
  unresolvedEvidence: string[];
  requiresManualReview: boolean;
  sensitivity: {
    baselineNodeToleranceM: number;
    baselineShareThresholdPct: number;
    byThreshold: Record<string, AuthoritativeClassification>;
    changesAcrossSensitivity: boolean;
  };
}

export interface SensitivitySummaryRow {
  parameter: string;
  valueLabel: string;
  counts: Record<string, number>;
}

export interface AuthoritativeVerificationReport {
  schemaVersion: 1;
  reportMode: 'read_only_authoritative_overlap_verification';
  generatedAt: string;
  sourceProvenance: {
    reviewRunId: string;
    reviewArtifactName: string;
    reviewJsonSha256: string;
    evidenceJsonSha256: string;
    datasetSourceRunId: string | null;
    investigationRunId: string;
    snapshotCutoffIso: string | null;
    boundaries: SpatialEvidenceBundle['boundaries'];
    pbfProvenance: Array<Record<string, unknown>>;
    overpassFallbackLogs: Array<Record<string, unknown>>;
  };
  validation: {
    expectedCount: number;
    sourceUniqueCount: number;
    verifiedUniqueCount: number;
    duplicates: number;
    missingOsmKeys: string[];
    extraOsmKeys: string[];
    exactOnceVerified: boolean;
  };
  summary: {
    byElementType: Record<string, number>;
    byOldClassification: Record<string, number>;
    byProposedClassification: Record<string, number>;
    oldVsProposedMatrix: Record<string, Record<string, number>>;
    byGeometrySource: Record<string, number>;
    byGeometryStatus: Record<string, number>;
    byBoundaryLayer: Record<string, number>;
    byTagConflictStatus: Record<string, number>;
    extractionBufferDuplicationCount: number;
    potentialExclusiveAssignmentAnomalyCount: number;
    genuineCrossBoundaryGeometryCount: number;
    manualReviewCount: number;
    postSnapshotChangedCount: number;
    missingOrIncompleteGeometryCount: number;
    failedBoundaryLookupCount: number;
    sensitivityChangedRecordsCount: number;
    sensitivityChangedOsmKeys: string[];
    nodeSensitivityRows: SensitivitySummaryRow[];
    shareSensitivityRows: SensitivitySummaryRow[];
    pairCounts: Array<{
      regionPairKey: string;
      total: number;
      nodes: number;
      ways: number;
      relations: number;
      manualReview: number;
    }>;
  };
  recordsByRegionPair: Record<string, AuthoritativeRecordResult[]>;
}

export interface RenderedPart {
  partNumber: number;
  totalParts: number;
  jobName: string;
  recordCount: number;
  byteSize: number;
  pairsLabel: string;
  osmKeys: string[];
  markdown: string;
}

export interface AuthoritativeSummaryPlan {
  overviewMarkdown: string;
  overviewByteSize: number;
  parts: RenderedPart[];
  totalParts: number;
  maxSummaryBytes: number;
  exactOnceRenderedVerified: boolean;
  matrix: {
    include: Array<{
      part: number;
      total_parts: number;
      job_name: string;
      record_count: number;
      byte_size: number;
    }>;
  };
}

function inc(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

function flatten(value: unknown): string {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim();
}

function mdCell(value: unknown): string {
  return flatten(value).replace(/\|/g, '\\|') || '—';
}

function codeSpan(value: unknown): string {
  const cleaned = flatten(value);
  if (!cleaned) return '`—`';
  const runs = cleaned.match(/`+/g);
  const maxRun = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const fence = '`'.repeat(maxRun + 1);
  const pad = cleaned.startsWith('`') || cleaned.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${cleaned}${pad}${fence}`;
}

function evaluateAddressTags(
  rec: CompactOverlapReviewRecord,
  canonicalStatus: 'single_province' | 'multi_province' | 'unresolved',
  canonicalProvinces: string[]
): AuthoritativeRecordResult['addressTagAssessment'] {
  const tags = rec.addressAndProvinceTags;
  const pNorm = tags.addrProvinceNormalized;
  const sNorm = tags.addrStateNormalized;

  if (!pNorm && !sNorm) {
    return {
      addrProvinceRaw: tags.addrProvinceRaw,
      addrProvinceNormalized: pNorm,
      addrStateRaw: tags.addrStateRaw,
      addrStateNormalized: sNorm,
      tagConflictStatus: 'no_address_tags',
      note: 'No normalized OSM addr:province or addr:state tags present (supporting evidence only).',
    };
  }

  if (tags.hasIntraRecordProvinceStateConflict || (pNorm && sNorm && pNorm !== sNorm)) {
    return {
      addrProvinceRaw: tags.addrProvinceRaw,
      addrProvinceNormalized: pNorm,
      addrStateRaw: tags.addrStateRaw,
      addrStateNormalized: sNorm,
      tagConflictStatus: 'intra_record_conflict',
      note: `Conflicting tags on record: addr:province=${pNorm ?? 'null'} vs addr:state=${sNorm ?? 'null'}. Flagged; does not override authoritative geography.`,
    };
  }

  const tagProv = pNorm ?? sNorm!;
  if (canonicalStatus === 'unresolved') {
    return {
      addrProvinceRaw: tags.addrProvinceRaw,
      addrProvinceNormalized: pNorm,
      addrStateRaw: tags.addrStateRaw,
      addrStateNormalized: sNorm,
      tagConflictStatus: 'supporting_only_unresolved_geography',
      note: `OSM address tag indicates ${tagProv}, kept as supporting evidence only because authoritative geometry is unresolved.`,
    };
  }

  if (canonicalProvinces.includes(tagProv)) {
    return {
      addrProvinceRaw: tags.addrProvinceRaw,
      addrProvinceNormalized: pNorm,
      addrStateRaw: tags.addrStateRaw,
      addrStateNormalized: sNorm,
      tagConflictStatus: 'matches_authoritative',
      note: `OSM address tag (${tagProv}) agrees with authoritative geography (${canonicalProvinces.join(', ')}).`,
    };
  }

  return {
    addrProvinceRaw: tags.addrProvinceRaw,
    addrProvinceNormalized: pNorm,
    addrStateRaw: tags.addrStateRaw,
    addrStateNormalized: sNorm,
    tagConflictStatus: 'conflicts_with_authoritative',
    note: `OSM address tag (${tagProv}) conflicts with authoritative geography (${canonicalProvinces.join(', ')}). Flagged for manual review; tag does NOT override authoritative geography.`,
  };
}

const STRICT_TZ_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|z|[+-]\d{2}:\d{2}|[+-]\d{4})$/;

export function parseUtcAwareIsoMs(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = STRICT_TZ_ISO_RE.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fracStr = match[7] ?? '';
  const tzPart = match[8];

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;

  // Guard against calendar rollover (e.g. Feb 30 -> Mar 2).
  const dateCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    dateCheck.getUTCFullYear() !== year ||
    dateCheck.getUTCMonth() !== month - 1 ||
    dateCheck.getUTCDate() !== day
  ) {
    return null;
  }

  let offsetMinutes = 0;
  if (tzPart !== 'Z' && tzPart !== 'z') {
    const sign = tzPart[0] === '+' ? 1 : -1;
    const compact = tzPart.slice(1).replace(':', '');
    const offH = Number(compact.slice(0, 2));
    const offM = Number(compact.slice(2, 4));
    if (offH > 23 || offM > 59) return null;
    offsetMinutes = sign * (offH * 60 + offM);
  }

  const millis = fracStr ? Math.floor(Number(`0.${fracStr}`) * 1000) : 0;
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, millis) - offsetMinutes * 60_000;
  return Number.isFinite(utcMs) ? utcMs : null;
}

/**
 * Core element-type-aware classification rule at a given threshold pair.
 * Simplified polygon edge distance is NEVER used here.
 */
function classifyAtThreshold(params: {
  record: CompactOverlapReviewRecord;
  evidence: RecordSpatialEvidence | undefined;
  snapshotCutoffIso: string | null | undefined;
  nodeToleranceM: number;
  shareThresholdPct: number;
}): {
  classification: AuthoritativeClassification;
  confidence: 'high' | 'medium' | 'low';
  canonicalProvinceCode: string | null;
  canonicalProvinces: string[];
  canonicalStatus: 'single_province' | 'multi_province' | 'unresolved';
  basis: string;
  unresolvedEvidence: string[];
  extractionBufferDuplication: boolean;
  potentialExclusiveAssignmentAnomaly: boolean;
  genuineCrossBoundaryGeometry: boolean;
} {
  const { record, evidence, snapshotCutoffIso, nodeToleranceM, shareThresholdPct } = params;
  const unresolved: string[] = [];

  if (!evidence) {
    return {
      classification: 'unresolved_missing_or_incomplete_geometry',
      confidence: 'low',
      canonicalProvinceCode: null,
      canonicalProvinces: [],
      canonicalStatus: 'unresolved',
      basis: 'No spatial evidence entry returned for record.',
      unresolvedEvidence: ['Spatial evidence bundle did not contain this osmKey.'],
      extractionBufferDuplication: false,
      potentialExclusiveAssignmentAnomaly: false,
      genuineCrossBoundaryGeometry: false,
    };
  }

  const geo = evidence.geometry;
  if (evidence.boundaryLookupStatus === 'error') {
    unresolved.push(
      `Authoritative boundary lookup failed: ${evidence.boundaryLookupError ?? 'unknown error'}.`
    );
    return {
      classification: 'unresolved_boundary_lookup_failed',
      confidence: 'low',
      canonicalProvinceCode: null,
      canonicalProvinces: [],
      canonicalStatus: 'unresolved',
      basis: 'Authoritative StatCan 2021 boundary lookup failed.',
      unresolvedEvidence: unresolved,
      extractionBufferDuplication: false,
      potentialExclusiveAssignmentAnomaly: false,
      genuineCrossBoundaryGeometry: false,
    };
  }

  // Hold live Overpass records unless changedAfterSnapshot is false AND osmTimestamp is a valid,
  // timezone-aware ISO-8601 timestamp strictly before the applicable snapshotCutoffIso.
  if (geo.source === 'overpass_live_fallback') {
    if (geo.changedAfterSnapshot === true) {
      unresolved.push(
        `Live Overpass fallback geometry was modified after dataset snapshot cutoff (osmTimestamp=${geo.osmTimestamp ?? 'unknown'}, version=${geo.osmVersion ?? 'unknown'}); cannot treat as exact snapshot geometry.`
      );
      return {
        classification: 'unresolved_post_snapshot_change',
        confidence: 'low',
        canonicalProvinceCode: null,
        canonicalProvinces: [],
        canonicalStatus: 'unresolved',
        basis: 'OSM element changed after source dataset snapshot date.',
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: false,
        genuineCrossBoundaryGeometry: false,
      };
    }

    if (geo.changedAfterSnapshot !== false) {
      unresolved.push(
        `Live Overpass fallback geometry has missing or unparseable osmTimestamp (osmTimestamp=${geo.osmTimestamp ?? 'missing'}, version=${geo.osmVersion ?? 'unknown'}, changedAfterSnapshot=${String(geo.changedAfterSnapshot)}); cannot confirm snapshot equivalence.`
      );
      return {
        classification: 'unresolved_ambiguous_evidence',
        confidence: 'low',
        canonicalProvinceCode: null,
        canonicalProvinces: [],
        canonicalStatus: 'unresolved',
        basis: 'Live Overpass fallback timestamp is missing or unparseable; cannot verify element matches dataset snapshot.',
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: false,
        genuineCrossBoundaryGeometry: false,
      };
    }

    const cutoffMs = parseUtcAwareIsoMs(snapshotCutoffIso);
    const osmMs = parseUtcAwareIsoMs(geo.osmTimestamp);

    if (cutoffMs === null) {
      unresolved.push(
        `Live Overpass fallback cannot be verified pre-snapshot because snapshotCutoffIso is missing, invalid, or timezone-naive (snapshotCutoffIso=${String(snapshotCutoffIso ?? 'missing')}, osmTimestamp=${geo.osmTimestamp ?? 'missing'}).`
      );
      return {
        classification: 'unresolved_ambiguous_evidence',
        confidence: 'low',
        canonicalProvinceCode: null,
        canonicalProvinces: [],
        canonicalStatus: 'unresolved',
        basis: 'Applicable snapshot cutoff timestamp is missing, invalid, or timezone-naive.',
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: false,
        genuineCrossBoundaryGeometry: false,
      };
    }

    if (osmMs === null) {
      unresolved.push(
        `Live Overpass fallback claimed changedAfterSnapshot=false, but osmTimestamp is missing, invalid, or timezone-naive (osmTimestamp=${String(geo.osmTimestamp ?? 'missing')}, version=${geo.osmVersion ?? 'unknown'}).`
      );
      return {
        classification: 'unresolved_ambiguous_evidence',
        confidence: 'low',
        canonicalProvinceCode: null,
        canonicalProvinces: [],
        canonicalStatus: 'unresolved',
        basis: 'Live Overpass fallback timestamp contradicts changedAfterSnapshot=false (missing, invalid, or timezone-naive).',
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: false,
        genuineCrossBoundaryGeometry: false,
      };
    }

    if (osmMs > cutoffMs) {
      unresolved.push(
        `Live Overpass fallback timestamp contradicts changedAfterSnapshot=false: osmTimestamp=${geo.osmTimestamp} is after snapshotCutoffIso=${snapshotCutoffIso}.`
      );
      return {
        classification: 'unresolved_post_snapshot_change',
        confidence: 'low',
        canonicalProvinceCode: null,
        canonicalProvinces: [],
        canonicalStatus: 'unresolved',
        basis: 'Live Overpass fallback timestamp is after source dataset snapshot cutoff despite changedAfterSnapshot=false.',
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: false,
        genuineCrossBoundaryGeometry: false,
      };
    }

    if (osmMs === cutoffMs) {
      unresolved.push(
        `Live Overpass fallback timestamp equals snapshotCutoffIso (${geo.osmTimestamp}); cannot confirm element predates the snapshot cutoff.`
      );
      return {
        classification: 'unresolved_ambiguous_evidence',
        confidence: 'low',
        canonicalProvinceCode: null,
        canonicalProvinces: [],
        canonicalStatus: 'unresolved',
        basis: 'Live Overpass fallback timestamp equals snapshot cutoff and is not strictly before it.',
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: false,
        genuineCrossBoundaryGeometry: false,
      };
    }
  }

  // ---- NODES: authoritative point-in-polygon; NEVER physically straddling ----
  if (record.osmElementType === 'node') {
    if (evidence.boundaryLookupStatus !== 'matched' || evidence.matchedProvinces.length === 0) {
      unresolved.push(
        `Neither StatCan 2021 Cartographic nor Digital boundaries matched node (${evidence.boundaryLookupStatus}).`
      );
      return {
        classification: 'unresolved_boundary_lookup_failed',
        confidence: 'low',
        canonicalProvinceCode: null,
        canonicalProvinces: [],
        canonicalStatus: 'unresolved',
        basis: 'Node did not intersect any authoritative StatCan 2021 province/territory polygon.',
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: false,
        genuineCrossBoundaryGeometry: false,
      };
    }

    if (evidence.matchedProvinces.length > 1) {
      unresolved.push(
        `Node coordinate intersected multiple authoritative StatCan 2021 boundary polygons (${evidence.matchedProvinces.join(', ')}) — on shared boundary line.`
      );
      return {
        classification: 'unresolved_on_boundary_line',
        confidence: 'low',
        canonicalProvinceCode: null,
        canonicalProvinces: evidence.matchedProvinces,
        canonicalStatus: 'unresolved',
        basis: 'Node lies directly on an authoritative shared boundary line (never labeled as physically straddling).',
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: false,
        genuineCrossBoundaryGeometry: false,
      };
    }

    const owner = evidence.matchedProvinces[0];
    const distM = evidence.distanceToNearestSharedBorderM;
    if (distM !== null && distM <= nodeToleranceM) {
      unresolved.push(
        `Node lies ${distM.toFixed(2)} m from authoritative shared border (${evidence.nearestSharedBorderPair ?? 'adjacent'}), within sensitivity tolerance <= ${nodeToleranceM} m.`
      );
      return {
        classification: 'unresolved_on_boundary_line',
        confidence: 'low',
        canonicalProvinceCode: null,
        canonicalProvinces: [owner],
        canonicalStatus: 'unresolved',
        basis: `Point falls within ${nodeToleranceM} m border tolerance (${distM.toFixed(2)} m from authoritative edge).`,
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: false,
        genuineCrossBoundaryGeometry: false,
      };
    }

    const isPresentInOwner = record.regionalPacks.includes(owner);
    const hasExtraCopy = record.regionalPacks.some((p) => p !== owner);
    const baseConfidence = evidence.boundaryLayerUsed === 'cartographic_2021' ? 'high' : 'medium';
    if (evidence.boundaryLayerUsed === 'digital_2021') {
      unresolved.push(
        'Matched StatCan 2021 Digital Boundary fallback (coastal/water layer); Cartographic landmass layer returned no hit.'
      );
    }

    if (!isPresentInOwner) {
      unresolved.push(
        `Record is absent from apparent canonical pack (${owner}) and present only in [${record.regionalPacks.join(', ')}] — flagged as potential exclusive-assignment anomaly, not a confirmed wrong assignment.`
      );
      return {
        classification: 'potential_exclusive_assignment_anomaly',
        confidence: baseConfidence === 'high' ? 'medium' : 'low',
        canonicalProvinceCode: owner,
        canonicalProvinces: [owner],
        canonicalStatus: 'single_province',
        basis: `Authoritative StatCan 2021 (${evidence.boundaryLayerUsed}) point-in-polygon places node in ${owner}, absent from ${owner} pack.`,
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: true,
        genuineCrossBoundaryGeometry: false,
      };
    }

    return {
      classification: 'single_province_with_buffer_duplication',
      confidence: baseConfidence,
      canonicalProvinceCode: owner,
      canonicalProvinces: [owner],
      canonicalStatus: 'single_province',
      basis: `Authoritative StatCan 2021 (${evidence.boundaryLayerUsed}) point-in-polygon places node exclusively in ${owner}${distM !== null ? ` (${distM.toFixed(1)} m from nearest shared border)` : ''}.`,
      unresolvedEvidence: unresolved,
      extractionBufferDuplication: hasExtraCopy,
      potentialExclusiveAssignmentAnomaly: false,
      genuineCrossBoundaryGeometry: false,
    };
  }

  // ---- WAYS & RELATIONS: require complete full geometry ----
  if (!geo.isComplete || geo.retrievalStatus !== 'ok' || geo.geometryClass === 'invalid') {
    if (geo.retrievalStatus === 'missing') {
      unresolved.push(`Full OSM geometry for ${record.osmElementType} could not be retrieved from snapshot PBF or Overpass fallback.`);
    } else if (geo.retrievalStatus === 'incomplete') {
      unresolved.push(
        `Incomplete ${record.osmElementType} geometry: resolved ${geo.resolvedMemberCount}/${geo.expectedMemberCount} members (missing=${geo.missingMemberRefs}, nestedRelations=${geo.nestedRelationRefs}).`
      );
    } else {
      unresolved.push(`Invalid or unparseable ${record.osmElementType} geometry (${geo.retrievalStatus}).`);
    }
    return {
      classification: 'unresolved_missing_or_incomplete_geometry',
      confidence: 'low',
      canonicalProvinceCode: null,
      canonicalProvinces: [],
      canonicalStatus: 'unresolved',
      basis: `Full ${record.osmElementType} geometry is unavailable or incomplete.`,
      unresolvedEvidence: unresolved,
      extractionBufferDuplication: false,
      potentialExclusiveAssignmentAnomaly: false,
      genuineCrossBoundaryGeometry: false,
    };
  }

  if (evidence.boundaryLookupStatus !== 'matched' || geo.distributions.length === 0) {
    unresolved.push(
      `Complete ${record.osmElementType} geometry did not intersect any authoritative StatCan 2021 polygon (${evidence.boundaryLookupStatus}).`
    );
    return {
      classification: 'unresolved_boundary_lookup_failed',
      confidence: 'low',
      canonicalProvinceCode: null,
      canonicalProvinces: [],
      canonicalStatus: 'unresolved',
      basis: `Authoritative StatCan 2021 intersection returned no matching provinces for ${record.osmElementType}.`,
      unresolvedEvidence: unresolved,
      extractionBufferDuplication: false,
      potentialExclusiveAssignmentAnomaly: false,
      genuineCrossBoundaryGeometry: false,
    };
  }

  const sortedDists = [...geo.distributions].sort(
    (a, b) => b.sharePercent - a.sharePercent || a.regionCode.localeCompare(b.regionCode)
  );
  const significant = sortedDists.filter((d) => d.sharePercent >= shareThresholdPct);
  const minorSlivers = sortedDists.filter((d) => d.sharePercent > 0 && d.sharePercent < shareThresholdPct);

  if (geo.source === 'overpass_live_fallback') {
    unresolved.push(
      `Geometry recovered from live Overpass fallback (queryTimestamp=${geo.queryTimestamp ?? 'unknown'}, osmVersion=${geo.osmVersion ?? 'unknown'}, osmTimestamp=${geo.osmTimestamp ?? 'unknown'}), not exact snapshot PBF.`
    );
  }
  if (evidence.boundaryLayerUsed === 'digital_2021') {
    unresolved.push('Matched StatCan 2021 Digital Boundary fallback (coastal/water layer).');
  }

  if (significant.length >= 2) {
    const provs = significant.map((d) => d.regionCode).sort();
    const shareText = significant.map((d) => `${d.regionCode} ${d.sharePercent.toFixed(2)}%`).join(', ');
    const minShare = Math.min(...significant.map((d) => d.sharePercent));
    const confidence: 'high' | 'medium' | 'low' =
      geo.source === 'pbf_exact_snapshot' &&
      evidence.boundaryLayerUsed === 'cartographic_2021' &&
      minShare >= 5
        ? 'high'
        : 'medium';

    return {
      classification: 'genuine_cross_boundary_geometry',
      confidence,
      canonicalProvinceCode: null,
      canonicalProvinces: provs,
      canonicalStatus: 'multi_province',
      basis: `Complete ${record.osmElementType} geometry (${geo.metric}) intersects >=2 StatCan 2021 provinces above ${shareThresholdPct}% threshold: ${shareText}.`,
      unresolvedEvidence: unresolved,
      extractionBufferDuplication: record.regionalPacks.some((p) => !provs.includes(p)),
      potentialExclusiveAssignmentAnomaly: provs.some((p) => !record.regionalPacks.includes(p)),
      genuineCrossBoundaryGeometry: true,
    };
  }

  if (significant.length === 1) {
    const owner = significant[0].regionCode;
    const isPresentInOwner = record.regionalPacks.includes(owner);
    const hasExtraCopy = record.regionalPacks.some((p) => p !== owner);

    if (minorSlivers.length > 0) {
      unresolved.push(
        `Minor sub-threshold intersection (<${shareThresholdPct}%): ${minorSlivers
          .map((d) => `${d.regionCode} ${d.sharePercent.toFixed(3)}%`)
          .join(', ')}.`
      );
    }

    if (!isPresentInOwner) {
      unresolved.push(
        `Complete ${record.osmElementType} geometry resolves primarily to ${owner} (${significant[0].sharePercent.toFixed(2)}%), absent from ${owner} pack — potential exclusive-assignment anomaly.`
      );
      return {
        classification: 'potential_exclusive_assignment_anomaly',
        confidence: 'medium',
        canonicalProvinceCode: owner,
        canonicalProvinces: [owner],
        canonicalStatus: 'single_province',
        basis: `Complete ${record.osmElementType} geometry (${geo.metric}) is ${significant[0].sharePercent.toFixed(2)}% in ${owner}, absent from ${owner} pack.`,
        unresolvedEvidence: unresolved,
        extractionBufferDuplication: false,
        potentialExclusiveAssignmentAnomaly: true,
        genuineCrossBoundaryGeometry: false,
      };
    }

    const confidence: 'high' | 'medium' | 'low' =
      minorSlivers.length === 0 &&
      geo.source === 'pbf_exact_snapshot' &&
      evidence.boundaryLayerUsed === 'cartographic_2021'
        ? 'high'
        : 'medium';

    return {
      classification: 'single_province_with_buffer_duplication',
      confidence,
      canonicalProvinceCode: owner,
      canonicalProvinces: [owner],
      canonicalStatus: 'single_province',
      basis: `Complete ${record.osmElementType} geometry (${geo.metric}) is ${significant[0].sharePercent.toFixed(2)}% in ${owner} (>=${shareThresholdPct}% threshold rule).`,
      unresolvedEvidence: unresolved,
      extractionBufferDuplication: hasExtraCopy,
      potentialExclusiveAssignmentAnomaly: false,
      genuineCrossBoundaryGeometry: false,
    };
  }

  unresolved.push(
    `All intersections fell below ${shareThresholdPct}% threshold (${sortedDists
      .map((d) => `${d.regionCode} ${d.sharePercent.toFixed(3)}%`)
      .join(', ')}).`
  );
  return {
    classification: 'unresolved_ambiguous_evidence',
    confidence: 'low',
    canonicalProvinceCode: null,
    canonicalProvinces: [],
    canonicalStatus: 'unresolved',
    basis: `No single province met ${shareThresholdPct}% threshold.`,
    unresolvedEvidence: unresolved,
    extractionBufferDuplication: false,
    potentialExclusiveAssignmentAnomaly: false,
    genuineCrossBoundaryGeometry: false,
  };
}

export function assertCompleteStatcanBoundaries(
  boundaries: SpatialEvidenceBundle['boundaries'] | null | undefined
): void {
  if (!boundaries || typeof boundaries !== 'object') {
    throw new Error('Spatial evidence bundle is missing boundaries metadata.');
  }

  const expectedSet = new Set<string>(EXPECTED_STATCAN_REGION_CODES);

  for (const layerKey of ['cartographic_2021', 'digital_2021'] as const) {
    const layer = boundaries[layerKey];
    if (!layer || typeof layer !== 'object') {
      throw new Error(`StatCan boundary layer '${layerKey}' is missing from spatial evidence bundle.`);
    }
    const status = layer.status;
    if (status !== 'complete') {
      throw new Error(
        `StatCan boundary layer '${layerKey}' is not complete (status=${JSON.stringify(status)}).`
      );
    }
    if (layer.nativeCrs !== EXPECTED_STATCAN_CRS) {
      throw new Error(
        `StatCan boundary layer '${layerKey}' has unexpected nativeCrs=${JSON.stringify(layer.nativeCrs)} (expected '${EXPECTED_STATCAN_CRS}').`
      );
    }
    if (!Array.isArray(layer.regionsLoaded)) {
      throw new Error(
        `StatCan boundary layer '${layerKey}' is missing required 'regionsLoaded' array.`
      );
    }
    if (!Array.isArray(layer.regionsMissing)) {
      throw new Error(
        `StatCan boundary layer '${layerKey}' is missing required 'regionsMissing' array.`
      );
    }
    if (!Array.isArray(layer.errors)) {
      throw new Error(
        `StatCan boundary layer '${layerKey}' is missing required 'errors' array.`
      );
    }

    const loaded = new Set<string>();
    const duplicates: string[] = [];
    const unexpected: string[] = [];
    for (const rawCode of layer.regionsLoaded) {
      if (typeof rawCode !== 'string' || !rawCode.trim()) {
        throw new Error(
          `StatCan boundary layer '${layerKey}' contains malformed region code in regionsLoaded: ${JSON.stringify(rawCode)}.`
        );
      }
      const code = rawCode.trim();
      if (!expectedSet.has(code)) {
        unexpected.push(code);
        continue;
      }
      if (loaded.has(code)) {
        duplicates.push(code);
        continue;
      }
      loaded.add(code);
    }
    if (unexpected.length > 0) {
      throw new Error(
        `StatCan boundary layer '${layerKey}' contains unexpected region codes in regionsLoaded: ${unexpected.join(', ')}.`
      );
    }
    if (duplicates.length > 0) {
      throw new Error(
        `StatCan boundary layer '${layerKey}' contains duplicate region codes in regionsLoaded: ${duplicates.join(', ')}.`
      );
    }
    const missing = EXPECTED_STATCAN_REGION_CODES.filter((code) => !loaded.has(code));
    if (missing.length > 0) {
      throw new Error(
        `StatCan boundary layer '${layerKey}' is missing required region codes: ${missing.join(', ')}.`
      );
    }
    if (layer.regionsMissing.length > 0) {
      throw new Error(
        `StatCan boundary layer '${layerKey}' reports missing regions: ${layer.regionsMissing.join(', ')}.`
      );
    }
    if (layer.errors.length > 0) {
      throw new Error(
        `StatCan boundary layer '${layerKey}' contains errors: ${layer.errors.join('; ')}.`
      );
    }

    const sha256Re = /^[0-9a-f]{64}$/;
    if (layer.combinedSha256 !== undefined) {
      if (typeof layer.combinedSha256 !== 'string' || !sha256Re.test(layer.combinedSha256)) {
        throw new Error(
          `StatCan boundary layer '${layerKey}' has invalid combinedSha256=${JSON.stringify(layer.combinedSha256)}.`
        );
      }
    }

    if (layer.sourcesUsed !== undefined) {
      if (!Array.isArray(layer.sourcesUsed) || layer.sourcesUsed.length === 0) {
        throw new Error(
          `StatCan boundary layer '${layerKey}' has invalid 'sourcesUsed' (must be a non-empty array when present).`
        );
      }
      const covered = new Set<string>();
      for (let i = 0; i < layer.sourcesUsed.length; i += 1) {
        const src = layer.sourcesUsed[i] as Record<string, unknown> | null;
        if (!src || typeof src !== 'object') {
          throw new Error(
            `StatCan boundary layer '${layerKey}' sourcesUsed[${i}] must be an object.`
          );
        }
        if (typeof src.url !== 'string' || !src.url.startsWith('https://')) {
          throw new Error(
            `StatCan boundary layer '${layerKey}' sourcesUsed[${i}] has invalid or non-HTTPS url=${JSON.stringify(src.url)}.`
          );
        }
        if (typeof src.sha256 !== 'string' || !sha256Re.test(src.sha256)) {
          throw new Error(
            `StatCan boundary layer '${layerKey}' sourcesUsed[${i}] has invalid sha256=${JSON.stringify(src.sha256)}.`
          );
        }
        if (typeof src.fetchedAt !== 'string' || !src.fetchedAt.trim()) {
          throw new Error(
            `StatCan boundary layer '${layerKey}' sourcesUsed[${i}] is missing fetchedAt.`
          );
        }
        const allowedCrs =
          src.format === 'arcgis_geojson_per_region' ? 'EPSG:4326' : EXPECTED_STATCAN_CRS;
        if (src.crs !== allowedCrs) {
          throw new Error(
            `StatCan boundary layer '${layerKey}' sourcesUsed[${i}] has unexpected crs=${JSON.stringify(src.crs)} (expected '${allowedCrs}' for format=${JSON.stringify(src.format)}).`
          );
        }
        if (!Array.isArray(src.regionCodes) || src.regionCodes.length === 0) {
          throw new Error(
            `StatCan boundary layer '${layerKey}' sourcesUsed[${i}] is missing non-empty regionCodes.`
          );
        }
        for (const rc of src.regionCodes) {
          if (typeof rc !== 'string' || !expectedSet.has(rc.trim())) {
            throw new Error(
              `StatCan boundary layer '${layerKey}' sourcesUsed[${i}] contains invalid regionCode=${JSON.stringify(rc)}.`
            );
          }
          covered.add(rc.trim());
        }
      }
      const uncovered = EXPECTED_STATCAN_REGION_CODES.filter((code) => !covered.has(code));
      if (uncovered.length > 0) {
        throw new Error(
          `StatCan boundary layer '${layerKey}' sourcesUsed missing coverage for regions: ${uncovered.join(', ')}.`
        );
      }
    }
  }

  const carto = boundaries.cartographic_2021;
  const digital = boundaries.digital_2021;
  if (
    typeof carto.url === 'string' &&
    carto.url.trim() !== '' &&
    carto.url === digital.url
  ) {
    throw new Error(
      `StatCan boundary layers cartographic_2021 and digital_2021 must be distinct (identical url=${JSON.stringify(carto.url)}).`
    );
  }
  if (
    typeof carto.combinedSha256 === 'string' &&
    carto.combinedSha256.trim() !== '' &&
    carto.combinedSha256 === digital.combinedSha256
  ) {
    throw new Error(
      `StatCan boundary layers cartographic_2021 and digital_2021 must be distinct (identical combinedSha256=${JSON.stringify(carto.combinedSha256)}).`
    );
  }
}

export function buildAuthoritativeVerificationReport(params: {
  reviewReport: OverlapRecordLevelReviewReport;
  evidenceBundle: SpatialEvidenceBundle;
  reviewRunId: string;
  reviewArtifactName: string;
  reviewJsonSha256: string;
  evidenceJsonSha256: string;
  expectedOverlapCount?: number;
  nodeTolerancesM?: readonly number[];
  shareThresholdsPct?: readonly number[];
}): AuthoritativeVerificationReport {
  const {
    reviewReport,
    evidenceBundle,
    reviewRunId,
    reviewArtifactName,
    reviewJsonSha256,
    evidenceJsonSha256,
    expectedOverlapCount,
    nodeTolerancesM = DEFAULT_NODE_BORDER_TOLERANCES_M,
    shareThresholdsPct = DEFAULT_CROSS_BOUNDARY_SHARE_THRESHOLDS_PCT,
  } = params;

  assertCompleteStatcanBoundaries(evidenceBundle.boundaries);

  const sourceRecords: CompactOverlapReviewRecord[] = [];
  for (const list of Object.values(reviewReport.recordsByRegionPair ?? {})) {
    sourceRecords.push(...list);
  }
  if (expectedOverlapCount !== undefined && sourceRecords.length !== expectedOverlapCount) {
    throw new Error(
      `Expected ${expectedOverlapCount} records in review JSON, found ${sourceRecords.length}.`
    );
  }

  const seenSource = new Set<string>();
  const duplicatesSource: string[] = [];
  for (const rec of sourceRecords) {
    if (seenSource.has(rec.osmKey)) duplicatesSource.push(rec.osmKey);
    seenSource.add(rec.osmKey);
  }
  if (duplicatesSource.length > 0) {
    throw new Error(`Duplicate osmKey entries in review JSON: ${duplicatesSource.slice(0, 10).join(', ')}`);
  }

  const byElementType: Record<string, number> = {};
  const byOldClassification: Record<string, number> = {};
  const byProposedClassification: Record<string, number> = {};
  const oldVsProposedMatrix: Record<string, Record<string, number>> = {};
  const byGeometrySource: Record<string, number> = {};
  const byGeometryStatus: Record<string, number> = {};
  const byBoundaryLayer: Record<string, number> = {};
  const byTagConflictStatus: Record<string, number> = {};
  const sensitivityChangedOsmKeys: string[] = [];

  const nodeSensitivityCounts: Record<number, Record<string, number>> = {};
  for (const t of nodeTolerancesM) nodeSensitivityCounts[t] = {};
  const shareSensitivityCounts: Record<number, Record<string, number>> = {};
  for (const s of shareThresholdsPct) shareSensitivityCounts[s] = {};

  let extractionBufferDuplicationCount = 0;
  let potentialExclusiveAssignmentAnomalyCount = 0;
  let genuineCrossBoundaryGeometryCount = 0;
  let manualReviewCount = 0;
  let postSnapshotChangedCount = 0;
  let missingOrIncompleteGeometryCount = 0;
  let failedBoundaryLookupCount = 0;

  const recordsByRegionPair: Record<string, AuthoritativeRecordResult[]> = {};
  const pairMeta = new Map<
    string,
    { total: number; nodes: number; ways: number; relations: number; manualReview: number }
  >();

  for (const rec of sourceRecords) {
    const ev = evidenceBundle.evidenceByOsmKey[rec.osmKey];
    const baseline = classifyAtThreshold({
      record: rec,
      evidence: ev,
      snapshotCutoffIso: evidenceBundle.snapshotCutoffIso,
      nodeToleranceM: BASELINE_NODE_TOLERANCE_M,
      shareThresholdPct: BASELINE_SHARE_THRESHOLD_PCT,
    });

    const byThreshold: Record<string, AuthoritativeClassification> = {};
    const observedClasses = new Set<AuthoritativeClassification>();

    if (rec.osmElementType === 'node') {
      for (const tol of nodeTolerancesM) {
        const res = classifyAtThreshold({
          record: rec,
          evidence: ev,
          snapshotCutoffIso: evidenceBundle.snapshotCutoffIso,
          nodeToleranceM: tol,
          shareThresholdPct: BASELINE_SHARE_THRESHOLD_PCT,
        });
        byThreshold[`nodeTol_${tol}m`] = res.classification;
        observedClasses.add(res.classification);
        inc(nodeSensitivityCounts[tol], res.classification);
      }
    } else {
      for (const pct of shareThresholdsPct) {
        const res = classifyAtThreshold({
          record: rec,
          evidence: ev,
          snapshotCutoffIso: evidenceBundle.snapshotCutoffIso,
          nodeToleranceM: BASELINE_NODE_TOLERANCE_M,
          shareThresholdPct: pct,
        });
        byThreshold[`share_${pct}pct`] = res.classification;
        observedClasses.add(res.classification);
        inc(shareSensitivityCounts[pct], res.classification);
      }
    }

    const changesAcrossSensitivity = observedClasses.size > 1;
    if (changesAcrossSensitivity) sensitivityChangedOsmKeys.push(rec.osmKey);

    const addressTagAssessment = evaluateAddressTags(
      rec,
      baseline.canonicalStatus,
      baseline.canonicalProvinces
    );

    const packPresence: PackPresenceAssessment[] = rec.regionalPacks.map((regionCode) => {
      if (baseline.canonicalStatus === 'unresolved') {
        return { regionCode, presentInPack: true, role: 'unresolved_pack_presence' };
      }
      if (baseline.canonicalStatus === 'multi_province') {
        return {
          regionCode,
          presentInPack: true,
          role: baseline.canonicalProvinces.includes(regionCode)
            ? 'cross_boundary_member_pack'
            : 'extraction_buffer_duplication',
        };
      }
      if (baseline.canonicalProvinceCode === regionCode) {
        return { regionCode, presentInPack: true, role: 'canonical_owner_pack' };
      }
      return {
        regionCode,
        presentInPack: true,
        role: baseline.potentialExclusiveAssignmentAnomaly
          ? 'potential_exclusive_assignment_anomaly'
          : 'extraction_buffer_duplication',
      };
    });

    if (
      baseline.canonicalStatus === 'single_province' &&
      baseline.canonicalProvinceCode &&
      !rec.regionalPacks.includes(baseline.canonicalProvinceCode)
    ) {
      packPresence.push({
        regionCode: baseline.canonicalProvinceCode,
        presentInPack: false,
        role: 'canonical_owner_pack',
      });
    }

    const unresolvedEvidence = [...baseline.unresolvedEvidence];
    if (
      addressTagAssessment.tagConflictStatus === 'intra_record_conflict' ||
      addressTagAssessment.tagConflictStatus === 'conflicts_with_authoritative'
    ) {
      unresolvedEvidence.push(addressTagAssessment.note);
    }

    const requiresManualReview =
      baseline.classification.startsWith('unresolved_') ||
      baseline.potentialExclusiveAssignmentAnomaly ||
      addressTagAssessment.tagConflictStatus === 'conflicts_with_authoritative' ||
      addressTagAssessment.tagConflictStatus === 'intra_record_conflict' ||
      changesAcrossSensitivity;

    const geoFallback: SpatialGeometryEvidence = ev?.geometry ?? {
      source: 'none',
      retrievalStatus: 'missing',
      geometryClass: 'invalid',
      isComplete: false,
      expectedMemberCount: 0,
      resolvedMemberCount: 0,
      missingMemberRefs: 0,
      nestedRelationRefs: 0,
      osmVersion: null,
      osmTimestamp: null,
      queryTimestamp: null,
      changedAfterSnapshot: null,
      metric: 'none',
      totalMeasure: 0,
      distributions: [],
    };

    const simplifiedPolygonNote =
      `Diagnostic only (never used for ownership): old simplified polygon hits=[${rec.geometryInfo.exactSimplifiedPolygonRegions.join(', ') || 'none'}], edgeDist=${JSON.stringify(rec.geometryInfo.distanceToEachSimplifiedRegionEdgeKm)}.`;

    const result: AuthoritativeRecordResult = {
      osmKey: rec.osmKey,
      osmElementType: rec.osmElementType,
      osmElementId: rec.osmElementId,
      osmElementUrl: rec.osmElementUrl,
      recordKind: rec.recordKind,
      name: rec.name,
      category: rec.category,
      coordinates: rec.coordinates,
      regionPairKey: rec.regionPairKey,
      regionalPacks: rec.regionalPacks,
      oldPreliminaryClassification: rec.preliminaryClassification.label,
      simplifiedPolygonNote,
      proposedClassification: baseline.classification,
      confidence: baseline.confidence,
      canonicalGeographicOwnership: {
        provinceCode: baseline.canonicalProvinceCode,
        provinces: baseline.canonicalProvinces,
        status: baseline.canonicalStatus,
        basis: baseline.basis,
      },
      packPresence,
      extractionBufferDuplication: baseline.extractionBufferDuplication,
      potentialExclusiveAssignmentAnomaly: baseline.potentialExclusiveAssignmentAnomaly,
      genuineCrossBoundaryGeometry: baseline.genuineCrossBoundaryGeometry,
      addressTagAssessment,
      geometryCompleteness: geoFallback,
      boundarySource: {
        layerUsed: ev?.boundaryLayerUsed ?? 'none',
        lookupStatus: ev?.boundaryLookupStatus ?? 'skipped_missing_geometry',
        lookupError: ev?.boundaryLookupError ?? null,
        distanceToNearestSharedBorderM: ev?.distanceToNearestSharedBorderM ?? null,
        nearestSharedBorderPair: ev?.nearestSharedBorderPair ?? null,
      },
      unresolvedEvidence,
      requiresManualReview,
      sensitivity: {
        baselineNodeToleranceM: BASELINE_NODE_TOLERANCE_M,
        baselineShareThresholdPct: BASELINE_SHARE_THRESHOLD_PCT,
        byThreshold,
        changesAcrossSensitivity,
      },
    };

    if (!recordsByRegionPair[rec.regionPairKey]) {
      recordsByRegionPair[rec.regionPairKey] = [];
    }
    recordsByRegionPair[rec.regionPairKey].push(result);

    inc(byElementType, rec.osmElementType);
    inc(byOldClassification, result.oldPreliminaryClassification);
    inc(byProposedClassification, result.proposedClassification);
    if (!oldVsProposedMatrix[result.oldPreliminaryClassification]) {
      oldVsProposedMatrix[result.oldPreliminaryClassification] = {};
    }
    inc(oldVsProposedMatrix[result.oldPreliminaryClassification], result.proposedClassification);
    inc(byGeometrySource, geoFallback.source);
    inc(byGeometryStatus, geoFallback.retrievalStatus);
    inc(byBoundaryLayer, result.boundarySource.layerUsed);
    inc(byTagConflictStatus, addressTagAssessment.tagConflictStatus);

    if (result.extractionBufferDuplication) extractionBufferDuplicationCount += 1;
    if (result.potentialExclusiveAssignmentAnomaly) potentialExclusiveAssignmentAnomalyCount += 1;
    if (result.genuineCrossBoundaryGeometry) genuineCrossBoundaryGeometryCount += 1;
    if (requiresManualReview) manualReviewCount += 1;
    if (geoFallback.changedAfterSnapshot === true) postSnapshotChangedCount += 1;
    if (!geoFallback.isComplete || geoFallback.retrievalStatus !== 'ok') {
      missingOrIncompleteGeometryCount += 1;
    }
    if (
      result.boundarySource.lookupStatus === 'error' ||
      result.boundarySource.lookupStatus === 'no_feature_returned'
    ) {
      failedBoundaryLookupCount += 1;
    }

    const pm = pairMeta.get(rec.regionPairKey) ?? {
      total: 0,
      nodes: 0,
      ways: 0,
      relations: 0,
      manualReview: 0,
    };
    pm.total += 1;
    if (rec.osmElementType === 'node') pm.nodes += 1;
    else if (rec.osmElementType === 'way') pm.ways += 1;
    else pm.relations += 1;
    if (requiresManualReview) pm.manualReview += 1;
    pairMeta.set(rec.regionPairKey, pm);
  }

  // Deterministic sort across and within pairs + exact-once check
  const orderedPairs: Record<string, AuthoritativeRecordResult[]> = {};
  const exportedKeys = new Set<string>();
  let duplicates = 0;
  const extraOsmKeys: string[] = [];

  for (const [pairKey, list] of Object.entries(recordsByRegionPair).sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
  )) {
    list.sort(
      (a, b) =>
        a.proposedClassification.localeCompare(b.proposedClassification) ||
        a.osmKey.localeCompare(b.osmKey)
    );
    orderedPairs[pairKey] = list;
    for (const r of list) {
      if (exportedKeys.has(r.osmKey)) duplicates += 1;
      exportedKeys.add(r.osmKey);
      if (!seenSource.has(r.osmKey)) extraOsmKeys.push(r.osmKey);
    }
  }

  const missingOsmKeys = Array.from(seenSource).filter((k) => !exportedKeys.has(k));
  const exactOnceVerified =
    duplicates === 0 &&
    missingOsmKeys.length === 0 &&
    extraOsmKeys.length === 0 &&
    exportedKeys.size === sourceRecords.length;
  if (!exactOnceVerified) {
    throw new Error(
      `Exact-once verification failed: exported=${exportedKeys.size}, source=${sourceRecords.length}, duplicates=${duplicates}, missing=${missingOsmKeys.length}, extra=${extraOsmKeys.length}.`
    );
  }

  const pairCounts = Object.keys(orderedPairs).map((k) => ({
    regionPairKey: k,
    ...(pairMeta.get(k) ?? { total: 0, nodes: 0, ways: 0, relations: 0, manualReview: 0 }),
  }));

  return {
    schemaVersion: 1,
    reportMode: 'read_only_authoritative_overlap_verification',
    generatedAt: new Date().toISOString(),
    sourceProvenance: {
      reviewRunId,
      reviewArtifactName,
      reviewJsonSha256,
      evidenceJsonSha256,
      datasetSourceRunId: reviewReport.sourceProvenance.datasetSourceRunId,
      investigationRunId: reviewReport.sourceProvenance.investigationRunId,
      snapshotCutoffIso: evidenceBundle.snapshotCutoffIso,
      boundaries: evidenceBundle.boundaries,
      pbfProvenance: evidenceBundle.pbfProvenance,
      overpassFallbackLogs: evidenceBundle.overpassFallbackLogs,
    },
    validation: {
      expectedCount: expectedOverlapCount ?? sourceRecords.length,
      sourceUniqueCount: sourceRecords.length,
      verifiedUniqueCount: exportedKeys.size,
      duplicates,
      missingOsmKeys,
      extraOsmKeys,
      exactOnceVerified,
    },
    summary: {
      byElementType,
      byOldClassification,
      byProposedClassification,
      oldVsProposedMatrix,
      byGeometrySource,
      byGeometryStatus,
      byBoundaryLayer,
      byTagConflictStatus,
      extractionBufferDuplicationCount,
      potentialExclusiveAssignmentAnomalyCount,
      genuineCrossBoundaryGeometryCount,
      manualReviewCount,
      postSnapshotChangedCount,
      missingOrIncompleteGeometryCount,
      failedBoundaryLookupCount,
      sensitivityChangedRecordsCount: sensitivityChangedOsmKeys.length,
      sensitivityChangedOsmKeys: sensitivityChangedOsmKeys.sort(),
      nodeSensitivityRows: nodeTolerancesM.map((tol) => ({
        parameter: 'node_border_tolerance_m',
        valueLabel: `${tol} m`,
        counts: nodeSensitivityCounts[tol],
      })),
      shareSensitivityRows: shareThresholdsPct.map((pct) => ({
        parameter: 'cross_boundary_share_pct',
        valueLabel: `${pct}%`,
        counts: shareSensitivityCounts[pct],
      })),
      pairCounts,
    },
    recordsByRegionPair: orderedPairs,
  };
}

export function renderRecordCard(rec: AuthoritativeRecordResult, idx: number, total: number): string {
  const displayName = rec.name && rec.name.trim() !== '' ? flatten(rec.name) : 'Unnamed (name unavailable)';
  const ref = `${rec.osmElementType}/${rec.osmElementId ?? 'unavailable'}`;
  const url = rec.osmElementUrl ? ` ([OSM](${rec.osmElementUrl}))` : '';
  const g = rec.geometryCompleteness;
  const distText =
    g.distributions.length > 0
      ? g.distributions
          .map((d) => `${codeSpan(d.regionCode)}: ${d.measure.toLocaleString('en-US')} (${d.sharePercent.toFixed(2)}%)`)
          .join(', ')
      : 'unavailable';
  const packText = rec.packPresence
    .map((p) => `${codeSpan(p.regionCode)}=${p.presentInPack ? 'present' : 'ABSENT'} (${codeSpan(p.role)})`)
    .join(', ');
  const sensText = Object.entries(rec.sensitivity.byThreshold)
    .map(([k, v]) => `${codeSpan(k)}→${codeSpan(v)}`)
    .join(', ');

  return [
    `#### ${idx}/${total}. ${codeSpan(ref)} — ${displayName}`,
    `- **OSM Key:** ${codeSpan(rec.osmKey)}`,
    `- **Element / Kind:** ${codeSpan(rec.osmElementType)} / ${codeSpan(rec.recordKind)}${url} | **Category:** ${codeSpan(rec.category)} | **Coords:** ${codeSpan(`${rec.coordinates.lat.toFixed(6)}, ${rec.coordinates.lng.toFixed(6)}`)}`,
    `- **Old Preliminary → Proposed:** ${codeSpan(rec.oldPreliminaryClassification)} → ${codeSpan(rec.proposedClassification)} (confidence: ${codeSpan(rec.confidence)}, manualReview=${rec.requiresManualReview ? '**YES**' : 'no'})`,
    `- **Canonical Geographic Result:** ${codeSpan(rec.canonicalGeographicOwnership.status)} | provinces=[${rec.canonicalGeographicOwnership.provinces.join(', ') || 'none'}] | ${flatten(rec.canonicalGeographicOwnership.basis)}`,
    `- **Pack Presence:** ${packText}`,
    `- **Flags:** bufferDuplication=${rec.extractionBufferDuplication} | potentialExclusiveAnomaly=${rec.potentialExclusiveAssignmentAnomaly} | genuineCrossBoundary=${rec.genuineCrossBoundaryGeometry}`,
    `- **StatCan 2021 Boundary:** layer=${codeSpan(rec.boundarySource.layerUsed)}, status=${codeSpan(rec.boundarySource.lookupStatus)}${rec.boundarySource.distanceToNearestSharedBorderM !== null ? `, nearestSharedBorder=${rec.boundarySource.distanceToNearestSharedBorderM.toFixed(2)} m (${rec.boundarySource.nearestSharedBorderPair ?? '—'})` : ''}${rec.boundarySource.lookupError ? `, error=${flatten(rec.boundarySource.lookupError)}` : ''}`,
    `- **Geometry Completeness:** source=${codeSpan(g.source)}, class=${codeSpan(g.geometryClass)}, status=${codeSpan(g.retrievalStatus)}, complete=${g.isComplete}, members=${g.resolvedMemberCount}/${g.expectedMemberCount} (missing=${g.missingMemberRefs}, nestedRels=${g.nestedRelationRefs}), version=${g.osmVersion ?? 'n/a'}, osmTs=${g.osmTimestamp ?? 'n/a'}, changedAfterSnapshot=${String(g.changedAfterSnapshot)}`,
    `- **Spatial Distribution (${g.metric}):** ${distText}`,
    `- **Address Tags (supporting only):** status=${codeSpan(rec.addressTagAssessment.tagConflictStatus)} | ${flatten(rec.addressTagAssessment.note)}`,
    `- **Sensitivity (${rec.sensitivity.changesAcrossSensitivity ? 'CHANGES' : 'stable'}):** ${sensText}`,
    `- **Unresolved / Review Notes:** ${rec.unresolvedEvidence.length > 0 ? rec.unresolvedEvidence.map(flatten).join(' | ') : 'none'}`,
    `- **Legacy Note:** ${flatten(rec.simplifiedPolygonNote)}`,
  ].join('\n');
}

export function extractVerifiedRenderedKeys(markdown: string): string[] {
  const keys: string[] = [];
  const re = /^- \*\*OSM Key:\*\* (`+)(.+?)\1\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) keys.push(m[2].trim());
  return keys;
}

export function buildAuthoritativeSummaryPlan(
  report: AuthoritativeVerificationReport,
  maxSummaryBytes = DEFAULT_MAX_SUMMARY_BYTES
): AuthoritativeSummaryPlan {
  if (!Number.isInteger(maxSummaryBytes) || maxSummaryBytes < 10_000 || maxSummaryBytes > 950_000) {
    throw new Error(`Invalid maxSummaryBytes (${maxSummaryBytes}). Must be 10000..950000.`);
  }

  const reserve = 2500;
  const payloadCap = Math.max(4000, maxSummaryBytes - reserve);
  const rawChunks: Array<Array<{ pairKey: string; start: number; end: number; total: number }>> = [];
  let current: Array<{ pairKey: string; start: number; end: number; total: number }> = [];
  let curBytes = 0;

  for (const [pairKey, list] of Object.entries(report.recordsByRegionPair)) {
    if (list.length === 0) continue;
    const cards = list.map((r, i) => renderRecordCard(r, i + 1, list.length));
    const sizes = cards.map((c) => byteLength(c) + 2);
    const pairHeaderReserve = 250;
    const whole = pairHeaderReserve + sizes.reduce((a, b) => a + b, 0);

    if (curBytes + whole <= payloadCap) {
      current.push({ pairKey, start: 0, end: list.length, total: list.length });
      curBytes += whole;
      continue;
    }
    if (current.length > 0) {
      rawChunks.push(current);
      current = [];
      curBytes = 0;
    }
    if (whole <= payloadCap) {
      current.push({ pairKey, start: 0, end: list.length, total: list.length });
      curBytes = whole;
      continue;
    }
    let start = 0;
    while (start < list.length) {
      let bytes = pairHeaderReserve;
      let end = start;
      while (end < list.length) {
        if (end > start && bytes + sizes[end] > payloadCap) break;
        bytes += sizes[end];
        end += 1;
      }
      rawChunks.push([{ pairKey, start, end, total: list.length }]);
      start = end;
    }
  }
  if (current.length > 0) rawChunks.push(current);

  const totalParts = rawChunks.length;
  const parts: RenderedPart[] = [];
  const allRenderedKeys = new Set<string>();
  let dupRendered = 0;
  const pairToParts = new Map<string, string[]>();

  for (let i = 0; i < totalParts; i += 1) {
    const partNumber = i + 1;
    const slices = rawChunks[i];
    const sections: string[] = [];
    let count = 0;
    const labels: string[] = [];

    for (const s of slices) {
      const list = report.recordsByRegionPair[s.pairKey];
      const subset = list.slice(s.start, s.end);
      const label =
        s.end - s.start < s.total
          ? `${s.pairKey} (#${s.start + 1}–#${s.end} of ${s.total})`
          : s.pairKey;
      labels.push(label);
      const pList = pairToParts.get(s.pairKey) ?? [];
      pList.push(s.end - s.start < s.total ? `Part ${partNumber} (#${s.start + 1}–#${s.end})` : `Part ${partNumber}`);
      pairToParts.set(s.pairKey, pList);
      count += subset.length;
      sections.push(
        `## ${label}\n\n` +
          subset.map((r, idx) => renderRecordCard(r, s.start + idx + 1, s.total)).join('\n\n')
      );
    }

    const pairsLabel = labels.join(', ').slice(0, 60);
    const header = [
      `# Authoritative Overlap Verification — Part ${partNumber} of ${totalParts}`,
      '',
      `> **Read-Only Investigative Recommendation:** All classifications below are investigative only — not production ownership decisions. No datasets or source files were modified.`,
      '',
      `- **Part:** ${partNumber}/${totalParts} | **Records:** ${count}/${report.validation.verifiedUniqueCount} | **Pairs:** ${pairsLabel}`,
      '',
    ].join('\n');
    const markdown = `${header}\n${sections.join('\n\n')}\n`;
    const size = byteLength(markdown);
    if (size > maxSummaryBytes) {
      throw new Error(`Part ${partNumber} (${size} bytes) exceeds maxSummaryBytes (${maxSummaryBytes}).`);
    }
    const keys = extractVerifiedRenderedKeys(markdown);
    for (const k of keys) {
      if (allRenderedKeys.has(k)) dupRendered += 1;
      allRenderedKeys.add(k);
    }
    parts.push({
      partNumber,
      totalParts,
      jobName: `Auth Part ${partNumber}/${totalParts}: ${pairsLabel} (${count} rec)`.slice(0, 100),
      recordCount: count,
      byteSize: size,
      pairsLabel,
      osmKeys: keys,
      markdown,
    });
  }

  const exactOnceRenderedVerified =
    dupRendered === 0 && allRenderedKeys.size === report.validation.verifiedUniqueCount;
  if (!exactOnceRenderedVerified) {
    throw new Error(
      `Rendered Markdown exact-once verification failed: rendered=${allRenderedKeys.size}, expected=${report.validation.verifiedUniqueCount}, dup=${dupRendered}.`
    );
  }

  const s = report.summary;
  const ov: string[] = [
    '# RoadAhead — Authoritative Overlap Verification Overview',
    '',
    '> **Read-Only Investigation:** Investigative recommendations only. No production code, ownership logic, datasets, or manifests were modified. Simplified polygons were NOT used for ownership decisions.',
    '',
    '## Provenance & Exact-Once Validation',
    '',
    `- **Review Input Run ID:** \`${report.sourceProvenance.reviewRunId}\` (\`${report.sourceProvenance.reviewArtifactName}\`)`,
    `- **Review JSON SHA-256:** \`${report.sourceProvenance.reviewJsonSha256}\``,
    `- **Spatial Evidence SHA-256:** \`${report.sourceProvenance.evidenceJsonSha256}\``,
    `- **Dataset Source Run ID:** \`${report.sourceProvenance.datasetSourceRunId ?? 'unknown'}\` | **Snapshot Cutoff:** \`${report.sourceProvenance.snapshotCutoffIso ?? 'unknown'}\``,
    `- **Exact-Once Verification:** **${report.validation.exactOnceVerified && exactOnceRenderedVerified ? 'PASS' : 'FAIL'}** (${report.validation.verifiedUniqueCount} / ${report.validation.expectedCount} records, duplicates=${report.validation.duplicates}, missing=${report.validation.missingOsmKeys.length}, extra=${report.validation.extraOsmKeys.length})`,
    '',
    '## Element Type, Geometry Source & Status Breakdown',
    '',
    `- **Element types:** ${Object.entries(s.byElementType).sort().map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`,
    `- **Geometry sources:** ${Object.entries(s.byGeometrySource).sort().map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`,
    `- **Geometry status:** ${Object.entries(s.byGeometryStatus).sort().map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`,
    `- **StatCan 2021 layer used:** ${Object.entries(s.byBoundaryLayer).sort().map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`,
    `- **Address tag status:** ${Object.entries(s.byTagConflictStatus).sort().map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`,
    `- **Extraction-buffer duplication flags:** ${s.extractionBufferDuplicationCount} | **Potential exclusive-assignment anomalies:** ${s.potentialExclusiveAssignmentAnomalyCount} | **Genuine cross-boundary geometries:** ${s.genuineCrossBoundaryGeometryCount}`,
    `- **Post-snapshot changed (Overpass):** ${s.postSnapshotChangedCount} | **Missing/incomplete geometry:** ${s.missingOrIncompleteGeometryCount} | **Failed/no-hit boundary lookups:** ${s.failedBoundaryLookupCount} | **Manual review queue:** ${s.manualReviewCount}`,
    '',
    '## Old Preliminary vs. Proposed Classification',
    '',
    '| Proposed Classification | Count |',
    '|---|---:|',
    ...Object.entries(s.byProposedClassification)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `| \`${mdCell(k)}\` | ${v} |`),
    '',
    '## Sensitivity Analysis',
    '',
    `- **Records whose classification changes across any tested threshold:** **${s.sensitivityChangedRecordsCount}**`,
    '',
    '### Node Border-Proximity Tolerance Sweep',
    '',
    '| Tolerance | Counts by Proposed Classification |',
    '|---|---|',
    ...s.nodeSensitivityRows.map(
      (r) =>
        `| ${r.valueLabel} | ${Object.entries(r.counts).sort().map(([k, v]) => `\`${k}\`: ${v}`).join(', ') || '—'} |`
    ),
    '',
    '### Way / Relation Cross-Boundary Share Threshold Sweep',
    '',
    '| Secondary Share Threshold | Counts by Proposed Classification |',
    '|---|---|',
    ...s.shareSensitivityRows.map(
      (r) =>
        `| ${r.valueLabel} | ${Object.entries(r.counts).sort().map(([k, v]) => `\`${k}\`: ${v}`).join(', ') || '—'} |`
    ),
    '',
    '## Part Navigation & Pair Totals',
    '',
    '| Regional Pack Pair | Total | Nodes | Ways | Relations | Manual Review | Located In |',
    '|---|---:|---:|---:|---:|---:|---|',
    ...s.pairCounts.map(
      (p) =>
        `| \`${mdCell(p.regionPairKey)}\` | ${p.total} | ${p.nodes} | ${p.ways} | ${p.relations} | ${p.manualReview} | ${mdCell((pairToParts.get(p.regionPairKey) ?? []).join(', '))} |`
    ),
    '',
  ];

  const overviewMarkdown = `${ov.join('\n')}\n`;
  const overviewByteSize = byteLength(overviewMarkdown);
  if (overviewByteSize > maxSummaryBytes) {
    throw new Error(`Overview (${overviewByteSize} bytes) exceeds maxSummaryBytes (${maxSummaryBytes}).`);
  }

  return {
    overviewMarkdown,
    overviewByteSize,
    parts,
    totalParts,
    maxSummaryBytes,
    exactOnceRenderedVerified,
    matrix: {
      include: parts.map((p) => ({
        part: p.partNumber,
        total_parts: p.totalParts,
        job_name: p.jobName,
        record_count: p.recordCount,
        byte_size: p.byteSize,
      })),
    },
  };
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function main(): void {
  const map = new Map<string, string>();
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) map.set(arg.slice(2, eq), arg.slice(eq + 1).trim());
    }
  }

  const reviewPath = map.get('review-json');
  const evidencePath = map.get('evidence-json');
  const outDir = path.resolve(process.cwd(), map.get('out-dir') || 'auth-verification-out');
  if (!reviewPath || !evidencePath) {
    throw new Error('Missing required --review-json=<path> and --evidence-json=<path>.');
  }

  const reviewBuf = fs.readFileSync(path.resolve(process.cwd(), reviewPath));
  const evidenceBuf = fs.readFileSync(path.resolve(process.cwd(), evidencePath));
  const reviewReport = JSON.parse(reviewBuf.toString('utf8')) as OverlapRecordLevelReviewReport;
  const evidenceBundle = JSON.parse(evidenceBuf.toString('utf8')) as SpatialEvidenceBundle;

  const expectedCountRaw = map.get('expected-overlap-count');
  const expectedOverlapCount =
    expectedCountRaw && /^\d+$/.test(expectedCountRaw) ? Number.parseInt(expectedCountRaw, 10) : undefined;
  const maxBytesRaw = map.get('max-summary-bytes');
  const maxSummaryBytes =
    maxBytesRaw && /^\d+$/.test(maxBytesRaw) ? Number.parseInt(maxBytesRaw, 10) : DEFAULT_MAX_SUMMARY_BYTES;

  const report = buildAuthoritativeVerificationReport({
    reviewReport,
    evidenceBundle,
    reviewRunId: map.get('review-run-id') || '51500133663',
    reviewArtifactName: map.get('review-artifact-name') || 'roadahead-overlap-record-review-51438363402',
    reviewJsonSha256: sha256(reviewBuf),
    evidenceJsonSha256: sha256(evidenceBuf),
    expectedOverlapCount,
  });

  const plan = buildAuthoritativeSummaryPlan(report, maxSummaryBytes);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'AUTHORITATIVE_OVERLAP_VERIFICATION.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(outDir, 'overview.md'), plan.overviewMarkdown, 'utf8');
  for (const part of plan.parts) {
    fs.writeFileSync(path.join(outDir, `part-${part.partNumber}.md`), part.markdown, 'utf8');
  }
  const ghOut = map.get('github-output');
  if (ghOut) {
    fs.appendFileSync(ghOut, `matrix_json=${JSON.stringify(plan.matrix)}\n`, 'utf8');
    fs.appendFileSync(ghOut, `total_parts=${plan.totalParts}\n`, 'utf8');
  }
  console.log(
    `OK: Verified ${report.validation.verifiedUniqueCount} unique records across ${plan.totalParts} browser-readable summary part(s). Manual review=${report.summary.manualReviewCount}, sensitivityChanged=${report.summary.sensitivityChangedRecordsCount}.`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
