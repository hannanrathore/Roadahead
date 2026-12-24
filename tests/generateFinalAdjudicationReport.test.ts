import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFinalAdjudicationReport,
  renderFinalAdjudicationMarkdown,
} from '../scripts/generateFinalAdjudicationReport.ts';
import type {
  AuthoritativeRecordResult,
  AuthoritativeVerificationReport,
} from '../scripts/verifyOverlapsAuthoritative.ts';

const ALL_13_REGIONS = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'];
const VALID_SHA_A = 'a'.repeat(64);
const VALID_SHA_B = 'b'.repeat(64);
const VALID_SHA_VER = 'c'.repeat(64);
const VALID_SHA_EV = 'd'.repeat(64);

function makeRecord(overrides: Partial<AuthoritativeRecordResult>): AuthoritativeRecordResult {
  return {
    osmKey: 'location:node/1',
    osmElementType: 'node',
    osmElementId: 1,
    osmElementUrl: 'https://www.openstreetmap.org/node/1',
    recordKind: 'location',
    name: 'Test Feature',
    category: 'rest_area',
    coordinates: { lat: 45.0, lng: -74.5 },
    regionPairKey: 'ON-QC',
    regionalPacks: ['ON', 'QC'],
    oldPreliminaryClassification: 'border_straddle_shared_edge',
    simplifiedPolygonNote: 'Diagnostic only',
    proposedClassification: 'single_province_with_buffer_duplication',
    confidence: 'high',
    canonicalGeographicOwnership: {
      provinceCode: 'ON',
      provinces: ['ON'],
      status: 'single_province',
      basis: 'Authoritative StatCan 2021 point-in-polygon places node in ON.',
    },
    packPresence: [
      { regionCode: 'ON', presentInPack: true, role: 'canonical_owner_pack' },
      { regionCode: 'QC', presentInPack: true, role: 'extraction_buffer_duplication' },
    ],
    extractionBufferDuplication: true,
    potentialExclusiveAssignmentAnomaly: false,
    genuineCrossBoundaryGeometry: false,
    addressTagAssessment: {
      addrProvinceRaw: null,
      addrProvinceNormalized: null,
      addrStateRaw: null,
      addrStateNormalized: null,
      tagConflictStatus: 'no_address_tags',
      note: 'No normalized address tags.',
    },
    geometryCompleteness: {
      source: 'review_json_node_point',
      retrievalStatus: 'ok',
      geometryClass: 'point',
      isComplete: true,
      expectedMemberCount: 1,
      resolvedMemberCount: 1,
      missingMemberRefs: 0,
      nestedRelationRefs: 0,
      osmVersion: null,
      osmTimestamp: null,
      queryTimestamp: '2026-12-24T12:00:00Z',
      changedAfterSnapshot: null,
      metric: 'point',
      totalMeasure: 1,
      distributions: [{ regionCode: 'ON', measure: 1, sharePercent: 100 }],
    },
    boundarySource: {
      layerUsed: 'cartographic_2021',
      lookupStatus: 'matched',
      lookupError: null,
      distanceToNearestSharedBorderM: 1200,
      nearestSharedBorderPair: 'ON-QC',
    },
    unresolvedEvidence: [],
    requiresManualReview: false,
    sensitivity: {
      baselineNodeToleranceM: 10,
      baselineShareThresholdPct: 1,
      byThreshold: {
        nodeTol_5m: 'single_province_with_buffer_duplication',
        nodeTol_10m: 'single_province_with_buffer_duplication',
        nodeTol_25m: 'single_province_with_buffer_duplication',
      },
      changesAcrossSensitivity: false,
    },
    ...overrides,
  };
}

function makeVerificationReport(records: AuthoritativeRecordResult[]): AuthoritativeVerificationReport {
  const byPair: Record<string, AuthoritativeRecordResult[]> = {};
  const byElementType: Record<string, number> = {};
  const byOldClassification: Record<string, number> = {};
  const byProposedClassification: Record<string, number> = {};
  const byGeometrySource: Record<string, number> = {};
  const byGeometryStatus: Record<string, number> = {};
  const byBoundaryLayer: Record<string, number> = {};
  const byTagConflictStatus: Record<string, number> = {};
  const sensitivityChangedOsmKeys: string[] = [];

  let extractionBufferDuplicationCount = 0;
  let potentialExclusiveAssignmentAnomalyCount = 0;
  let genuineCrossBoundaryGeometryCount = 0;
  let manualReviewCount = 0;
  let postSnapshotChangedCount = 0;
  let missingOrIncompleteGeometryCount = 0;
  let failedBoundaryLookupCount = 0;

  for (const r of records) {
    byPair[r.regionPairKey] = byPair[r.regionPairKey] ?? [];
    byPair[r.regionPairKey].push(r);
    byElementType[r.osmElementType] = (byElementType[r.osmElementType] ?? 0) + 1;
    byOldClassification[r.oldPreliminaryClassification] =
      (byOldClassification[r.oldPreliminaryClassification] ?? 0) + 1;
    byProposedClassification[r.proposedClassification] =
      (byProposedClassification[r.proposedClassification] ?? 0) + 1;
    byGeometrySource[r.geometryCompleteness.source] =
      (byGeometrySource[r.geometryCompleteness.source] ?? 0) + 1;
    byGeometryStatus[r.geometryCompleteness.retrievalStatus] =
      (byGeometryStatus[r.geometryCompleteness.retrievalStatus] ?? 0) + 1;
    byBoundaryLayer[r.boundarySource.layerUsed] =
      (byBoundaryLayer[r.boundarySource.layerUsed] ?? 0) + 1;
    byTagConflictStatus[r.addressTagAssessment.tagConflictStatus] =
      (byTagConflictStatus[r.addressTagAssessment.tagConflictStatus] ?? 0) + 1;
    if (r.extractionBufferDuplication) extractionBufferDuplicationCount += 1;
    if (r.potentialExclusiveAssignmentAnomaly) potentialExclusiveAssignmentAnomalyCount += 1;
    if (r.genuineCrossBoundaryGeometry) genuineCrossBoundaryGeometryCount += 1;
    if (r.requiresManualReview) manualReviewCount += 1;
    if (r.geometryCompleteness.changedAfterSnapshot === true) postSnapshotChangedCount += 1;
    if (!r.geometryCompleteness.isComplete || r.geometryCompleteness.retrievalStatus !== 'ok') {
      missingOrIncompleteGeometryCount += 1;
    }
    if (
      r.boundarySource.lookupStatus === 'error' ||
      r.boundarySource.lookupStatus === 'no_feature_returned'
    ) {
      failedBoundaryLookupCount += 1;
    }
    if (r.sensitivity.changesAcrossSensitivity) {
      sensitivityChangedOsmKeys.push(r.osmKey);
    }
  }

  return {
    schemaVersion: 1,
    reportMode: 'read_only_authoritative_overlap_verification',
    generatedAt: '2026-12-24T12:00:00Z',
    sourceProvenance: {
      reviewRunId: '51500133663',
      reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
      reviewJsonSha256: 'e'.repeat(64),
      evidenceJsonSha256: VALID_SHA_EV,
      datasetSourceRunId: '50920911899',
      investigationRunId: '51438363402',
      snapshotCutoffIso: '2026-12-20T23:59:59Z',
      boundaries: {
        cartographic_2021: {
          status: 'complete',
          url: 'https://geo.statcan.gc.ca/carto/MapServer/0',
          nativeCrs: 'EPSG:3347',
          regionsLoaded: ALL_13_REGIONS,
          regionsMissing: [],
          errors: [],
          sourceFormat: 'arcgis_pbf_per_region',
          publicationDate: '2022-09-21',
          documentVersion: '3.1.0',
          combinedSha256: VALID_SHA_A,
        },
        digital_2021: {
          status: 'complete',
          url: 'https://geo.statcan.gc.ca/digital/MapServer/0',
          nativeCrs: 'EPSG:3347',
          regionsLoaded: ALL_13_REGIONS,
          regionsMissing: [],
          errors: [],
          sourceFormat: 'arcgis_pbf_national',
          publicationDate: '2022-09-21',
          documentVersion: '3.1.0',
          combinedSha256: VALID_SHA_B,
        },
      },
      pbfProvenance: [],
      overpassFallbackLogs: [],
    },
    validation: {
      expectedCount: records.length,
      sourceUniqueCount: records.length,
      verifiedUniqueCount: records.length,
      duplicates: 0,
      missingOsmKeys: [],
      extraOsmKeys: [],
      exactOnceVerified: true,
    },
    summary: {
      byElementType,
      byOldClassification,
      byProposedClassification,
      oldVsProposedMatrix: {},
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
      sensitivityChangedOsmKeys,
      nodeSensitivityRows: [],
      shareSensitivityRows: [],
      pairCounts: [],
    },
    recordsByRegionPair: byPair,
  };
}

test('builds exact-once final adjudication report with overlapping group matrix and disjoint conclusion buckets', () => {
  const records: AuthoritativeRecordResult[] = [
    // 1) Clean safe single-province ownership candidate
    makeRecord({
      osmKey: 'location:node/101',
      osmElementId: 101,
      name: 'Clean ON Node',
    }),
    // 2) Single-province candidate WITH sensitivity flip (overlaps single_province + manual_review + sensitivity_changed)
    makeRecord({
      osmKey: 'location:node/102',
      osmElementId: 102,
      name: 'Near-Border ON Node',
      requiresManualReview: true,
      sensitivity: {
        baselineNodeToleranceM: 10,
        baselineShareThresholdPct: 1,
        byThreshold: {
          nodeTol_10m: 'single_province_with_buffer_duplication',
          nodeTol_25m: 'unresolved_on_boundary_line',
        },
        changesAcrossSensitivity: true,
      },
    }),
    // 3) Clean legitimate cross-boundary feature
    makeRecord({
      osmKey: 'location:way/201',
      osmElementType: 'way',
      osmElementId: 201,
      name: 'Cross-Border Bridge',
      regionPairKey: 'AB-BC',
      regionalPacks: ['AB', 'BC'],
      proposedClassification: 'genuine_cross_boundary_geometry',
      genuineCrossBoundaryGeometry: true,
      extractionBufferDuplication: false,
      canonicalGeographicOwnership: {
        provinceCode: null,
        provinces: ['AB', 'BC'],
        status: 'multi_province',
        basis: 'Complete way geometry intersects AB (60%) and BC (40%).',
      },
      geometryCompleteness: {
        source: 'pbf_exact_snapshot',
        retrievalStatus: 'ok',
        geometryClass: 'line',
        isComplete: true,
        expectedMemberCount: 12,
        resolvedMemberCount: 12,
        missingMemberRefs: 0,
        nestedRelationRefs: 0,
        osmVersion: 4,
        osmTimestamp: '2026-10-01T00:00:00Z',
        queryTimestamp: '2026-12-24T12:00:00Z',
        changedAfterSnapshot: false,
        metric: 'length_m',
        totalMeasure: 1000,
        distributions: [
          { regionCode: 'AB', measure: 600, sharePercent: 60 },
          { regionCode: 'BC', measure: 400, sharePercent: 40 },
        ],
      },
    }),
    // 4) Boundary-line case (also manual review + sensitivity changed)
    makeRecord({
      osmKey: 'location:node/301',
      osmElementId: 301,
      name: 'On Border Node',
      proposedClassification: 'unresolved_on_boundary_line',
      confidence: 'low',
      extractionBufferDuplication: false,
      requiresManualReview: true,
      canonicalGeographicOwnership: {
        provinceCode: null,
        provinces: ['ON', 'QC'],
        status: 'unresolved',
        basis: 'Node lies within 10 m border tolerance.',
      },
      boundarySource: {
        layerUsed: 'cartographic_2021',
        lookupStatus: 'matched',
        lookupError: null,
        distanceToNearestSharedBorderM: 3.2,
        nearestSharedBorderPair: 'ON-QC',
      },
      sensitivity: {
        baselineNodeToleranceM: 10,
        baselineShareThresholdPct: 1,
        byThreshold: {
          nodeTol_5m: 'unresolved_on_boundary_line',
          nodeTol_100m: 'unresolved_on_boundary_line',
        },
        changesAcrossSensitivity: false,
      },
    }),
    // 5) Missing/incomplete geometry (also manual review)
    makeRecord({
      osmKey: 'location:relation/401',
      osmElementType: 'relation',
      osmElementId: 401,
      name: 'Incomplete Relation',
      proposedClassification: 'unresolved_missing_or_incomplete_geometry',
      confidence: 'low',
      extractionBufferDuplication: false,
      requiresManualReview: true,
      canonicalGeographicOwnership: {
        provinceCode: null,
        provinces: [],
        status: 'unresolved',
        basis: 'Incomplete relation geometry.',
      },
      geometryCompleteness: {
        source: 'pbf_exact_snapshot',
        retrievalStatus: 'incomplete',
        geometryClass: 'multipolygon',
        isComplete: false,
        expectedMemberCount: 10,
        resolvedMemberCount: 8,
        missingMemberRefs: 2,
        nestedRelationRefs: 0,
        osmVersion: 2,
        osmTimestamp: '2026-09-01T00:00:00Z',
        queryTimestamp: '2026-12-24T12:00:00Z',
        changedAfterSnapshot: false,
        metric: 'area_m2',
        totalMeasure: 5000,
        distributions: [{ regionCode: 'ON', measure: 5000, sharePercent: 100 }],
      },
    }),
    // 6) Failed boundary lookup (also manual review)
    makeRecord({
      osmKey: 'location:node/501',
      osmElementId: 501,
      name: 'Offshore Node',
      regionPairKey: 'NB-NS',
      regionalPacks: ['NB', 'NS'],
      proposedClassification: 'unresolved_boundary_lookup_failed',
      confidence: 'low',
      extractionBufferDuplication: false,
      requiresManualReview: true,
      canonicalGeographicOwnership: {
        provinceCode: null,
        provinces: [],
        status: 'unresolved',
        basis: 'No StatCan boundary matched.',
      },
      boundarySource: {
        layerUsed: 'none',
        lookupStatus: 'no_feature_returned',
        lookupError: null,
        distanceToNearestSharedBorderM: null,
        nearestSharedBorderPair: null,
      },
    }),
    // 7) Single-province with conflicting address tag (routes to human_inspection_required)
    makeRecord({
      osmKey: 'location:node/601',
      osmElementId: 601,
      name: 'Tag Conflict Node',
      requiresManualReview: true,
      addressTagAssessment: {
        addrProvinceRaw: 'QC',
        addrProvinceNormalized: 'QC',
        addrStateRaw: null,
        addrStateNormalized: null,
        tagConflictStatus: 'conflicts_with_authoritative',
        note: 'Conflicts with authoritative ON.',
      },
    }),
  ];

  const report = buildFinalAdjudicationReport({
    verificationReport: makeVerificationReport(records),
    verificationJsonSha256: VALID_SHA_VER,
    spatialEvidenceFileSha256: VALID_SHA_EV,
    expectedRecordCount: 7,
  });

  // Exact-once and partition checks
  assert.equal(report.validation.exactOnceVerified, true);
  assert.equal(report.validation.sourceSummaryCrossChecksPassed, true);
  assert.equal(report.validation.conclusionBucketsPartitionExact, true);
  assert.equal(report.validation.attentionUnionVerified, true);
  assert.equal(report.sourceProvenance.spatialEvidenceSha256MatchesSource, true);

  // Overlapping group counts (sum is intentionally > 7!)
  assert.equal(report.groupCounts.manual_review_queue, 5);
  assert.equal(report.groupCounts.sensitivity_changed, 1);
  assert.equal(report.groupCounts.missing_or_incomplete_geometry, 1);
  assert.equal(report.groupCounts.genuine_cross_boundary, 1);
  assert.equal(report.groupCounts.single_province_buffer_duplication, 3);
  assert.equal(report.groupCounts.boundary_line, 1);
  assert.equal(report.groupCounts.failed_boundary_lookup, 1);

  const manualOverlap = report.groupOverlapMatrix.find((r) => r.groupKey === 'manual_review_queue')!;
  assert.equal(manualOverlap.overlapsWith.sensitivity_changed, 1);
  assert.equal(manualOverlap.overlapsWith.boundary_line, 1);
  assert.equal(manualOverlap.overlapsWith.missing_or_incomplete_geometry, 1);
  assert.equal(manualOverlap.overlapsWith.failed_boundary_lookup, 1);
  assert.equal(manualOverlap.overlapsWith.single_province_buffer_duplication, 2);

  // Mutually exclusive conclusion buckets partition all 7 records exactly once
  assert.equal(report.conclusionBuckets.safe_single_province_ownership_candidate.count, 1);
  assert.equal(report.conclusionBuckets.legitimate_cross_boundary_feature.count, 1);
  assert.equal(report.conclusionBuckets.unresolved_case.count, 3);
  assert.equal(report.conclusionBuckets.human_inspection_required.count, 2);

  // Attention union deduplicates overlapping records cleanly (6 attention + 1 clean safe = 7)
  assert.equal(report.attentionRecordsCount, 6);
  assert.equal(report.nonAttentionSafeRecordsCount, 1);

  // Verify Markdown deliverable renders key provenance, tables, cards, and advisory disclaimer
  const md = renderFinalAdjudicationMarkdown(report);
  assert.ok(md.includes('51639682974'));
  assert.ok(md.includes('17791966586'));
  assert.ok(md.includes(VALID_SHA_VER));
  assert.ok(md.includes('DO NOT SUM'));
  assert.ok(md.includes('node/102'));
  assert.ok(md.includes('way/201'));
  assert.ok(md.includes('relation/401'));
  assert.ok(md.includes('node/501'));
  assert.ok(md.includes('node/601'));
  assert.ok(md.includes('Advisory Only'));
});

test('fails loudly on duplicate keys, count mismatch, run mismatch, SHA mismatch, or summary drift', () => {
  const rec = makeRecord({ osmKey: 'location:node/1' });
  const base = makeVerificationReport([rec]);

  // Expected count mismatch
  assert.throws(
    () =>
      buildFinalAdjudicationReport({
        verificationReport: base,
        verificationJsonSha256: VALID_SHA_VER,
        expectedRecordCount: 806,
      }),
    /Expected exactly 806 records/
  );

  // Wrong reviewRunId
  assert.throws(
    () =>
      buildFinalAdjudicationReport({
        verificationReport: base,
        verificationJsonSha256: VALID_SHA_VER,
        expectedReviewRunId: '999999',
        expectedRecordCount: 1,
      }),
    /reviewRunId mismatch/
  );

  // Tampered spatial-evidence.json hash
  assert.throws(
    () =>
      buildFinalAdjudicationReport({
        verificationReport: base,
        verificationJsonSha256: VALID_SHA_VER,
        spatialEvidenceFileSha256: 'f'.repeat(64),
        expectedRecordCount: 1,
      }),
    /spatial-evidence\.json SHA-256 mismatch/
  );

  // Drifted summary count
  const drifted = makeVerificationReport([rec]);
  drifted.summary.manualReviewCount = 78;
  assert.throws(
    () =>
      buildFinalAdjudicationReport({
        verificationReport: drifted,
        verificationJsonSha256: VALID_SHA_VER,
        expectedRecordCount: 1,
      }),
    /cross-check failed/
  );

  // Duplicate record inside recordsByRegionPair
  const dup = makeVerificationReport([rec]);
  dup.recordsByRegionPair['ON-QC'].push(rec);
  dup.validation.verifiedUniqueCount = 2;
  assert.throws(
    () =>
      buildFinalAdjudicationReport({
        verificationReport: dup,
        verificationJsonSha256: VALID_SHA_VER,
        expectedRecordCount: 2,
      }),
    /Duplicate osmKey/
  );

  // Incomplete StatCan boundary metadata
  const badBoundary = makeVerificationReport([rec]);
  badBoundary.sourceProvenance.boundaries.cartographic_2021 = {
    ...badBoundary.sourceProvenance.boundaries.cartographic_2021,
    status: 'partial',
  };
  assert.throws(
    () =>
      buildFinalAdjudicationReport({
        verificationReport: badBoundary,
        verificationJsonSha256: VALID_SHA_VER,
        expectedRecordCount: 1,
      }),
    /not complete/
  );
});
