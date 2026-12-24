import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  CompactOverlapReviewRecord,
  OverlapRecordLevelReviewReport,
} from '../scripts/exportOverlapRecordReview.ts';
import {
  buildAuthoritativeSummaryPlan,
  buildAuthoritativeVerificationReport,
  extractVerifiedRenderedKeys,
  type RecordSpatialEvidence,
  type SpatialEvidenceBundle,
} from '../scripts/verifyOverlapsAuthoritative.ts';

function makeCompactRecord(overrides: Partial<CompactOverlapReviewRecord>): CompactOverlapReviewRecord {
  return {
    osmKey: 'location:node/1',
    recordKind: 'location',
    osmElementType: 'node',
    osmElementId: 1,
    osmElementUrl: 'https://www.openstreetmap.org/node/1',
    name: 'Sample Record',
    category: 'historic',
    coordinates: { lat: 45.038792, lng: -74.619337 },
    regionalPacks: ['ON', 'QC'],
    regionPairKey: 'ON-QC',
    crossPackConsistency: {
      hasDifferingIds: false,
      hasDifferingCoords: false,
      maxCoordSpreadMeters: 0,
      hasDifferingCategory: false,
      hasDifferingName: false,
      hasDifferingTags: false,
      idsByRegion: { ON: 'osm-node-1', QC: 'osm-node-1' },
      provinceCodeByRegion: { ON: 'ON', QC: 'QC' },
    },
    addressAndProvinceTags: {
      addrProvinceRaw: null,
      addrProvinceNormalized: null,
      addrStateRaw: null,
      addrStateNormalized: null,
      hasIntraRecordProvinceStateConflict: false,
      relevantTags: {},
    },
    geometryInfo: {
      representation: 'point_node',
      fullOsmGeometryAvailable: false,
      authoritativeBoundaryGeometryAvailable: false,
      exactSimplifiedPolygonRegions: ['ON'],
      padded005PolygonRegions: ['ON', 'QC'],
      padded025PolygonRegions: ['ON', 'QC'],
      distanceToEachSimplifiedRegionEdgeKm: { ON: 1.49, QC: 1.49 },
      perRegionBoxChecks: [],
    },
    preliminaryClassification: {
      label: 'border_straddle_shared_edge',
      status: 'preliminary_unconfirmed',
      confidence: null,
      confidenceStatus: 'unavailable_in_source_artifact',
      sourceReason: 'Within 1.49 km of simplified edge.',
      investigation2CrossReference: null,
    },
    evidence: {
      supporting: ['Within 1.49 km of simplified edge.'],
      contradictingOrLimiting: ['No authoritative boundary check.'],
    },
    ...overrides,
  };
}

const ALL_13_REGIONS = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'];

function makeEvidenceBundle(evidenceByOsmKey: Record<string, RecordSpatialEvidence>): SpatialEvidenceBundle {
  return {
    schemaVersion: 1,
    generatedAt: '2026-12-24T12:00:00Z',
    snapshotCutoffIso: '2026-12-20T23:59:59Z',
    boundaries: {
      cartographic_2021: {
        status: 'complete',
        nativeCrs: 'EPSG:3347',
        regionsLoaded: ALL_13_REGIONS,
        regionsMissing: [],
        errors: [],
      },
      digital_2021: {
        status: 'complete',
        nativeCrs: 'EPSG:3347',
        regionsLoaded: ALL_13_REGIONS,
        regionsMissing: [],
        errors: [],
      },
    },
    pbfProvenance: [],
    overpassFallbackLogs: [],
    totalRecords: Object.keys(evidenceByOsmKey).length,
    evidenceByOsmKey,
  };
}

function wrapReview(records: CompactOverlapReviewRecord[]): OverlapRecordLevelReviewReport {
  const byPair: Record<string, CompactOverlapReviewRecord[]> = {};
  for (const r of records) {
    byPair[r.regionPairKey] = byPair[r.regionPairKey] ?? [];
    byPair[r.regionPairKey].push(r);
  }
  return {
    schemaVersion: 1,
    reportMode: 'read_only_overlap_record_level_review',
    generatedAt: '2026-12-24T12:00:00Z',
    sourceProvenance: {
      investigationRunId: '51438363402',
      investigationArtifactName: 'roadahead-overlap-investigation-50920911899',
      inputJsonSha256: 'sha-rev',
      datasetSourceRunId: '50920911899',
      datasetCommitSha: 'b5a70f65806e75f7620b8d3c15b2d2108459260a',
      datasetManifestSha256: 'sha-man',
      datasetCombinedArchivesSha256: 'sha-arch',
      sourceArtifactDigest: null,
    },
    unavailableFieldsNotice: [],
    validation: {
      sourceTotalsReported: records.length,
      sourceRecordsCount: records.length,
      exportedUniqueRecordsCount: records.length,
      duplicatesInOutput: 0,
      missingOsmKeys: [],
      extraOsmKeys: [],
      allRecordsPresentExactlyOnce: true,
    },
    summary: {
      totalUniqueOverlappingRecords: records.length,
      totalRegionPairs: Object.keys(byPair).length,
      byRecordKind: {},
      byOsmElementType: {},
      byPreliminaryClassification: {},
      pairCounts: [],
    },
    recordsByRegionPair: byPair,
  };
}

function getAllResults(report: ReturnType<typeof buildAuthoritativeVerificationReport>) {
  const map = new Map<string, ReturnType<typeof buildAuthoritativeVerificationReport>['recordsByRegionPair'][string][number]>();
  for (const list of Object.values(report.recordsByRegionPair)) {
    for (const item of list) map.set(item.osmKey, item);
  }
  return map;
}

test('classifies nodes accurately (Glengarry House, border-line sensitivity, potential anomaly, coastal fallback)', () => {
  const records = [
    // Glengarry House: node inside ON (well beyond 100 m), present in ON & QC -> buffer duplication, NEVER straddling
    makeCompactRecord({
      osmKey: 'location:node/1068725560',
      osmElementId: 1068725560,
      name: 'Glengarry House National Historic Site',
      regionalPacks: ['ON', 'QC'],
    }),
    // Boundary-line node at 18 m from shared border -> changes classification across 5/10/25/50/100 m sweep
    makeCompactRecord({
      osmKey: 'location:node/2',
      osmElementId: 2,
      name: 'Near-Border Node',
      regionalPacks: ['ON', 'QC'],
    }),
    // Node in authoritative NL, absent from NL pack (only QC & NS present) -> potential anomaly, NOT confirmed wrong
    makeCompactRecord({
      osmKey: 'location:node/3',
      osmElementId: 3,
      name: 'Absent From Canonical Pack',
      regionalPacks: ['NB', 'QC'],
      regionPairKey: 'NB-QC',
    }),
    // Coastal node missed by Cartographic, matched by Digital fallback
    makeCompactRecord({
      osmKey: 'location:node/4',
      osmElementId: 4,
      name: 'Coastal Node',
      regionalPacks: ['NB', 'NS'],
      regionPairKey: 'NB-NS',
    }),
    // Failed boundary lookup
    makeCompactRecord({
      osmKey: 'location:node/5',
      osmElementId: 5,
      name: 'Lookup Error Node',
      regionalPacks: ['AB', 'BC'],
      regionPairKey: 'AB-BC',
    }),
  ];

  const evidence = makeEvidenceBundle({
    'location:node/1068725560': {
      osmKey: 'location:node/1068725560',
      osmElementType: 'node',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['ON'],
      distanceToNearestSharedBorderM: 1200,
      nearestSharedBorderPair: 'ON-QC',
      geometry: {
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
    },
    'location:node/2': {
      osmKey: 'location:node/2',
      osmElementType: 'node',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['ON'],
      distanceToNearestSharedBorderM: 18,
      nearestSharedBorderPair: 'ON-QC',
      geometry: {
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
    },
    'location:node/3': {
      osmKey: 'location:node/3',
      osmElementType: 'node',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['NL'],
      distanceToNearestSharedBorderM: 5000,
      nearestSharedBorderPair: 'NL-QC',
      geometry: {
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
        distributions: [{ regionCode: 'NL', measure: 1, sharePercent: 100 }],
      },
    },
    'location:node/4': {
      osmKey: 'location:node/4',
      osmElementType: 'node',
      boundaryLayerUsed: 'digital_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['NS'],
      distanceToNearestSharedBorderM: 400,
      nearestSharedBorderPair: 'NB-NS',
      geometry: {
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
        distributions: [{ regionCode: 'NS', measure: 1, sharePercent: 100 }],
      },
    },
    'location:node/5': {
      osmKey: 'location:node/5',
      osmElementType: 'node',
      boundaryLayerUsed: 'none',
      boundaryLookupStatus: 'error',
      boundaryLookupError: 'HTTP 503',
      matchedProvinces: [],
      distanceToNearestSharedBorderM: null,
      nearestSharedBorderPair: null,
      geometry: {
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
        distributions: [],
      },
    },
  });

  const report = buildAuthoritativeVerificationReport({
    reviewReport: wrapReview(records),
    evidenceBundle: evidence,
    reviewRunId: '51500133663',
    reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
    reviewJsonSha256: 'rev-sha',
    evidenceJsonSha256: 'ev-sha',
    expectedOverlapCount: 5,
  });

  const byKey = getAllResults(report);

  // Glengarry House
  const glengarry = byKey.get('location:node/1068725560')!;
  assert.equal(glengarry.proposedClassification, 'single_province_with_buffer_duplication');
  assert.equal(glengarry.genuineCrossBoundaryGeometry, false);
  assert.equal(glengarry.extractionBufferDuplication, true);
  assert.equal(glengarry.canonicalGeographicOwnership.provinceCode, 'ON');
  assert.equal(glengarry.confidence, 'high');
  assert.equal(glengarry.requiresManualReview, false);

  // 18 m border node flips across sensitivity sweep (resolved at 5/10 m, unresolved at 25/50/100 m)
  const borderNode = byKey.get('location:node/2')!;
  assert.equal(borderNode.proposedClassification, 'single_province_with_buffer_duplication');
  assert.equal(borderNode.sensitivity.byThreshold['nodeTol_10m'], 'single_province_with_buffer_duplication');
  assert.equal(borderNode.sensitivity.byThreshold['nodeTol_25m'], 'unresolved_on_boundary_line');
  assert.equal(borderNode.sensitivity.changesAcrossSensitivity, true);
  assert.equal(borderNode.requiresManualReview, true);

  // Absent from apparent canonical pack -> potential anomaly (not confirmed wrong)
  const anomaly = byKey.get('location:node/3')!;
  assert.equal(anomaly.proposedClassification, 'potential_exclusive_assignment_anomaly');
  assert.equal(anomaly.potentialExclusiveAssignmentAnomaly, true);
  assert.ok(anomaly.packPresence.some((p) => p.regionCode === 'NL' && p.presentInPack === false));

  // Coastal Digital fallback
  const coastal = byKey.get('location:node/4')!;
  assert.equal(coastal.boundarySource.layerUsed, 'digital_2021');
  assert.equal(coastal.confidence, 'medium');

  // Boundary lookup failure
  const errNode = byKey.get('location:node/5')!;
  assert.equal(errNode.proposedClassification, 'unresolved_boundary_lookup_failed');
  assert.equal(errNode.canonicalGeographicOwnership.provinceCode, null);
});

test('handles ways, relations, incomplete members, missing geometry, conflicting address tags, and post-snapshot OSM changes', () => {
  const records = [
    // Complete way genuinely crossing AB-BC (62% / 38%)
    makeCompactRecord({
      osmKey: 'location:way/10',
      osmElementType: 'way',
      osmElementId: 10,
      regionalPacks: ['AB', 'BC'],
      regionPairKey: 'AB-BC',
    }),
    // Complete way with minor 0.7% sliver (sensitive across 0.1/0.5% vs 1/2/5%)
    makeCompactRecord({
      osmKey: 'location:way/11',
      osmElementType: 'way',
      osmElementId: 11,
      regionalPacks: ['AB', 'BC'],
      regionPairKey: 'AB-BC',
    }),
    // Missing way geometry
    makeCompactRecord({
      osmKey: 'location:way/12',
      osmElementType: 'way',
      osmElementId: 12,
      regionalPacks: ['MB', 'SK'],
      regionPairKey: 'MB-SK',
    }),
    // Incomplete relation (missing member refs)
    makeCompactRecord({
      osmKey: 'location:relation/20',
      osmElementType: 'relation',
      osmElementId: 20,
      regionalPacks: ['BC', 'YT'],
      regionPairKey: 'BC-YT',
    }),
    // Overpass fallback element modified AFTER snapshot cutoff
    makeCompactRecord({
      osmKey: 'location:way/21',
      osmElementType: 'way',
      osmElementId: 21,
      regionalPacks: ['ON', 'QC'],
      regionPairKey: 'ON-QC',
    }),
    // Node whose addr:province conflicts with authoritative StatCan result (tag must NOT override!)
    makeCompactRecord({
      osmKey: 'location:node/30',
      osmElementType: 'node',
      osmElementId: 30,
      regionalPacks: ['ON', 'QC'],
      regionPairKey: 'ON-QC',
      addressAndProvinceTags: {
        addrProvinceRaw: 'QC',
        addrProvinceNormalized: 'QC',
        addrStateRaw: null,
        addrStateNormalized: null,
        hasIntraRecordProvinceStateConflict: false,
        relevantTags: { 'addr:province': 'QC' },
      },
    }),
  ];

  const evidence = makeEvidenceBundle({
    'location:way/10': {
      osmKey: 'location:way/10',
      osmElementType: 'way',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['AB', 'BC'],
      distanceToNearestSharedBorderM: null,
      nearestSharedBorderPair: null,
      geometry: {
        source: 'pbf_exact_snapshot',
        retrievalStatus: 'ok',
        geometryClass: 'polygon',
        isComplete: true,
        expectedMemberCount: 10,
        resolvedMemberCount: 10,
        missingMemberRefs: 0,
        nestedRelationRefs: 0,
        osmVersion: 4,
        osmTimestamp: '2026-10-01T10:00:00Z',
        queryTimestamp: '2026-12-24T12:00:00Z',
        changedAfterSnapshot: false,
        metric: 'area_m2',
        totalMeasure: 10000,
        distributions: [
          { regionCode: 'AB', measure: 6200, sharePercent: 62 },
          { regionCode: 'BC', measure: 3800, sharePercent: 38 },
        ],
      },
    },
    'location:way/11': {
      osmKey: 'location:way/11',
      osmElementType: 'way',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['AB', 'BC'],
      distanceToNearestSharedBorderM: null,
      nearestSharedBorderPair: null,
      geometry: {
        source: 'pbf_exact_snapshot',
        retrievalStatus: 'ok',
        geometryClass: 'line',
        isComplete: true,
        expectedMemberCount: 8,
        resolvedMemberCount: 8,
        missingMemberRefs: 0,
        nestedRelationRefs: 0,
        osmVersion: 2,
        osmTimestamp: '2026-09-15T00:00:00Z',
        queryTimestamp: '2026-12-24T12:00:00Z',
        changedAfterSnapshot: false,
        metric: 'length_m',
        totalMeasure: 1000,
        distributions: [
          { regionCode: 'AB', measure: 993, sharePercent: 99.3 },
          { regionCode: 'BC', measure: 7, sharePercent: 0.7 },
        ],
      },
    },
    'location:way/12': {
      osmKey: 'location:way/12',
      osmElementType: 'way',
      boundaryLayerUsed: 'none',
      boundaryLookupStatus: 'skipped_missing_geometry',
      boundaryLookupError: null,
      matchedProvinces: [],
      distanceToNearestSharedBorderM: null,
      nearestSharedBorderPair: null,
      geometry: {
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
        queryTimestamp: '2026-12-24T12:00:00Z',
        changedAfterSnapshot: null,
        metric: 'none',
        totalMeasure: 0,
        distributions: [],
      },
    },
    'location:relation/20': {
      osmKey: 'location:relation/20',
      osmElementType: 'relation',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['BC', 'YT'],
      distanceToNearestSharedBorderM: null,
      nearestSharedBorderPair: null,
      geometry: {
        source: 'pbf_exact_snapshot',
        retrievalStatus: 'incomplete',
        geometryClass: 'multipolygon',
        isComplete: false,
        expectedMemberCount: 12,
        resolvedMemberCount: 10,
        missingMemberRefs: 2,
        nestedRelationRefs: 0,
        osmVersion: 7,
        osmTimestamp: '2026-08-01T00:00:00Z',
        queryTimestamp: '2026-12-24T12:00:00Z',
        changedAfterSnapshot: false,
        metric: 'area_m2',
        totalMeasure: 50000,
        distributions: [{ regionCode: 'BC', measure: 50000, sharePercent: 100 }],
      },
    },
    'location:way/21': {
      osmKey: 'location:way/21',
      osmElementType: 'way',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['ON'],
      distanceToNearestSharedBorderM: null,
      nearestSharedBorderPair: null,
      geometry: {
        source: 'overpass_live_fallback',
        retrievalStatus: 'ok',
        geometryClass: 'polygon',
        isComplete: true,
        expectedMemberCount: 5,
        resolvedMemberCount: 5,
        missingMemberRefs: 0,
        nestedRelationRefs: 0,
        osmVersion: 9,
        osmTimestamp: '2026-12-22T15:00:00Z',
        queryTimestamp: '2026-12-24T12:00:00Z',
        changedAfterSnapshot: true,
        metric: 'area_m2',
        totalMeasure: 2000,
        distributions: [{ regionCode: 'ON', measure: 2000, sharePercent: 100 }],
      },
    },
    'location:node/30': {
      osmKey: 'location:node/30',
      osmElementType: 'node',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['ON'],
      distanceToNearestSharedBorderM: 800,
      nearestSharedBorderPair: 'ON-QC',
      geometry: {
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
    },
  });

  const report = buildAuthoritativeVerificationReport({
    reviewReport: wrapReview(records),
    evidenceBundle: evidence,
    reviewRunId: '51500133663',
    reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
    reviewJsonSha256: 'rev-sha',
    evidenceJsonSha256: 'ev-sha',
    expectedOverlapCount: 6,
  });

  const byKey = getAllResults(report);

  // Genuine cross-boundary way
  const crossWay = byKey.get('location:way/10')!;
  assert.equal(crossWay.proposedClassification, 'genuine_cross_boundary_geometry');
  assert.equal(crossWay.genuineCrossBoundaryGeometry, true);
  assert.equal(crossWay.confidence, 'high');
  assert.deepEqual(crossWay.canonicalGeographicOwnership.provinces, ['AB', 'BC']);

  // Sliver way changes classification across 0.5% vs 1.0% threshold sweep
  const sliver = byKey.get('location:way/11')!;
  assert.equal(sliver.sensitivity.byThreshold['share_0.5pct'], 'genuine_cross_boundary_geometry');
  assert.equal(sliver.sensitivity.byThreshold['share_1pct'], 'single_province_with_buffer_duplication');
  assert.equal(sliver.sensitivity.changesAcrossSensitivity, true);

  // Missing geometry & incomplete relation stay unresolved
  assert.equal(byKey.get('location:way/12')!.proposedClassification, 'unresolved_missing_or_incomplete_geometry');
  const incRel = byKey.get('location:relation/20')!;
  assert.equal(incRel.proposedClassification, 'unresolved_missing_or_incomplete_geometry');
  assert.ok(incRel.unresolvedEvidence.some((e) => e.includes('10/12')));

  // Post-snapshot Overpass change flagged & kept unresolved
  assert.equal(byKey.get('location:way/21')!.proposedClassification, 'unresolved_post_snapshot_change');
  assert.equal(report.summary.postSnapshotChangedCount, 1);

  // Conflicting address tag is flagged but does NOT override authoritative ON result
  const tagConflict = byKey.get('location:node/30')!;
  assert.equal(tagConflict.canonicalGeographicOwnership.provinceCode, 'ON');
  assert.equal(tagConflict.addressTagAssessment.tagConflictStatus, 'conflicts_with_authoritative');
  assert.equal(tagConflict.requiresManualReview, true);

  // Rendered Markdown plan verifies exact-once presence of all 6 keys across parts
  const plan = buildAuthoritativeSummaryPlan(report, 10_000);
  assert.equal(plan.exactOnceRenderedVerified, true);
  const renderedKeys = plan.parts.flatMap((p) => extractVerifiedRenderedKeys(p.markdown));
  assert.equal(renderedKeys.length, 6);
  assert.equal(new Set(renderedKeys).size, 6);
  assert.ok(plan.overviewMarkdown.includes('Sensitivity Analysis'));
  assert.ok(plan.overviewMarkdown.includes('PASS'));
});

test('fails closed when StatCan boundary layers are incomplete, wrong CRS, missing PRUIDs, or errored', () => {
  const all13 = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'];
  const rec = makeCompactRecord({ osmKey: 'location:node/100', osmElementId: 100 });
  const baseEv: Record<string, RecordSpatialEvidence> = {
    'location:node/100': {
      osmKey: 'location:node/100',
      osmElementType: 'node',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['ON'],
      distanceToNearestSharedBorderM: 500,
      nearestSharedBorderPair: 'ON-QC',
      geometry: {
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
    },
  };

  // Positive case: both layers complete with EPSG:3347 and all 13 regions
  const validBundle = makeEvidenceBundle(baseEv);
  validBundle.boundaries = {
    cartographic_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
    digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
  };
  const okReport = buildAuthoritativeVerificationReport({
    reviewReport: wrapReview([rec]),
    evidenceBundle: validBundle,
    reviewRunId: '51500133663',
    reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
    reviewJsonSha256: 'rev-sha',
    evidenceJsonSha256: 'ev-sha',
    expectedOverlapCount: 1,
  });
  assert.equal(okReport.validation.verifiedUniqueCount, 1);

  const negativeCases: Array<{ name: string; boundaries: SpatialEvidenceBundle['boundaries']; match: RegExp }> = [
    {
      name: 'cartographic partial',
      boundaries: {
        cartographic_2021: { status: 'partial', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /cartographic_2021.*not complete/,
    },
    {
      name: 'digital error',
      boundaries: {
        cartographic_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
        digital_2021: { status: 'error', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /digital_2021.*not complete/,
    },
    {
      name: 'unexpected CRS',
      boundaries: {
        cartographic_2021: { status: 'complete', nativeCrs: 'EPSG:4326', regionsLoaded: all13, regionsMissing: [], errors: [] },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /nativeCrs.*EPSG:4326/,
    },
    {
      name: 'missing regionsLoaded array despite status=complete',
      boundaries: {
        cartographic_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsMissing: [], errors: [] },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /missing required 'regionsLoaded' array/,
    },
    {
      name: 'missing regionsMissing array despite status=complete',
      boundaries: {
        cartographic_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, errors: [] },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /missing required 'regionsMissing' array/,
    },
    {
      name: 'missing errors array despite status=complete',
      boundaries: {
        cartographic_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [] },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /missing required 'errors' array/,
    },
    {
      name: 'malformed regionsLoaded non-array',
      boundaries: {
        cartographic_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: 'all', regionsMissing: [], errors: [] },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /missing required 'regionsLoaded' array/,
    },
    {
      name: 'malformed non-string region code',
      boundaries: {
        cartographic_2021: {
          status: 'complete',
          nativeCrs: 'EPSG:3347',
          regionsLoaded: [...all13.slice(0, 12), 35],
          regionsMissing: [],
          errors: [],
        },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /malformed region code/,
    },
    {
      name: 'unexpected region code in regionsLoaded',
      boundaries: {
        cartographic_2021: {
          status: 'complete',
          nativeCrs: 'EPSG:3347',
          regionsLoaded: [...all13, 'XX'],
          regionsMissing: [],
          errors: [],
        },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /unexpected region codes.*XX/,
    },
    {
      name: 'duplicate region code in regionsLoaded',
      boundaries: {
        cartographic_2021: {
          status: 'complete',
          nativeCrs: 'EPSG:3347',
          regionsLoaded: [...all13, 'ON'],
          regionsMissing: [],
          errors: [],
        },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /duplicate region codes.*ON/,
    },
    {
      name: 'missing PRUID in regionsLoaded despite status=complete',
      boundaries: {
        cartographic_2021: {
          status: 'complete',
          nativeCrs: 'EPSG:3347',
          regionsLoaded: all13.filter((c) => c !== 'PE'),
          regionsMissing: [],
          errors: [],
        },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /missing required region codes: PE/,
    },
    {
      name: 'non-empty regionsMissing',
      boundaries: {
        cartographic_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: ['YT'], errors: [] },
      },
      match: /reports missing regions: YT/,
    },
    {
      name: 'non-empty errors array',
      boundaries: {
        cartographic_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: ['ON timeout'] },
        digital_2021: { status: 'complete', nativeCrs: 'EPSG:3347', regionsLoaded: all13, regionsMissing: [], errors: [] },
      },
      match: /contains errors: ON timeout/,
    },
  ];

  for (const tc of negativeCases) {
    const badBundle = makeEvidenceBundle(baseEv);
    badBundle.boundaries = tc.boundaries;
    assert.throws(
      () =>
        buildAuthoritativeVerificationReport({
          reviewReport: wrapReview([rec]),
          evidenceBundle: badBundle,
          reviewRunId: '51500133663',
          reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
          reviewJsonSha256: 'rev-sha',
          evidenceJsonSha256: 'ev-sha',
          expectedOverlapCount: 1,
        }),
      tc.match,
      `Expected failure for case: ${tc.name}`
    );
  }
});

test('holds overpass_live_fallback records with missing, invalid, naive, or contradictory timestamps while allowing verified pre-snapshot fallbacks', () => {
  const makeOverpassRec = (id: number) =>
    makeCompactRecord({
      osmKey: `location:way/${id}`,
      osmElementType: 'way',
      osmElementId: id,
      regionalPacks: ['ON', 'QC'],
      regionPairKey: 'ON-QC',
    });

  const makeOverpassEvidence = (
    id: number,
    changedAfterSnapshot: boolean | null | undefined,
    osmTimestamp: string | null
  ): RecordSpatialEvidence => ({
    osmKey: `location:way/${id}`,
    osmElementType: 'way',
    boundaryLayerUsed: 'cartographic_2021',
    boundaryLookupStatus: 'matched',
    boundaryLookupError: null,
    matchedProvinces: ['ON'],
    distanceToNearestSharedBorderM: null,
    nearestSharedBorderPair: null,
    geometry: {
      source: 'overpass_live_fallback',
      retrievalStatus: 'ok',
      geometryClass: 'polygon',
      isComplete: true,
      expectedMemberCount: 6,
      resolvedMemberCount: 6,
      missingMemberRefs: 0,
      nestedRelationRefs: 0,
      osmVersion: 5,
      osmTimestamp,
      queryTimestamp: '2026-12-24T12:00:00Z',
      changedAfterSnapshot: changedAfterSnapshot as boolean | null,
      metric: 'area_m2',
      totalMeasure: 4500,
      distributions: [{ regionCode: 'ON', measure: 4500, sharePercent: 100 }],
    },
  });

  const records = [
    makeOverpassRec(501), // null flag + missing ts
    makeOverpassRec(502), // undefined flag + invalid ts
    makeOverpassRec(503), // true flag + post-snapshot ts
    makeOverpassRec(504), // false flag + valid UTC pre-snapshot ts (PASS)
    makeOverpassRec(505), // false flag + missing ts (contradictory)
    makeOverpassRec(506), // false flag + calendar-rollover invalid ts (contradictory)
    makeOverpassRec(507), // false flag + timezone-naive ts (contradictory)
    makeOverpassRec(508), // false flag + ts AFTER cutoff (contradictory)
    makeOverpassRec(509), // false flag + non-UTC offset AFTER cutoff in UTC (contradictory)
    makeOverpassRec(510), // false flag + ts EQUAL to cutoff (not strictly before)
    makeOverpassRec(511), // false flag + non-UTC offset strictly BEFORE cutoff in UTC (PASS)
  ];
  const evidence = makeEvidenceBundle({
    'location:way/501': makeOverpassEvidence(501, null, null),
    'location:way/502': makeOverpassEvidence(502, undefined, 'not-a-timestamp'),
    'location:way/503': makeOverpassEvidence(503, true, '2026-12-22T00:00:00Z'),
    'location:way/504': makeOverpassEvidence(504, false, '2026-11-15T00:00:00Z'),
    'location:way/505': makeOverpassEvidence(505, false, null),
    'location:way/506': makeOverpassEvidence(506, false, '2026-02-30T00:00:00Z'),
    'location:way/507': makeOverpassEvidence(507, false, '2026-11-15T00:00:00'),
    'location:way/508': makeOverpassEvidence(508, false, '2026-12-22T00:00:00Z'),
    'location:way/509': makeOverpassEvidence(509, false, '2026-12-20T20:00:00-05:00'),
    'location:way/510': makeOverpassEvidence(510, false, '2026-12-20T23:59:59Z'),
    'location:way/511': makeOverpassEvidence(511, false, '2026-12-20T18:00:00-05:00'),
  });

  const report = buildAuthoritativeVerificationReport({
    reviewReport: wrapReview(records),
    evidenceBundle: evidence,
    reviewRunId: '51500133663',
    reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
    reviewJsonSha256: 'rev-sha',
    evidenceJsonSha256: 'ev-sha',
    expectedOverlapCount: 11,
  });

  const byKey = getAllResults(report);

  // Missing timestamp (null flag)
  const missingTs = byKey.get('location:way/501')!;
  assert.equal(missingTs.proposedClassification, 'unresolved_ambiguous_evidence');
  assert.equal(missingTs.confidence, 'low');
  assert.equal(missingTs.canonicalGeographicOwnership.provinceCode, null);
  assert.equal(missingTs.canonicalGeographicOwnership.status, 'unresolved');
  assert.equal(missingTs.requiresManualReview, true);
  assert.equal(missingTs.geometryCompleteness.osmVersion, 5);
  assert.deepEqual(missingTs.geometryCompleteness.distributions, [{ regionCode: 'ON', measure: 4500, sharePercent: 100 }]);
  assert.ok(missingTs.unresolvedEvidence.some((e) => e.includes('missing or unparseable osmTimestamp')));

  // Undefined flag + unparseable ts
  const unparseableTs = byKey.get('location:way/502')!;
  assert.equal(unparseableTs.proposedClassification, 'unresolved_ambiguous_evidence');
  assert.equal(unparseableTs.confidence, 'low');
  assert.equal(unparseableTs.canonicalGeographicOwnership.provinceCode, null);

  // Confirmed post-snapshot change
  const changed = byKey.get('location:way/503')!;
  assert.equal(changed.proposedClassification, 'unresolved_post_snapshot_change');
  assert.equal(changed.confidence, 'low');
  assert.equal(changed.canonicalGeographicOwnership.provinceCode, null);
  assert.equal(report.summary.postSnapshotChangedCount, 1);

  // Contradictory false flag cases -> ALL held unresolved with low confidence and null provinceCode
  for (const [id, expectedClass] of [
    [505, 'unresolved_ambiguous_evidence'],
    [506, 'unresolved_ambiguous_evidence'],
    [507, 'unresolved_ambiguous_evidence'],
    [508, 'unresolved_post_snapshot_change'],
    [509, 'unresolved_post_snapshot_change'],
    [510, 'unresolved_ambiguous_evidence'],
  ] as const) {
    const res = byKey.get(`location:way/${id}`)!;
    assert.equal(res.proposedClassification, expectedClass, `way/${id} classification mismatch`);
    assert.equal(res.confidence, 'low', `way/${id} confidence must be low`);
    assert.equal(res.canonicalGeographicOwnership.provinceCode, null, `way/${id} canonicalProvinceCode must be null`);
    assert.equal(res.canonicalGeographicOwnership.status, 'unresolved', `way/${id} status must be unresolved`);
    assert.equal(res.requiresManualReview, true, `way/${id} must require manual review`);
  }

  // Valid pre-snapshot UTC and non-UTC offset timestamps proceed normally
  for (const id of [504, 511]) {
    const preSnapshot = byKey.get(`location:way/${id}`)!;
    assert.equal(preSnapshot.proposedClassification, 'single_province_with_buffer_duplication');
    assert.equal(preSnapshot.canonicalGeographicOwnership.provinceCode, 'ON');
    assert.equal(preSnapshot.confidence, 'medium');
  }

  // Missing/naive snapshotCutoffIso must also hold changedAfterSnapshot=false records
  const noCutoffBundle = makeEvidenceBundle({
    'location:way/504': makeOverpassEvidence(504, false, '2026-11-15T00:00:00Z'),
  });
  noCutoffBundle.snapshotCutoffIso = null;
  const noCutoffReport = buildAuthoritativeVerificationReport({
    reviewReport: wrapReview([makeOverpassRec(504)]),
    evidenceBundle: noCutoffBundle,
    reviewRunId: '51500133663',
    reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
    reviewJsonSha256: 'rev-sha',
    evidenceJsonSha256: 'ev-sha',
    expectedOverlapCount: 1,
  });
  const heldNoCutoff = getAllResults(noCutoffReport).get('location:way/504')!;
  assert.equal(heldNoCutoff.proposedClassification, 'unresolved_ambiguous_evidence');
  assert.equal(heldNoCutoff.confidence, 'low');
  assert.equal(heldNoCutoff.canonicalGeographicOwnership.provinceCode, null);
});

test('validates StatCan boundary provenance checksums, source URLs/CRS/coverage, and cross-layer separation', () => {
  const rec = makeCompactRecord({ osmKey: 'location:node/900', osmElementId: 900 });
  const baseEv: Record<string, RecordSpatialEvidence> = {
    'location:node/900': {
      osmKey: 'location:node/900',
      osmElementType: 'node',
      boundaryLayerUsed: 'cartographic_2021',
      boundaryLookupStatus: 'matched',
      boundaryLookupError: null,
      matchedProvinces: ['ON'],
      distanceToNearestSharedBorderM: 800,
      nearestSharedBorderPair: 'ON-QC',
      geometry: {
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
    },
  };

  const shaA = 'a'.repeat(64);
  const shaB = 'b'.repeat(64);
  const validCarto = {
    status: 'complete',
    url: 'https://geo.statcan.gc.ca/carto/MapServer/0',
    nativeCrs: 'EPSG:3347',
    regionsLoaded: ALL_13_REGIONS,
    regionsMissing: [],
    errors: [],
    combinedSha256: shaA,
    sourcesUsed: [
      {
        url: 'https://geo.statcan.gc.ca/carto/MapServer/0/query?where=1%3D1&f=pbf',
        format: 'arcgis_pbf_national',
        crs: 'EPSG:3347',
        sha256: shaA,
        fetchedAt: '2026-12-24T12:00:00Z',
        regionCodes: ALL_13_REGIONS,
      },
    ],
  };
  const validDigital = {
    status: 'complete',
    url: 'https://geo.statcan.gc.ca/digital/MapServer/0',
    nativeCrs: 'EPSG:3347',
    regionsLoaded: ALL_13_REGIONS,
    regionsMissing: [],
    errors: [],
    combinedSha256: shaB,
    sourcesUsed: [
      {
        url: 'https://geo.statcan.gc.ca/digital/MapServer/0/query?where=PRUID%3D%2735%27&f=geojson',
        format: 'arcgis_geojson_per_region',
        crs: 'EPSG:4326',
        sha256: shaB,
        fetchedAt: '2026-12-24T12:00:00Z',
        regionCodes: ALL_13_REGIONS,
      },
    ],
  };

  const okBundle = makeEvidenceBundle(baseEv);
  okBundle.boundaries = { cartographic_2021: validCarto, digital_2021: validDigital };
  const okReport = buildAuthoritativeVerificationReport({
    reviewReport: wrapReview([rec]),
    evidenceBundle: okBundle,
    reviewRunId: '51500133663',
    reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
    reviewJsonSha256: 'rev-sha',
    evidenceJsonSha256: 'ev-sha',
    expectedOverlapCount: 1,
  });
  assert.equal(okReport.validation.verifiedUniqueCount, 1);

  const negativeCases: Array<{ name: string; boundaries: SpatialEvidenceBundle['boundaries']; match: RegExp }> = [
    {
      name: 'bad combinedSha256',
      boundaries: { cartographic_2021: { ...validCarto, combinedSha256: 'abc' }, digital_2021: validDigital },
      match: /invalid combinedSha256/,
    },
    {
      name: 'empty sourcesUsed',
      boundaries: { cartographic_2021: { ...validCarto, sourcesUsed: [] }, digital_2021: validDigital },
      match: /invalid 'sourcesUsed'/,
    },
    {
      name: 'non-HTTPS source url',
      boundaries: {
        cartographic_2021: {
          ...validCarto,
          sourcesUsed: [{ ...validCarto.sourcesUsed[0], url: 'http://geo.statcan.gc.ca/x' }],
        },
        digital_2021: validDigital,
      },
      match: /non-HTTPS url/,
    },
    {
      name: 'invalid source sha256',
      boundaries: {
        cartographic_2021: {
          ...validCarto,
          sourcesUsed: [{ ...validCarto.sourcesUsed[0], sha256: 'bad' }],
        },
        digital_2021: validDigital,
      },
      match: /invalid sha256/,
    },
    {
      name: 'missing fetchedAt',
      boundaries: {
        cartographic_2021: {
          ...validCarto,
          sourcesUsed: [{ ...validCarto.sourcesUsed[0], fetchedAt: '' }],
        },
        digital_2021: validDigital,
      },
      match: /missing fetchedAt/,
    },
    {
      name: 'wrong CRS for PBF source',
      boundaries: {
        cartographic_2021: {
          ...validCarto,
          sourcesUsed: [{ ...validCarto.sourcesUsed[0], crs: 'EPSG:4326' }],
        },
        digital_2021: validDigital,
      },
      match: /unexpected crs/,
    },
    {
      name: 'missing region coverage in sourcesUsed',
      boundaries: {
        cartographic_2021: {
          ...validCarto,
          sourcesUsed: [{ ...validCarto.sourcesUsed[0], regionCodes: ALL_13_REGIONS.filter((c) => c !== 'BC') }],
        },
        digital_2021: validDigital,
      },
      match: /missing coverage for regions: BC/,
    },
    {
      name: 'identical url across cartographic and digital',
      boundaries: { cartographic_2021: validCarto, digital_2021: { ...validDigital, url: validCarto.url } },
      match: /must be distinct.*url/,
    },
    {
      name: 'identical combinedSha256 across cartographic and digital',
      boundaries: { cartographic_2021: validCarto, digital_2021: { ...validDigital, combinedSha256: shaA } },
      match: /must be distinct.*combinedSha256/,
    },
  ];

  for (const tc of negativeCases) {
    const badBundle = makeEvidenceBundle(baseEv);
    badBundle.boundaries = tc.boundaries;
    assert.throws(
      () =>
        buildAuthoritativeVerificationReport({
          reviewReport: wrapReview([rec]),
          evidenceBundle: badBundle,
          reviewRunId: '51500133663',
          reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
          reviewJsonSha256: 'rev-sha',
          evidenceJsonSha256: 'ev-sha',
          expectedOverlapCount: 1,
        }),
      tc.match,
      `Expected failure for ${tc.name}`
    );
  }
});

