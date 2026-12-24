import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOverlapRecordLevelReview,
  renderConciseSummaryMarkdown,
  type SourceOverlapReport,
} from '../scripts/exportOverlapRecordReview.ts';

function makeSampleSourceReport(): SourceOverlapReport {
  return {
    schemaVersion: 1,
    source: {
      repository: 'hannanrathore/Roadahead',
      sourceRunId: '50920911899',
      actualHeadSha: 'b5a70f65806e75f7620b8d3c15b2d2108459260a',
      artifactName: 'roadahead-regional-osm-datasets',
      manifestSha256: 'abc123',
      combinedArchivesSha256: 'def456',
    },
    investigation1_multiPackOverlaps: {
      totals: {
        uniqueOverlappingOsmRecords: 3,
        extraDuplicateLocationCopies: 2,
        extraDuplicateExitCopies: 1,
      },
      records: [
        {
          osmKey: 'location:node/101',
          recordKind: 'location',
          osmElementType: 'node',
          osmElementId: 101,
          osmElementUrl: 'https://www.openstreetmap.org/node/101',
          idsByRegion: { ON: 'osm-node-101', QC: 'osm-node-101' },
          hasDifferingIds: false,
          hasDifferingCoords: false,
          maxCoordSpreadMeters: 0,
          hasDifferingCategory: false,
          hasDifferingName: false,
          hasDifferingTags: false,
          regions: ['ON', 'QC'],
          regionPairKey: 'ON-QC',
          category: 'fuel',
          categoryByRegion: { ON: 'fuel', QC: 'fuel' },
          name: 'Border Fuel',
          nameByRegion: { ON: 'Border Fuel', QC: 'Border Fuel' },
          provinceCodeByRegion: { ON: 'ON', QC: 'QC' },
          coordinates: { lat: 45.5, lng: -74.5 },
          exactSimplifiedPolygonRegions: ['ON', 'QC'],
          padded005PolygonRegions: ['ON', 'QC'],
          padded025PolygonRegions: ['ON', 'QC'],
          distanceToEachRegionEdgeKm: { ON: 0.2, QC: 0.2 },
          addrProvinceRaw: null,
          addrProvinceNormalized: null,
          firstPackWinsDefaultOrder: 'ON',
          firstPackWinsProvinceCode: 'ON',
          provinceCodeDependsOnQueryOrder: true,
          classification: 'border_straddle_shared_edge',
          reason: 'Coordinate falls inside multiple simplified regional polygons (ON, QC).',
          perRegion: [
            {
              regionCode: 'ON',
              id: 'osm-node-101',
              name: 'Border Fuel',
              category: 'fuel',
              provinceCodeField: 'ON',
              coordinates: { lat: 45.5, lng: -74.5 },
              insideAssignedSimplifiedPoly: true,
              insideAssignedStrictBox: true,
              passesAssignedBoxTolerance: true,
              distanceToAssignedPolyEdgeKm: 0.2,
              osmTagsHash: 'h1',
            },
            {
              regionCode: 'QC',
              id: 'osm-node-101',
              name: 'Border Fuel',
              category: 'fuel',
              provinceCodeField: 'QC',
              coordinates: { lat: 45.5, lng: -74.5 },
              insideAssignedSimplifiedPoly: true,
              insideAssignedStrictBox: true,
              passesAssignedBoxTolerance: true,
              distanceToAssignedPolyEdgeKm: 0.2,
              osmTagsHash: 'h1',
            },
          ],
          osmTags: { amenity: 'fuel', name: 'Border Fuel', 'addr:province': 'ON', 'addr:state': 'QC' },
        },
        {
          osmKey: 'location:way/202',
          recordKind: 'location',
          osmElementType: 'way',
          osmElementId: 202,
          osmElementUrl: 'https://www.openstreetmap.org/way/202',
          idsByRegion: { NL: 'osm-way-202', QC: 'osm-way-202' },
          hasDifferingIds: false,
          hasDifferingCoords: false,
          maxCoordSpreadMeters: 0,
          hasDifferingCategory: false,
          hasDifferingName: false,
          hasDifferingTags: false,
          regions: ['NL', 'QC'],
          regionPairKey: 'NL-QC',
          category: 'rest_area',
          categoryByRegion: { NL: 'rest_area', QC: 'rest_area' },
          name: 'Labrador Border Stop',
          nameByRegion: { NL: 'Labrador Border Stop', QC: 'Labrador Border Stop' },
          provinceCodeByRegion: { NL: 'NL', QC: 'QC' },
          coordinates: { lat: 51.45, lng: -57.15 },
          exactSimplifiedPolygonRegions: ['NL'],
          padded005PolygonRegions: ['NL', 'QC'],
          padded025PolygonRegions: ['NL', 'QC'],
          distanceToEachRegionEdgeKm: { NL: 8.5, QC: 8.5 },
          addrProvinceRaw: null,
          addrProvinceNormalized: null,
          firstPackWinsDefaultOrder: 'QC',
          firstPackWinsProvinceCode: 'QC',
          provinceCodeDependsOnQueryOrder: true,
          classification: 'possible_wrong_regional_assignment',
          reason: 'Resolves inside NL simplified polygon, while copy in [QC] lies 8.50 km outside.',
          perRegion: [
            {
              regionCode: 'NL',
              id: 'osm-way-202',
              name: 'Labrador Border Stop',
              category: 'rest_area',
              provinceCodeField: 'NL',
              coordinates: { lat: 51.45, lng: -57.15 },
              insideAssignedSimplifiedPoly: true,
              insideAssignedStrictBox: true,
              passesAssignedBoxTolerance: true,
              distanceToAssignedPolyEdgeKm: 8.5,
              osmTagsHash: 'h2',
            },
            {
              regionCode: 'QC',
              id: 'osm-way-202',
              name: 'Labrador Border Stop',
              category: 'rest_area',
              provinceCodeField: 'QC',
              coordinates: { lat: 51.45, lng: -57.15 },
              insideAssignedSimplifiedPoly: false,
              insideAssignedStrictBox: false,
              passesAssignedBoxTolerance: true,
              distanceToAssignedPolyEdgeKm: 8.5,
              osmTagsHash: 'h2',
            },
          ],
          osmTags: { highway: 'rest_area', name: 'Labrador Border Stop' },
        },
        {
          osmKey: 'exit:node/303',
          recordKind: 'exit',
          osmElementType: 'node',
          osmElementId: 303,
          osmElementUrl: 'https://www.openstreetmap.org/node/303',
          idsByRegion: { AB: 'exit-node-303', BC: 'exit-node-303' },
          hasDifferingIds: false,
          hasDifferingCoords: false,
          maxCoordSpreadMeters: 0,
          hasDifferingCategory: false,
          hasDifferingName: false,
          hasDifferingTags: false,
          regions: ['AB', 'BC'],
          regionPairKey: 'AB-BC',
          category: 'motorway_junction',
          categoryByRegion: { AB: 'motorway_junction', BC: 'motorway_junction' },
          name: 'Exit 1',
          nameByRegion: { AB: 'Exit 1', BC: 'Exit 1' },
          provinceCodeByRegion: { AB: null, BC: null },
          coordinates: { lat: 52.88, lng: -118.55 },
          exactSimplifiedPolygonRegions: ['AB'],
          padded005PolygonRegions: ['AB', 'BC'],
          padded025PolygonRegions: ['AB', 'BC'],
          distanceToEachRegionEdgeKm: { AB: 2.0, BC: 2.0 },
          addrProvinceRaw: null,
          addrProvinceNormalized: null,
          firstPackWinsDefaultOrder: 'AB',
          firstPackWinsProvinceCode: 'AB',
          provinceCodeDependsOnQueryOrder: false,
          classification: 'extraction_buffer_overlap',
          reason: 'Inside AB simplified polygon and within 2.00 km of [BC].',
          perRegion: [],
          osmTags: { highway: 'motorway_junction', ref: '1' },
        },
      ],
    },
    investigation2_suspectedMisassignments: {
      records: [
        {
          assignedRegion: 'QC',
          recordKind: 'location',
          osmElementType: 'way',
          osmElementId: 202,
          id: 'osm-way-202',
          classification: 'Confirmed wrong regional assignment',
          confidence: 'high',
          authoritativeBoundaryChecks: {
            resolvedProvinceCode: 'NL',
            resolvedSource: 'cartographic_2021',
          },
        },
      ],
    },
  };
}

test('buildOverlapRecordLevelReview groups by pair, preserves exact-once count, labels unavailable fields, and cross-references investigation2', () => {
  const report = buildOverlapRecordLevelReview({
    sourceReport: makeSampleSourceReport(),
    investigationRunId: '51438363402',
    investigationArtifactName: 'roadahead-overlap-investigation-50920911899',
    inputJsonSha256: 'deadbeef',
    expectedDatasetRunId: '50920911899',
    expectedOverlapCount: 3,
  });

  assert.equal(report.validation.allRecordsPresentExactlyOnce, true);
  assert.equal(report.validation.exportedUniqueRecordsCount, 3);
  assert.equal(report.validation.duplicatesInOutput, 0);
  assert.equal(report.summary.totalRegionPairs, 3);

  // Record with no inv2 match reports unavailable confidence honestly (never invented)
  const abBc = report.recordsByRegionPair['AB-BC'][0];
  assert.equal(abBc.preliminaryClassification.confidence, null);
  assert.equal(abBc.preliminaryClassification.confidenceStatus, 'unavailable_in_source_artifact');
  assert.equal(abBc.preliminaryClassification.status, 'preliminary_unconfirmed');
  assert.equal(abBc.geometryInfo.authoritativeBoundaryGeometryAvailable, false);
  assert.equal(abBc.geometryInfo.fullOsmGeometryAvailable, false);

  // Intra-record addr:province vs addr:state conflict is surfaced
  const onQc = report.recordsByRegionPair['ON-QC'][0];
  assert.equal(onQc.addressAndProvinceTags.hasIntraRecordProvinceStateConflict, true);
  assert.ok(onQc.evidence.contradictingOrLimiting.some((e) => e.includes('Conflicting tags')));

  // Way element flags representative-point limitation and cross-references inv2 StatCan result
  const nlQc = report.recordsByRegionPair['NL-QC'][0];
  assert.equal(nlQc.geometryInfo.representation, 'representative_point_only_no_full_geometry');
  assert.equal(nlQc.preliminaryClassification.confidence, 'high');
  assert.equal(
    nlQc.preliminaryClassification.confidenceStatus,
    'cross_referenced_from_investigation2'
  );
  assert.equal(nlQc.geometryInfo.authoritativeBoundaryGeometryAvailable, true);
  assert.ok(nlQc.evidence.contradictingOrLimiting.some((e) => e.includes('multiple packs')));

  // Concise summary contains counts and artifact pointer, NOT individual record IDs
  const md = renderConciseSummaryMarkdown(report, 'roadahead-overlap-record-review-51438363402');
  assert.ok(md.includes('roadahead-overlap-record-review-51438363402'));
  assert.ok(md.includes('preliminary and unconfirmed'));
  assert.ok(!md.includes('Labrador Border Stop'));
});

test('buildOverlapRecordLevelReview fails loudly on duplicate keys, count mismatch, or run ID mismatch', () => {
  const dup = makeSampleSourceReport();
  dup.investigation1_multiPackOverlaps.records.push(dup.investigation1_multiPackOverlaps.records[0]);
  dup.investigation1_multiPackOverlaps.totals.uniqueOverlappingOsmRecords = 4;
  assert.throws(
    () =>
      buildOverlapRecordLevelReview({
        sourceReport: dup,
        investigationRunId: '51438363402',
        investigationArtifactName: 'art',
        inputJsonSha256: 'hash',
      }),
    /Duplicate osmKey/
  );

  assert.throws(
    () =>
      buildOverlapRecordLevelReview({
        sourceReport: makeSampleSourceReport(),
        investigationRunId: '51438363402',
        investigationArtifactName: 'art',
        inputJsonSha256: 'hash',
        expectedOverlapCount: 806,
      }),
    /Expected 806/
  );

  assert.throws(
    () =>
      buildOverlapRecordLevelReview({
        sourceReport: makeSampleSourceReport(),
        investigationRunId: '51438363402',
        investigationArtifactName: 'art',
        inputJsonSha256: 'hash',
        expectedDatasetRunId: '99999999999',
      }),
    /Source dataset run ID mismatch/
  );
});
