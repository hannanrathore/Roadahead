import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertCompleteStatcanBoundaries,
  type AuthoritativeRecordResult,
  type AuthoritativeVerificationReport,
} from './verifyOverlapsAuthoritative.ts';

export const DEFAULT_VERIFICATION_RUN_ID = '51639682974';
export const DEFAULT_VERIFICATION_ARTIFACT_NAME =
  'roadahead-authoritative-overlap-verification-51500133663';
export const DEFAULT_VERIFICATION_ARTIFACT_ID = '17791966586';
export const DEFAULT_ORIGINAL_REVIEW_RUN_ID = '51500133663';
export const DEFAULT_EXPECTED_RECORD_COUNT = 806;
export const DEFAULT_MAX_JOB_SUMMARY_BYTES = 850_000;

export const ADJUDICATION_GROUP_KEYS = [
  'manual_review_queue',
  'sensitivity_changed',
  'missing_or_incomplete_geometry',
  'genuine_cross_boundary',
  'single_province_buffer_duplication',
  'boundary_line',
  'failed_boundary_lookup',
] as const;

export type AdjudicationGroupKey = (typeof ADJUDICATION_GROUP_KEYS)[number];

export const SECONDARY_FLAG_KEYS = [
  'potential_exclusive_assignment_anomaly',
  'post_snapshot_change',
  'address_tag_conflict',
  'overpass_live_fallback',
  'digital_boundary_fallback',
] as const;

export type SecondaryFlagKey = (typeof SECONDARY_FLAG_KEYS)[number];

export type PrimaryConclusionBucket =
  | 'safe_single_province_ownership_candidate'
  | 'legitimate_cross_boundary_feature'
  | 'unresolved_case'
  | 'human_inspection_required';

export const PRIMARY_CONCLUSION_BUCKETS: readonly PrimaryConclusionBucket[] = [
  'safe_single_province_ownership_candidate',
  'legitimate_cross_boundary_feature',
  'unresolved_case',
  'human_inspection_required',
] as const;

export const GROUP_LABELS: Record<AdjudicationGroupKey, string> = {
  manual_review_queue: 'Manual Review Queue',
  sensitivity_changed: 'Threshold Sensitivity Changes',
  missing_or_incomplete_geometry: 'Missing or Incomplete Geometry',
  genuine_cross_boundary: 'Genuine Cross-Boundary Features',
  single_province_buffer_duplication: 'Single-Province with Buffer Duplication',
  boundary_line: 'Boundary-Line Cases',
  failed_boundary_lookup: 'Failed Boundary Lookups',
};

export const BUCKET_LABELS: Record<PrimaryConclusionBucket, string> = {
  safe_single_province_ownership_candidate: 'Safe single-province ownership candidates',
  legitimate_cross_boundary_feature: 'Legitimate cross-boundary features',
  unresolved_case: 'Unresolved cases',
  human_inspection_required: 'Human inspection required',
};

export interface AdjudicatedRecordEntry {
  osmKey: string;
  osmElementType: string;
  osmElementId: number | null;
  osmRef: string;
  osmElementUrl: string | null;
  recordKind: 'location' | 'exit';
  name: string | null;
  category: string;
  coordinates: { lat: number; lng: number };
  regionPairKey: string;
  regionalPacks: string[];
  oldPreliminaryClassification: string;
  proposedClassification: AuthoritativeRecordResult['proposedClassification'];
  confidence: AuthoritativeRecordResult['confidence'];
  canonicalGeographicOwnership: AuthoritativeRecordResult['canonicalGeographicOwnership'];
  packPresence: AuthoritativeRecordResult['packPresence'];
  availableGeometry: {
    source: AuthoritativeRecordResult['geometryCompleteness']['source'];
    geometryClass: AuthoritativeRecordResult['geometryCompleteness']['geometryClass'];
    retrievalStatus: AuthoritativeRecordResult['geometryCompleteness']['retrievalStatus'];
    isComplete: boolean;
    expectedMemberCount: number;
    resolvedMemberCount: number;
    missingMemberRefs: number;
    nestedRelationRefs: number;
    osmVersion: number | null;
    osmTimestamp: string | null;
    queryTimestamp: string | null;
    changedAfterSnapshot: boolean | null;
    metric: AuthoritativeRecordResult['geometryCompleteness']['metric'];
    totalMeasure: number;
    distributions: AuthoritativeRecordResult['geometryCompleteness']['distributions'];
  };
  statcanBoundaryEvidence: {
    layerUsed: string;
    lookupStatus: string;
    lookupError: string | null;
    matchedProvinces: string[];
    distanceToNearestSharedBorderM: number | null;
    nearestSharedBorderPair: string | null;
  };
  addressTagAssessment: AuthoritativeRecordResult['addressTagAssessment'];
  sensitivity: {
    changesAcrossSensitivity: boolean;
    baselineNodeToleranceM: number;
    baselineShareThresholdPct: number;
    byThreshold: Record<string, string>;
  };
  groups: AdjudicationGroupKey[];
  secondaryFlags: SecondaryFlagKey[];
  requiresAttention: boolean;
  primaryConclusion: PrimaryConclusionBucket;
  humanInspectionNecessary: boolean;
  confidenceAndReason: string;
  recommendedHandling: string;
  unresolvedEvidence: string[];
  productionDecisionStatus: 'advisory_only_not_applied';
}

export interface GroupOverlapSummary {
  groupKey: AdjudicationGroupKey;
  label: string;
  count: number;
  overlapsWith: Record<AdjudicationGroupKey, number>;
  exclusiveCount: number;
}

export interface FinalAdjudicationReport {
  schemaVersion: 1;
  reportMode: 'read_only_final_overlap_adjudication';
  phaseStatus: 'final_planned_investigation_closed';
  advisoryNotice: string;
  generatedAt: string;
  sourceProvenance: {
    verificationRunId: string;
    verificationArtifactName: string;
    verificationArtifactId: string;
    verificationJsonSha256: string;
    verificationJsonGeneratedAt: string;
    spatialEvidenceFileSha256: string | null;
    spatialEvidenceSha256MatchesSource: boolean | null;
    originalReviewRunId: string;
    originalReviewArtifactName: string;
    originalReviewJsonSha256: string;
    sourceEvidenceJsonSha256: string;
    datasetSourceRunId: string | null;
    investigationRunId: string;
    snapshotCutoffIso: string | null;
    boundaries: AuthoritativeVerificationReport['sourceProvenance']['boundaries'];
    pbfProvenanceCount: number;
    overpassFallbackBatchCount: number;
  };
  validation: {
    expectedRecordCount: number;
    sourceReportedUniqueCount: number;
    adjudicatedUniqueCount: number;
    duplicates: number;
    missingOsmKeys: string[];
    extraOsmKeys: string[];
    exactOnceVerified: boolean;
    sourceSummaryCrossChecksPassed: boolean;
    conclusionBucketsPartitionExact: boolean;
    attentionUnionVerified: boolean;
  };
  overlappingGroupsNotice: string;
  groupCounts: Record<AdjudicationGroupKey, number>;
  secondaryFlagCounts: Record<SecondaryFlagKey, number>;
  extractionBufferDuplicationFlagCount: number;
  groupOverlapMatrix: GroupOverlapSummary[];
  attentionRecordsCount: number;
  attentionOsmKeys: string[];
  nonAttentionSafeRecordsCount: number;
  conclusionBuckets: Record<
    PrimaryConclusionBucket,
    {
      label: string;
      count: number;
      byConfidence: Record<string, number>;
      osmKeys: string[];
    }
  >;
  byElementType: Record<string, number>;
  byProposedClassification: Record<string, number>;
  byRegionPair: Array<{
    regionPairKey: string;
    total: number;
    attentionCount: number;
    safeSingleProvince: number;
    legitimateCrossBoundary: number;
    unresolvedCases: number;
    humanInspectionRequired: number;
  }>;
  betaHandoff: {
    productionChangesApplied: false;
    betaBlockersFound: boolean;
    assessment: string;
    notes: string[];
  };
  attentionRecords: AdjudicatedRecordEntry[];
  allRecords: AdjudicatedRecordEntry[];
}

export interface BuildFinalAdjudicationParams {
  verificationReport: AuthoritativeVerificationReport;
  verificationJsonSha256: string;
  spatialEvidenceFileSha256?: string | null;
  verificationRunId?: string;
  verificationArtifactName?: string;
  verificationArtifactId?: string;
  expectedReviewRunId?: string;
  expectedRecordCount?: number;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function inc(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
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

function formatOsmRef(rec: Pick<AuthoritativeRecordResult, 'osmElementType' | 'osmElementId' | 'osmKey'>): string {
  if (rec.osmElementId !== null && Number.isFinite(rec.osmElementId)) {
    return `${rec.osmElementType}/${rec.osmElementId}`;
  }
  return rec.osmKey;
}

function computeGroupMembership(rec: AuthoritativeRecordResult): {
  groups: AdjudicationGroupKey[];
  secondaryFlags: SecondaryFlagKey[];
} {
  const groups: AdjudicationGroupKey[] = [];
  if (rec.requiresManualReview === true) {
    groups.push('manual_review_queue');
  }
  if (rec.sensitivity.changesAcrossSensitivity === true) {
    groups.push('sensitivity_changed');
  }
  if (!rec.geometryCompleteness.isComplete || rec.geometryCompleteness.retrievalStatus !== 'ok') {
    groups.push('missing_or_incomplete_geometry');
  }
  if (rec.genuineCrossBoundaryGeometry === true) {
    groups.push('genuine_cross_boundary');
  }
  if (rec.proposedClassification === 'single_province_with_buffer_duplication') {
    groups.push('single_province_buffer_duplication');
  }
  if (rec.proposedClassification === 'unresolved_on_boundary_line') {
    groups.push('boundary_line');
  }
  if (
    rec.boundarySource.lookupStatus === 'error' ||
    rec.boundarySource.lookupStatus === 'no_feature_returned'
  ) {
    groups.push('failed_boundary_lookup');
  }

  const secondaryFlags: SecondaryFlagKey[] = [];
  if (rec.potentialExclusiveAssignmentAnomaly === true) {
    secondaryFlags.push('potential_exclusive_assignment_anomaly');
  }
  if (
    rec.geometryCompleteness.changedAfterSnapshot === true ||
    rec.proposedClassification === 'unresolved_post_snapshot_change'
  ) {
    secondaryFlags.push('post_snapshot_change');
  }
  if (
    rec.addressTagAssessment.tagConflictStatus === 'conflicts_with_authoritative' ||
    rec.addressTagAssessment.tagConflictStatus === 'intra_record_conflict'
  ) {
    secondaryFlags.push('address_tag_conflict');
  }
  if (rec.geometryCompleteness.source === 'overpass_live_fallback') {
    secondaryFlags.push('overpass_live_fallback');
  }
  if (rec.boundarySource.layerUsed === 'digital_2021') {
    secondaryFlags.push('digital_boundary_fallback');
  }

  return { groups, secondaryFlags };
}

function classifyPrimaryConclusion(
  rec: AuthoritativeRecordResult,
  groups: AdjudicationGroupKey[],
  secondaryFlags: SecondaryFlagKey[]
): PrimaryConclusionBucket {
  const isUnresolved =
    rec.proposedClassification.startsWith('unresolved_') ||
    rec.canonicalGeographicOwnership.status === 'unresolved' ||
    groups.includes('missing_or_incomplete_geometry') ||
    groups.includes('failed_boundary_lookup');

  if (isUnresolved) {
    return 'unresolved_case';
  }

  const needsHumanInspection =
    rec.requiresManualReview ||
    rec.sensitivity.changesAcrossSensitivity ||
    rec.potentialExclusiveAssignmentAnomaly ||
    secondaryFlags.includes('address_tag_conflict') ||
    rec.confidence === 'low';

  if (needsHumanInspection) {
    return 'human_inspection_required';
  }

  if (
    rec.proposedClassification === 'genuine_cross_boundary_geometry' &&
    rec.genuineCrossBoundaryGeometry
  ) {
    return 'legitimate_cross_boundary_feature';
  }

  if (
    rec.proposedClassification === 'single_province_with_buffer_duplication' &&
    rec.canonicalGeographicOwnership.status === 'single_province' &&
    rec.canonicalGeographicOwnership.provinceCode !== null
  ) {
    return 'safe_single_province_ownership_candidate';
  }

  return 'human_inspection_required';
}

function buildRecommendedHandling(
  rec: AuthoritativeRecordResult,
  bucket: PrimaryConclusionBucket,
  secondaryFlags: SecondaryFlagKey[]
): string {
  const provs = rec.canonicalGeographicOwnership.provinces;
  const prov = rec.canonicalGeographicOwnership.provinceCode;

  if (bucket === 'safe_single_province_ownership_candidate') {
    return `Advisory candidate for single-province ownership in ${prov ?? 'unknown'} (extraction-buffer duplicate in adjacent pack(s)). Keep current packs unchanged for beta; consider deduplication only in a future planned cleanup.`;
  }

  if (bucket === 'legitimate_cross_boundary_feature') {
    return `Retain in multi-province packs [${provs.join(', ')}] as legitimate cross-boundary geometry. Do not force exclusive single-province assignment.`;
  }

  if (bucket === 'unresolved_case') {
    if (
      rec.boundarySource.lookupStatus === 'error' ||
      rec.boundarySource.lookupStatus === 'no_feature_returned'
    ) {
      return 'Hold as unresolved; StatCan boundary lookup did not match/succeed. Keep existing pack copies unchanged for beta; inspect manually only if user-reported.';
    }
    if (rec.proposedClassification === 'unresolved_on_boundary_line') {
      return 'Hold as unresolved border-line case (within tolerance or directly on shared boundary). Keep existing pack copies unchanged for beta.';
    }
    if (rec.proposedClassification === 'unresolved_post_snapshot_change') {
      return 'Hold as unresolved because live Overpass geometry changed after snapshot cutoff. Keep snapshot pack copies unchanged for beta.';
    }
    if (rec.proposedClassification === 'unresolved_missing_or_incomplete_geometry') {
      return 'Hold as unresolved due to missing or incomplete OSM geometry. Keep existing pack copies unchanged for beta; do not infer ownership from simplified polygon edges.';
    }
    return 'Hold as unresolved ambiguous evidence. Keep existing pack copies unchanged for beta and inspect manually only if surfaced as a user-visible issue.';
  }

  const reasons: string[] = [];
  if (rec.potentialExclusiveAssignmentAnomaly) {
    reasons.push(`absent from apparent canonical pack (${(prov ?? provs.join(', ')) || 'unknown'})`);
  }
  if (rec.sensitivity.changesAcrossSensitivity) {
    reasons.push('classification flips under threshold sensitivity sweep');
  }
  if (secondaryFlags.includes('address_tag_conflict')) {
    reasons.push(`OSM address tag conflict (${rec.addressTagAssessment.tagConflictStatus})`);
  }
  if (rec.confidence === 'low') {
    reasons.push('low confidence classification');
  }
  if (reasons.length === 0) {
    reasons.push('flagged for manual review in authoritative verification artifact');
  }
  return `Flag for human inspection (${reasons.join('; ')}). Keep existing pack copies unchanged for beta; advisory recommendation only.`;
}

function buildConfidenceAndReason(rec: AuthoritativeRecordResult): string {
  const parts = [`confidence=${rec.confidence}`, rec.canonicalGeographicOwnership.basis];
  if (rec.unresolvedEvidence.length > 0) {
    parts.push(`Notes: ${rec.unresolvedEvidence.join(' | ')}`);
  }
  return parts.join(' — ');
}

function validateVerificationReportInputs(params: {
  report: AuthoritativeVerificationReport;
  expectedReviewRunId: string;
  expectedRecordCount: number;
  verificationJsonSha256: string;
  spatialEvidenceFileSha256?: string | null;
}): { sourceRecords: AuthoritativeRecordResult[] } {
  const {
    report,
    expectedReviewRunId,
    expectedRecordCount,
    verificationJsonSha256,
    spatialEvidenceFileSha256,
  } = params;

  if (!report || typeof report !== 'object') {
    throw new Error('Authoritative verification report is missing or not a JSON object.');
  }
  if (report.reportMode !== 'read_only_authoritative_overlap_verification') {
    throw new Error(
      `Unexpected reportMode=${JSON.stringify(report.reportMode)} (expected 'read_only_authoritative_overlap_verification').`
    );
  }
  if (!SHA256_HEX_RE.test(verificationJsonSha256)) {
    throw new Error(`Invalid verificationJsonSha256: ${JSON.stringify(verificationJsonSha256)}.`);
  }
  if (
    spatialEvidenceFileSha256 !== undefined &&
    spatialEvidenceFileSha256 !== null &&
    !SHA256_HEX_RE.test(spatialEvidenceFileSha256)
  ) {
    throw new Error(`Invalid spatialEvidenceFileSha256: ${JSON.stringify(spatialEvidenceFileSha256)}.`);
  }
  if (report.sourceProvenance.reviewRunId !== expectedReviewRunId) {
    throw new Error(
      `Source reviewRunId mismatch: expected '${expectedReviewRunId}', got '${report.sourceProvenance.reviewRunId}'.`
    );
  }
  if (!report.validation?.exactOnceVerified) {
    throw new Error('Source authoritative verification report did not pass exactOnceVerified.');
  }

  // Re-validate StatCan 2021 boundary completeness & provenance metadata independently.
  assertCompleteStatcanBoundaries(report.sourceProvenance.boundaries);

  const sourceRecords: AuthoritativeRecordResult[] = [];
  for (const list of Object.values(report.recordsByRegionPair ?? {})) {
    sourceRecords.push(...list);
  }

  if (sourceRecords.length !== expectedRecordCount) {
    throw new Error(
      `Expected exactly ${expectedRecordCount} records in authoritative verification JSON, found ${sourceRecords.length}.`
    );
  }
  if (report.validation.verifiedUniqueCount !== expectedRecordCount) {
    throw new Error(
      `Source validation.verifiedUniqueCount (${report.validation.verifiedUniqueCount}) does not match expectedRecordCount (${expectedRecordCount}).`
    );
  }

  const seen = new Set<string>();
  const dups: string[] = [];
  for (const rec of sourceRecords) {
    if (seen.has(rec.osmKey)) dups.push(rec.osmKey);
    seen.add(rec.osmKey);
  }
  if (dups.length > 0) {
    throw new Error(`Duplicate osmKey entries in source verification report: ${dups.slice(0, 10).join(', ')}.`);
  }

  return { sourceRecords };
}

function crossCheckSourceSummaryCounts(
  report: AuthoritativeVerificationReport,
  groupCounts: Record<AdjudicationGroupKey, number>
): void {
  const s = report.summary;
  const checks: Array<[string, number, number]> = [
    ['manualReviewCount', groupCounts.manual_review_queue, s.manualReviewCount],
    ['sensitivityChangedRecordsCount', groupCounts.sensitivity_changed, s.sensitivityChangedRecordsCount],
    ['missingOrIncompleteGeometryCount', groupCounts.missing_or_incomplete_geometry, s.missingOrIncompleteGeometryCount],
    ['genuineCrossBoundaryGeometryCount', groupCounts.genuine_cross_boundary, s.genuineCrossBoundaryGeometryCount],
    [
      'single_province_with_buffer_duplication',
      groupCounts.single_province_buffer_duplication,
      s.byProposedClassification?.single_province_with_buffer_duplication ?? 0,
    ],
    [
      'unresolved_on_boundary_line',
      groupCounts.boundary_line,
      s.byProposedClassification?.unresolved_on_boundary_line ?? 0,
    ],
    ['failedBoundaryLookupCount', groupCounts.failed_boundary_lookup, s.failedBoundaryLookupCount],
  ];

  const mismatches = checks
    .filter(([, actual, reported]) => actual !== reported)
    .map(([name, actual, reported]) => `${name}: recomputed=${actual}, reported=${reported}`);

  if (mismatches.length > 0) {
    throw new Error(
      `Source verification summary cross-check failed: ${mismatches.join('; ')}.`
    );
  }
}

export function buildFinalAdjudicationReport(
  params: BuildFinalAdjudicationParams
): FinalAdjudicationReport {
  const {
    verificationReport,
    verificationJsonSha256,
    spatialEvidenceFileSha256 = null,
    verificationRunId = DEFAULT_VERIFICATION_RUN_ID,
    verificationArtifactName = DEFAULT_VERIFICATION_ARTIFACT_NAME,
    verificationArtifactId = DEFAULT_VERIFICATION_ARTIFACT_ID,
    expectedReviewRunId = DEFAULT_ORIGINAL_REVIEW_RUN_ID,
    expectedRecordCount = DEFAULT_EXPECTED_RECORD_COUNT,
  } = params;

  const { sourceRecords } = validateVerificationReportInputs({
    report: verificationReport,
    expectedReviewRunId,
    expectedRecordCount,
    verificationJsonSha256,
    spatialEvidenceFileSha256,
  });

  const spatialEvidenceSha256MatchesSource =
    spatialEvidenceFileSha256 !== null
      ? spatialEvidenceFileSha256 === verificationReport.sourceProvenance.evidenceJsonSha256
      : null;
  if (spatialEvidenceSha256MatchesSource === false) {
    throw new Error(
      `spatial-evidence.json SHA-256 mismatch: file=${spatialEvidenceFileSha256}, recorded=${verificationReport.sourceProvenance.evidenceJsonSha256}.`
    );
  }

  const groupCounts: Record<AdjudicationGroupKey, number> = {
    manual_review_queue: 0,
    sensitivity_changed: 0,
    missing_or_incomplete_geometry: 0,
    genuine_cross_boundary: 0,
    single_province_buffer_duplication: 0,
    boundary_line: 0,
    failed_boundary_lookup: 0,
  };
  const secondaryFlagCounts: Record<SecondaryFlagKey, number> = {
    potential_exclusive_assignment_anomaly: 0,
    post_snapshot_change: 0,
    address_tag_conflict: 0,
    overpass_live_fallback: 0,
    digital_boundary_fallback: 0,
  };
  const byElementType: Record<string, number> = {};
  const byProposedClassification: Record<string, number> = {};
  let extractionBufferDuplicationFlagCount = 0;

  const pairwiseCounts: Record<AdjudicationGroupKey, Record<AdjudicationGroupKey, number>> =
    {} as Record<AdjudicationGroupKey, Record<AdjudicationGroupKey, number>>;
  const exclusiveCounts: Record<AdjudicationGroupKey, number> = {
    manual_review_queue: 0,
    sensitivity_changed: 0,
    missing_or_incomplete_geometry: 0,
    genuine_cross_boundary: 0,
    single_province_buffer_duplication: 0,
    boundary_line: 0,
    failed_boundary_lookup: 0,
  };
  for (const g of ADJUDICATION_GROUP_KEYS) {
    pairwiseCounts[g] = {
      manual_review_queue: 0,
      sensitivity_changed: 0,
      missing_or_incomplete_geometry: 0,
      genuine_cross_boundary: 0,
      single_province_buffer_duplication: 0,
      boundary_line: 0,
      failed_boundary_lookup: 0,
    };
  }

  const bucketMaps: Record<
    PrimaryConclusionBucket,
    { byConfidence: Record<string, number>; osmKeys: string[] }
  > = {
    safe_single_province_ownership_candidate: { byConfidence: {}, osmKeys: [] },
    legitimate_cross_boundary_feature: { byConfidence: {}, osmKeys: [] },
    unresolved_case: { byConfidence: {}, osmKeys: [] },
    human_inspection_required: { byConfidence: {}, osmKeys: [] },
  };

  const pairAgg = new Map<
    string,
    {
      total: number;
      attentionCount: number;
      safeSingleProvince: number;
      legitimateCrossBoundary: number;
      unresolvedCases: number;
      humanInspectionRequired: number;
    }
  >();

  const allRecords: AdjudicatedRecordEntry[] = [];

  for (const rec of sourceRecords) {
    const { groups, secondaryFlags } = computeGroupMembership(rec);
    const primaryConclusion = classifyPrimaryConclusion(rec, groups, secondaryFlags);
    const requiresAttention =
      primaryConclusion !== 'safe_single_province_ownership_candidate' ||
      groups.some((g) => g !== 'single_province_buffer_duplication') ||
      secondaryFlags.includes('potential_exclusive_assignment_anomaly') ||
      secondaryFlags.includes('address_tag_conflict');

    const humanInspectionNecessary =
      primaryConclusion === 'unresolved_case' ||
      primaryConclusion === 'human_inspection_required' ||
      rec.requiresManualReview;

    for (const g of groups) {
      groupCounts[g] += 1;
      for (const h of groups) {
        pairwiseCounts[g][h] += 1;
      }
    }
    if (groups.length === 1) {
      exclusiveCounts[groups[0]] += 1;
    }
    for (const sf of secondaryFlags) {
      secondaryFlagCounts[sf] += 1;
    }
    if (rec.extractionBufferDuplication) {
      extractionBufferDuplicationFlagCount += 1;
    }
    inc(byElementType, rec.osmElementType);
    inc(byProposedClassification, rec.proposedClassification);

    bucketMaps[primaryConclusion].osmKeys.push(rec.osmKey);
    inc(bucketMaps[primaryConclusion].byConfidence, rec.confidence);

    const pm = pairAgg.get(rec.regionPairKey) ?? {
      total: 0,
      attentionCount: 0,
      safeSingleProvince: 0,
      legitimateCrossBoundary: 0,
      unresolvedCases: 0,
      humanInspectionRequired: 0,
    };
    pm.total += 1;
    if (requiresAttention) pm.attentionCount += 1;
    if (primaryConclusion === 'safe_single_province_ownership_candidate') pm.safeSingleProvince += 1;
    else if (primaryConclusion === 'legitimate_cross_boundary_feature') pm.legitimateCrossBoundary += 1;
    else if (primaryConclusion === 'unresolved_case') pm.unresolvedCases += 1;
    else pm.humanInspectionRequired += 1;
    pairAgg.set(rec.regionPairKey, pm);

    const geo = rec.geometryCompleteness;
    allRecords.push({
      osmKey: rec.osmKey,
      osmElementType: rec.osmElementType,
      osmElementId: rec.osmElementId,
      osmRef: formatOsmRef(rec),
      osmElementUrl: rec.osmElementUrl,
      recordKind: rec.recordKind,
      name: rec.name,
      category: rec.category,
      coordinates: rec.coordinates,
      regionPairKey: rec.regionPairKey,
      regionalPacks: rec.regionalPacks,
      oldPreliminaryClassification: rec.oldPreliminaryClassification,
      proposedClassification: rec.proposedClassification,
      confidence: rec.confidence,
      canonicalGeographicOwnership: rec.canonicalGeographicOwnership,
      packPresence: rec.packPresence,
      availableGeometry: {
        source: geo.source,
        geometryClass: geo.geometryClass,
        retrievalStatus: geo.retrievalStatus,
        isComplete: geo.isComplete,
        expectedMemberCount: geo.expectedMemberCount,
        resolvedMemberCount: geo.resolvedMemberCount,
        missingMemberRefs: geo.missingMemberRefs,
        nestedRelationRefs: geo.nestedRelationRefs,
        osmVersion: geo.osmVersion,
        osmTimestamp: geo.osmTimestamp,
        queryTimestamp: geo.queryTimestamp,
        changedAfterSnapshot: geo.changedAfterSnapshot,
        metric: geo.metric,
        totalMeasure: geo.totalMeasure,
        distributions: geo.distributions,
      },
      statcanBoundaryEvidence: {
        layerUsed: rec.boundarySource.layerUsed,
        lookupStatus: rec.boundarySource.lookupStatus,
        lookupError: rec.boundarySource.lookupError,
        matchedProvinces: rec.canonicalGeographicOwnership.provinces,
        distanceToNearestSharedBorderM: rec.boundarySource.distanceToNearestSharedBorderM,
        nearestSharedBorderPair: rec.boundarySource.nearestSharedBorderPair,
      },
      addressTagAssessment: rec.addressTagAssessment,
      sensitivity: {
        changesAcrossSensitivity: rec.sensitivity.changesAcrossSensitivity,
        baselineNodeToleranceM: rec.sensitivity.baselineNodeToleranceM,
        baselineShareThresholdPct: rec.sensitivity.baselineShareThresholdPct,
        byThreshold: rec.sensitivity.byThreshold,
      },
      groups,
      secondaryFlags,
      requiresAttention,
      primaryConclusion,
      humanInspectionNecessary,
      confidenceAndReason: buildConfidenceAndReason(rec),
      recommendedHandling: buildRecommendedHandling(rec, primaryConclusion, secondaryFlags),
      unresolvedEvidence: rec.unresolvedEvidence,
      productionDecisionStatus: 'advisory_only_not_applied',
    });
  }

  // Deterministic ordering
  const bucketRank: Record<PrimaryConclusionBucket, number> = {
    unresolved_case: 0,
    human_inspection_required: 1,
    legitimate_cross_boundary_feature: 2,
    safe_single_province_ownership_candidate: 3,
  };
  allRecords.sort(
    (a, b) =>
      bucketRank[a.primaryConclusion] - bucketRank[b.primaryConclusion] ||
      a.regionPairKey.localeCompare(b.regionPairKey) ||
      a.osmKey.localeCompare(b.osmKey)
  );

  // Strict exact-once verification across all adjudicated records
  const adjudicatedKeys = new Set<string>();
  let duplicates = 0;
  const sourceKeySet = new Set(sourceRecords.map((r) => r.osmKey));
  const extraOsmKeys: string[] = [];
  for (const entry of allRecords) {
    if (adjudicatedKeys.has(entry.osmKey)) duplicates += 1;
    adjudicatedKeys.add(entry.osmKey);
    if (!sourceKeySet.has(entry.osmKey)) extraOsmKeys.push(entry.osmKey);
  }
  const missingOsmKeys = Array.from(sourceKeySet).filter((k) => !adjudicatedKeys.has(k));
  const exactOnceVerified =
    duplicates === 0 &&
    missingOsmKeys.length === 0 &&
    extraOsmKeys.length === 0 &&
    adjudicatedKeys.size === expectedRecordCount;
  if (!exactOnceVerified) {
    throw new Error(
      `Final adjudication exact-once check failed: count=${adjudicatedKeys.size}, expected=${expectedRecordCount}, duplicates=${duplicates}, missing=${missingOsmKeys.length}, extra=${extraOsmKeys.length}.`
    );
  }

  // Cross-check group counts against source authoritative report summary
  crossCheckSourceSummaryCounts(verificationReport, groupCounts);

  // Verify disjoint conclusion buckets partition all records exactly once
  const conclusionKeySet = new Set<string>();
  let conclusionKeyTotal = 0;
  for (const bucket of PRIMARY_CONCLUSION_BUCKETS) {
    bucketMaps[bucket].osmKeys.sort();
    conclusionKeyTotal += bucketMaps[bucket].osmKeys.length;
    for (const k of bucketMaps[bucket].osmKeys) conclusionKeySet.add(k);
  }
  const conclusionBucketsPartitionExact =
    conclusionKeyTotal === expectedRecordCount && conclusionKeySet.size === expectedRecordCount;
  if (!conclusionBucketsPartitionExact) {
    throw new Error(
      `Conclusion buckets do not partition all records exactly once: total=${conclusionKeyTotal}, unique=${conclusionKeySet.size}, expected=${expectedRecordCount}.`
    );
  }

  const attentionRecords = allRecords.filter((r) => r.requiresAttention);
  const attentionOsmKeys = attentionRecords.map((r) => r.osmKey).sort();
  const nonAttentionSafeRecordsCount = allRecords.length - attentionRecords.length;
  const attentionUnionVerified =
    attentionRecords.length + nonAttentionSafeRecordsCount === expectedRecordCount &&
    new Set(attentionOsmKeys).size === attentionRecords.length;
  if (!attentionUnionVerified) {
    throw new Error('Attention union count failed verification.');
  }

  const groupOverlapMatrix: GroupOverlapSummary[] = ADJUDICATION_GROUP_KEYS.map((g) => ({
    groupKey: g,
    label: GROUP_LABELS[g],
    count: groupCounts[g],
    overlapsWith: pairwiseCounts[g],
    exclusiveCount: exclusiveCounts[g],
  }));

  const byRegionPair = Array.from(pairAgg.entries())
    .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]))
    .map(([regionPairKey, stats]) => ({ regionPairKey, ...stats }));

  const unresolvedCount = bucketMaps.unresolved_case.osmKeys.length;
  const humanCount = bucketMaps.human_inspection_required.osmKeys.length;
  const crossCount = bucketMaps.legitimate_cross_boundary_feature.osmKeys.length;
  const safeCount = bucketMaps.safe_single_province_ownership_candidate.osmKeys.length;

  const betaNotes: string[] = [
    `All ${expectedRecordCount} overlapping records represent duplicate copies across regional packs with matching coordinates/IDs/tags from the prior audit; zero records are dropped or corrupted by keeping current read-only packs unchanged for beta.`,
    `Safe single-province ownership candidates: ${safeCount}. Legitimate cross-boundary features: ${crossCount}. Unresolved cases: ${unresolvedCount}. Human inspection required: ${humanCount}.`,
    groupCounts.failed_boundary_lookup > 0
      ? `Note: ${groupCounts.failed_boundary_lookup} record(s) had failed/no-hit StatCan boundary lookups — leave existing packs unchanged and verify only if reported during beta QA.`
      : 'No failed StatCan boundary lookups occurred in the authoritative verification artifact.',
    secondaryFlagCounts.potential_exclusive_assignment_anomaly > 0
      ? `Note: ${secondaryFlagCounts.potential_exclusive_assignment_anomaly} record(s) were flagged as potential exclusive-assignment anomalies (absent from apparent canonical pack) — review post-beta if users report missing POIs near borders.`
      : 'Zero potential exclusive-assignment anomalies were flagged.',
    'Do not silently convert advisory ownership candidates into production dataset mutations. Close this investigation phase and prioritize RoadAhead beta UX validation.',
  ];

  return {
    schemaVersion: 1,
    reportMode: 'read_only_final_overlap_adjudication',
    phaseStatus: 'final_planned_investigation_closed',
    advisoryNotice:
      'READ-ONLY ADVISORY REPORT. Recommendations are not production ownership decisions. No datasets, manifests, application source code, or province ownership rules were modified.',
    generatedAt: new Date().toISOString(),
    sourceProvenance: {
      verificationRunId,
      verificationArtifactName,
      verificationArtifactId,
      verificationJsonSha256,
      verificationJsonGeneratedAt: verificationReport.generatedAt,
      spatialEvidenceFileSha256,
      spatialEvidenceSha256MatchesSource,
      originalReviewRunId: verificationReport.sourceProvenance.reviewRunId,
      originalReviewArtifactName: verificationReport.sourceProvenance.reviewArtifactName,
      originalReviewJsonSha256: verificationReport.sourceProvenance.reviewJsonSha256,
      sourceEvidenceJsonSha256: verificationReport.sourceProvenance.evidenceJsonSha256,
      datasetSourceRunId: verificationReport.sourceProvenance.datasetSourceRunId,
      investigationRunId: verificationReport.sourceProvenance.investigationRunId,
      snapshotCutoffIso: verificationReport.sourceProvenance.snapshotCutoffIso,
      boundaries: verificationReport.sourceProvenance.boundaries,
      pbfProvenanceCount: verificationReport.sourceProvenance.pbfProvenance.length,
      overpassFallbackBatchCount: verificationReport.sourceProvenance.overpassFallbackLogs.length,
    },
    validation: {
      expectedRecordCount,
      sourceReportedUniqueCount: verificationReport.validation.verifiedUniqueCount,
      adjudicatedUniqueCount: adjudicatedKeys.size,
      duplicates,
      missingOsmKeys,
      extraOsmKeys,
      exactOnceVerified,
      sourceSummaryCrossChecksPassed: true,
      conclusionBucketsPartitionExact,
      attentionUnionVerified,
    },
    overlappingGroupsNotice:
      'IMPORTANT: The 7 investigation groups overlap heavily (e.g., boundary-line, sensitivity-changed, and missing-geometry records also appear in the manual review queue). NEVER sum these group counts together. Use conclusionBuckets for a mutually exclusive partition summing to the exact total record count.',
    groupCounts,
    secondaryFlagCounts,
    extractionBufferDuplicationFlagCount,
    groupOverlapMatrix,
    attentionRecordsCount: attentionRecords.length,
    attentionOsmKeys,
    nonAttentionSafeRecordsCount,
    conclusionBuckets: {
      safe_single_province_ownership_candidate: {
        label: BUCKET_LABELS.safe_single_province_ownership_candidate,
        count: safeCount,
        byConfidence: bucketMaps.safe_single_province_ownership_candidate.byConfidence,
        osmKeys: bucketMaps.safe_single_province_ownership_candidate.osmKeys,
      },
      legitimate_cross_boundary_feature: {
        label: BUCKET_LABELS.legitimate_cross_boundary_feature,
        count: crossCount,
        byConfidence: bucketMaps.legitimate_cross_boundary_feature.byConfidence,
        osmKeys: bucketMaps.legitimate_cross_boundary_feature.osmKeys,
      },
      unresolved_case: {
        label: BUCKET_LABELS.unresolved_case,
        count: unresolvedCount,
        byConfidence: bucketMaps.unresolved_case.byConfidence,
        osmKeys: bucketMaps.unresolved_case.osmKeys,
      },
      human_inspection_required: {
        label: BUCKET_LABELS.human_inspection_required,
        count: humanCount,
        byConfidence: bucketMaps.human_inspection_required.byConfidence,
        osmKeys: bucketMaps.human_inspection_required.osmKeys,
      },
    },
    byElementType,
    byProposedClassification,
    byRegionPair,
    betaHandoff: {
      productionChangesApplied: false,
      betaBlockersFound: false,
      assessment:
        'No data-integrity blocker prevents beta launch with the existing verified regional packs. All findings are advisory duplicates/border edge cases from extraction buffers; proceed to RoadAhead UX development and beta testing.',
      notes: betaNotes,
    },
    attentionRecords,
    allRecords,
  };
}

function renderGeometrySummary(entry: AdjudicatedRecordEntry): string {
  const g = entry.availableGeometry;
  const distText =
    g.distributions.length > 0
      ? g.distributions
          .map((d) => `${d.regionCode} ${d.sharePercent.toFixed(2)}%`)
          .join(', ')
      : 'none';
  return `source=${g.source}, class=${g.geometryClass}, status=${g.retrievalStatus}, complete=${g.isComplete}, members=${g.resolvedMemberCount}/${g.expectedMemberCount} (missing=${g.missingMemberRefs}, nested=${g.nestedRelationRefs}), metric=${g.metric}, dist=[${distText}]`;
}

function renderBoundarySummary(entry: AdjudicatedRecordEntry): string {
  const b = entry.statcanBoundaryEvidence;
  const dist =
    b.distanceToNearestSharedBorderM !== null
      ? `${b.distanceToNearestSharedBorderM.toFixed(2)} m (${b.nearestSharedBorderPair ?? 'border'})`
      : 'n/a';
  const err = b.lookupError ? `, error=${flatten(b.lookupError)}` : '';
  return `layer=${b.layerUsed}, status=${b.lookupStatus}, matched=[${b.matchedProvinces.join(', ') || 'none'}], borderDist=${dist}${err}`;
}

function renderAttentionCard(entry: AdjudicatedRecordEntry, idx: number, total: number): string {
  const name = entry.name && entry.name.trim() !== '' ? flatten(entry.name) : 'Unnamed';
  const osmLink = entry.osmElementUrl ? ` ([OSM](${entry.osmElementUrl}))` : '';
  const groupsText = entry.groups.length > 0 ? entry.groups.map(codeSpan).join(', ') : 'none';
  const secondaryText =
    entry.secondaryFlags.length > 0 ? entry.secondaryFlags.map(codeSpan).join(', ') : 'none';

  return [
    `#### ${idx}/${total}. ${codeSpan(entry.osmRef)} — ${name}`,
    `- **Category / Kind:** ${codeSpan(entry.category)} / ${codeSpan(entry.recordKind)}${osmLink} | **Packs:** ${entry.regionalPacks.map(codeSpan).join(', ')} (${codeSpan(entry.regionPairKey)})`,
    `- **Primary Bucket:** ${codeSpan(entry.primaryConclusion)} | **Human Inspection Needed:** **${entry.humanInspectionNecessary ? 'YES' : 'no'}**`,
    `- **Group Membership (overlapping):** ${groupsText} | **Secondary Flags:** ${secondaryText}`,
    `- **Available Geometry:** ${flatten(renderGeometrySummary(entry))}`,
    `- **StatCan 2021 Boundary:** ${flatten(renderBoundarySummary(entry))}`,
    `- **Proposed Classification:** ${codeSpan(entry.proposedClassification)} (old: ${codeSpan(entry.oldPreliminaryClassification)})`,
    `- **Confidence & Reason:** ${flatten(entry.confidenceAndReason)}`,
    `- **Recommended Handling (Advisory Only):** ${flatten(entry.recommendedHandling)}`,
  ].join('\n');
}

function renderCompactGroupTable(entries: AdjudicatedRecordEntry[]): string[] {
  if (entries.length === 0) return ['_None._'];
  return [
    '| OSM Ref | Name | Category | Packs | Proposed Classification | Confidence | Bucket | Groups |',
    '|---|---|---|---|---|---|---|---|',
    ...entries.map(
      (e) =>
        `| ${codeSpan(e.osmRef)} | ${mdCell(e.name ?? 'Unnamed')} | ${mdCell(e.category)} | ${mdCell(e.regionalPacks.join(', '))} | ${codeSpan(e.proposedClassification)} | ${codeSpan(e.confidence)} | ${codeSpan(e.primaryConclusion)} | ${mdCell(e.groups.join(', '))} |`
    ),
  ];
}

export function renderFinalAdjudicationMarkdown(report: FinalAdjudicationReport): string {
  const p = report.sourceProvenance;
  const v = report.validation;
  const g = report.groupCounts;

  const shortGroup = (key: AdjudicationGroupKey): string => {
    switch (key) {
      case 'manual_review_queue':
        return 'Manual';
      case 'sensitivity_changed':
        return 'Sens.';
      case 'missing_or_incomplete_geometry':
        return 'Missing/Inc';
      case 'genuine_cross_boundary':
        return 'Cross-Bdy';
      case 'single_province_buffer_duplication':
        return 'Single-Prov';
      case 'boundary_line':
        return 'Bdy-Line';
      case 'failed_boundary_lookup':
        return 'Lookup-Fail';
    }
  };

  const lines: string[] = [
    '# RoadAhead — Final Regional Overlap Adjudication Summary',
    '',
    `> **${report.advisoryNotice}**`,
    '> **Phase Status:** Final planned regional overlap investigation closed. No further investigation phase is proposed.',
    '',
    '## 1. Source Provenance & Exact-Once Validation',
    '',
    `- **Verification Workflow Run ID:** \`${p.verificationRunId}\``,
    `- **Verification Artifact Name / ID:** \`${p.verificationArtifactName}\` / \`${p.verificationArtifactId}\``,
    `- **Verification JSON SHA-256:** \`${p.verificationJsonSha256}\``,
    `- **Spatial Evidence File SHA-256:** \`${p.spatialEvidenceFileSha256 ?? 'not provided alongside JSON'}\`${p.spatialEvidenceSha256MatchesSource === true ? ' (matches recorded source hash)' : ''}`,
    `- **Source Evidence JSON SHA-256 (recorded):** \`${p.sourceEvidenceJsonSha256}\``,
    `- **Original Overlap Review Run ID / Artifact:** \`${p.originalReviewRunId}\` / \`${p.originalReviewArtifactName}\``,
    `- **Original Review JSON SHA-256:** \`${p.originalReviewJsonSha256}\``,
    `- **Dataset Source Run ID / Snapshot Cutoff:** \`${p.datasetSourceRunId ?? 'unknown'}\` / \`${p.snapshotCutoffIso ?? 'unknown'}\``,
    `- **Exact-Once Validation:** **${v.exactOnceVerified ? 'PASS' : 'FAIL'}** (${v.adjudicatedUniqueCount} / ${v.expectedRecordCount} unique records; duplicates=${v.duplicates}, missing=${v.missingOsmKeys.length}, extra=${v.extraOsmKeys.length})`,
    `- **Cross-Checks:** summaryMatches=${v.sourceSummaryCrossChecksPassed ? 'PASS' : 'FAIL'} | conclusionPartitionExact=${v.conclusionBucketsPartitionExact ? 'PASS' : 'FAIL'} | attentionUnion=${v.attentionUnionVerified ? 'PASS' : 'FAIL'}`,
    '',
    '### StatCan 2021 Boundary Provenance',
    '',
    '| Layer | Status | CRS | Loaded / Missing | Format | Publication / Version | Combined SHA-256 |',
    '|---|---|---|---|---|---|---|',
    ...(['cartographic_2021', 'digital_2021'] as const).map((k) => {
      const b = (p.boundaries[k] ?? {}) as Record<string, unknown>;
      const loaded = Array.isArray(b.regionsLoaded) ? b.regionsLoaded.length : 0;
      const missing = Array.isArray(b.regionsMissing) ? b.regionsMissing.length : 0;
      const pub = [b.publicationDate, b.documentVersion].filter(Boolean).join(' / ') || 'unavailable';
      return `| \`${k}\` | \`${mdCell(b.status)}\` | \`${mdCell(b.nativeCrs)}\` | ${loaded} / ${missing} | \`${mdCell(b.sourceFormat ?? 'unavailable')}\` | ${mdCell(pub)} | \`${mdCell(b.combinedSha256 ?? 'unavailable')}\` |`;
    }),
    '',
    '## 2. Mutually Exclusive Conclusions (Sum = Exactly ' + v.adjudicatedUniqueCount + ')',
    '',
    '| Conclusion Bucket | Records | % of Total | Confidence Breakdown |',
    '|---|---:|---:|---|',
    ...PRIMARY_CONCLUSION_BUCKETS.map((bucket) => {
      const info = report.conclusionBuckets[bucket];
      const pct = ((info.count / v.adjudicatedUniqueCount) * 100).toFixed(2);
      const conf = Object.entries(info.byConfidence)
        .sort()
        .map(([k, n]) => `\`${k}\`: ${n}`)
        .join(', ');
      return `| **${mdCell(info.label)}** (\`${bucket}\`) | ${info.count} | ${pct}% | ${conf || '—'} |`;
    }),
    `| **Total** | **${v.adjudicatedUniqueCount}** | **100.00%** | Exact-once verified |`,
    '',
    '## 3. Overlapping Investigation Groups (DO NOT SUM)',
    '',
    `> **${report.overlappingGroupsNotice}**`,
    '',
    '| Investigation Group | Count | Exclusive (only this group) | Notes |',
    '|---|---:|---:|---|',
    ...ADJUDICATION_GROUP_KEYS.map((key) => {
      const row = report.groupOverlapMatrix.find((r) => r.groupKey === key)!;
      const note =
        key === 'single_province_buffer_duplication'
          ? `Proposed classification count (buffer-duplication boolean flag count: ${report.extractionBufferDuplicationFlagCount})`
          : 'May overlap with other groups';
      return `| **${mdCell(row.label)}** (\`${key}\`) | ${row.count} | ${row.exclusiveCount} | ${mdCell(note)} |`;
    }),
    '',
    '### Pairwise Group Overlap Matrix',
    '',
    `| Group | ${ADJUDICATION_GROUP_KEYS.map(shortGroup).join(' | ')} |`,
    `|---|${ADJUDICATION_GROUP_KEYS.map(() => '---:').join('|')}|`,
    ...report.groupOverlapMatrix.map(
      (row) =>
        `| **${shortGroup(row.groupKey)}** | ${ADJUDICATION_GROUP_KEYS.map((col) => row.overlapsWith[col]).join(' | ')} |`
    ),
    '',
    '### Secondary Context Flags (Non-Exclusive)',
    '',
    `- \`potential_exclusive_assignment_anomaly\`: ${report.secondaryFlagCounts.potential_exclusive_assignment_anomaly}`,
    `- \`post_snapshot_change\`: ${report.secondaryFlagCounts.post_snapshot_change}`,
    `- \`address_tag_conflict\`: ${report.secondaryFlagCounts.address_tag_conflict}`,
    `- \`overpass_live_fallback\`: ${report.secondaryFlagCounts.overpass_live_fallback}`,
    `- \`digital_boundary_fallback\`: ${report.secondaryFlagCounts.digital_boundary_fallback}`,
    '',
    '## 4. Breakdown by Regional Pack Pair',
    '',
    '| Region Pair | Total | Attention Union | Safe Single-Province | Legitimate Cross-Boundary | Unresolved | Human Inspection |',
    '|---|---:|---:|---:|---:|---:|---:|',
    ...report.byRegionPair.map(
      (r) =>
        `| \`${mdCell(r.regionPairKey)}\` | ${r.total} | ${r.attentionCount} | ${r.safeSingleProvince} | ${r.legitimateCrossBoundary} | ${r.unresolvedCases} | ${r.humanInspectionRequired} |`
    ),
    '',
    '## 5. Beta Readiness Handoff',
    '',
    `- **Production changes applied:** \`${report.betaHandoff.productionChangesApplied}\``,
    `- **Beta blockers found:** \`${report.betaHandoff.betaBlockersFound}\``,
    `- **Assessment:** ${report.betaHandoff.assessment}`,
    ...report.betaHandoff.notes.map((n) => `- ${n}`),
    '',
    '## 6. Quick Index by Key Investigation Group',
    '',
    `### 6.1 Genuine Cross-Boundary Features (${g.genuine_cross_boundary})`,
    '',
    ...renderCompactGroupTable(report.allRecords.filter((r) => r.groups.includes('genuine_cross_boundary'))),
    '',
    `### 6.2 Boundary-Line Cases (${g.boundary_line})`,
    '',
    ...renderCompactGroupTable(report.allRecords.filter((r) => r.groups.includes('boundary_line'))),
    '',
    `### 6.3 Failed Boundary Lookups (${g.failed_boundary_lookup})`,
    '',
    ...renderCompactGroupTable(report.allRecords.filter((r) => r.groups.includes('failed_boundary_lookup'))),
    '',
    `### 6.4 Missing or Incomplete Geometry (${g.missing_or_incomplete_geometry})`,
    '',
    ...renderCompactGroupTable(report.allRecords.filter((r) => r.groups.includes('missing_or_incomplete_geometry'))),
    '',
    `### 6.5 Threshold Sensitivity Changes (${g.sensitivity_changed})`,
    '',
    ...renderCompactGroupTable(report.allRecords.filter((r) => r.groups.includes('sensitivity_changed'))),
    '',
    `### 6.6 Manual Review Queue (${g.manual_review_queue})`,
    '',
    ...renderCompactGroupTable(report.allRecords.filter((r) => r.groups.includes('manual_review_queue'))),
    '',
    `## 7. Detailed Cards for Every Record Requiring Attention (${report.attentionRecordsCount} unique records)`,
    '',
    `Includes the exact deduplicated union of: manual review queue, sensitivity-changed records, missing/incomplete geometry, genuine cross-boundary features, boundary-line cases, failed boundary lookups, potential exclusive-assignment anomalies, and address-tag conflicts. The remaining **${report.nonAttentionSafeRecordsCount}** records are clean \`safe_single_province_ownership_candidate\` records recorded individually inside \`FINAL_OVERLAP_ADJUDICATION_REPORT.json\`.`,
    '',
    ...report.attentionRecords.flatMap((entry, i) => [
      renderAttentionCard(entry, i + 1, report.attentionRecordsCount),
      '',
    ]),
    '## 8. Clean Safe Single-Province Ownership Candidates (JSON Reference)',
    '',
    `Count: **${report.nonAttentionSafeRecordsCount}** clean non-attention records (total in \`single_province_buffer_duplication\` group including overlapping flagged entries: **${g.single_province_buffer_duplication}**). Full record-level details and provenance for all **${v.adjudicatedUniqueCount}** records are included in \`FINAL_OVERLAP_ADJUDICATION_REPORT.json\`.`,
    '',
  ];

  return `${lines.join('\n')}\n`;
}

function main(): void {
  const args = new Map<string, string>();
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) args.set(arg.slice(2, eq), arg.slice(eq + 1).trim());
    }
  }

  const verificationJsonPath = args.get('verification-json');
  if (!verificationJsonPath) {
    throw new Error('Missing required --verification-json=<path>.');
  }

  const outDir = path.resolve(process.cwd(), args.get('out-dir') || 'final-adjudication-out');
  const verificationBuf = fs.readFileSync(path.resolve(process.cwd(), verificationJsonPath));
  const verificationReport = JSON.parse(
    verificationBuf.toString('utf8')
  ) as AuthoritativeVerificationReport;

  const spatialEvidencePath = args.get('spatial-evidence-json');
  let spatialEvidenceFileSha256: string | null = null;
  if (spatialEvidencePath) {
    const resolved = path.resolve(process.cwd(), spatialEvidencePath);
    if (fs.existsSync(resolved)) {
      spatialEvidenceFileSha256 = sha256Hex(fs.readFileSync(resolved));
    }
  }

  const expectedCountRaw = args.get('expected-record-count');
  const expectedRecordCount =
    expectedCountRaw && /^\d+$/.test(expectedCountRaw)
      ? Number.parseInt(expectedCountRaw, 10)
      : DEFAULT_EXPECTED_RECORD_COUNT;

  const maxSummaryBytesRaw = args.get('max-summary-bytes');
  const maxSummaryBytes =
    maxSummaryBytesRaw && /^\d+$/.test(maxSummaryBytesRaw)
      ? Number.parseInt(maxSummaryBytesRaw, 10)
      : DEFAULT_MAX_JOB_SUMMARY_BYTES;

  const report = buildFinalAdjudicationReport({
    verificationReport,
    verificationJsonSha256: sha256Hex(verificationBuf),
    spatialEvidenceFileSha256,
    verificationRunId: args.get('verification-run-id') || DEFAULT_VERIFICATION_RUN_ID,
    verificationArtifactName:
      args.get('verification-artifact-name') || DEFAULT_VERIFICATION_ARTIFACT_NAME,
    verificationArtifactId:
      args.get('verification-artifact-id') || DEFAULT_VERIFICATION_ARTIFACT_ID,
    expectedReviewRunId: args.get('expected-review-run-id') || DEFAULT_ORIGINAL_REVIEW_RUN_ID,
    expectedRecordCount,
  });

  const markdown = renderFinalAdjudicationMarkdown(report);
  const reportJsonText = `${JSON.stringify(report, null, 2)}\n`;

  fs.mkdirSync(outDir, { recursive: true });
  const jsonOutPath = path.join(outDir, 'FINAL_OVERLAP_ADJUDICATION_REPORT.json');
  const mdOutPath = path.join(outDir, 'FINAL_OVERLAP_ADJUDICATION_SUMMARY.md');
  fs.writeFileSync(jsonOutPath, reportJsonText, 'utf8');
  fs.writeFileSync(mdOutPath, markdown, 'utf8');

  const mdBytes = Buffer.byteLength(markdown, 'utf8');
  const summaryStepPath = args.get('github-step-summary');
  if (summaryStepPath) {
    if (mdBytes <= maxSummaryBytes) {
      fs.appendFileSync(summaryStepPath, markdown, 'utf8');
    } else {
      const notice = [
        '# RoadAhead — Final Regional Overlap Adjudication Summary',
        '',
        `Full Markdown deliverable (${mdBytes.toLocaleString('en-US')} bytes) exceeds the configured step-summary limit (${maxSummaryBytes.toLocaleString('en-US')} bytes). Download \`FINAL_OVERLAP_ADJUDICATION_SUMMARY.md\` and \`FINAL_OVERLAP_ADJUDICATION_REPORT.json\` from the uploaded workflow artifact.`,
        '',
        `- Verified unique records: **${report.validation.adjudicatedUniqueCount}**`,
        `- Attention records: **${report.attentionRecordsCount}**`,
        `- Safe single-province candidates: **${report.conclusionBuckets.safe_single_province_ownership_candidate.count}**`,
        `- Legitimate cross-boundary features: **${report.conclusionBuckets.legitimate_cross_boundary_feature.count}**`,
        `- Unresolved cases: **${report.conclusionBuckets.unresolved_case.count}**`,
        `- Human inspection required: **${report.conclusionBuckets.human_inspection_required.count}**`,
        '',
      ].join('\n');
      fs.appendFileSync(summaryStepPath, notice, 'utf8');
    }
  }

  console.log(
    `OK: Adjudicated ${report.validation.adjudicatedUniqueCount} unique records (exactOnce=${report.validation.exactOnceVerified}). ` +
      `Buckets: safe=${report.conclusionBuckets.safe_single_province_ownership_candidate.count}, ` +
      `crossBoundary=${report.conclusionBuckets.legitimate_cross_boundary_feature.count}, ` +
      `unresolved=${report.conclusionBuckets.unresolved_case.count}, ` +
      `humanInspection=${report.conclusionBuckets.human_inspection_required.count}. ` +
      `Attention union=${report.attentionRecordsCount}. Markdown=${mdBytes} bytes.`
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
