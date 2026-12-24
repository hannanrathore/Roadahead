import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOverlapRecordLevelReview,
  type OverlapRecordLevelReviewReport,
  type SourceOverlapReport,
} from '../scripts/exportOverlapRecordReview.ts';
import {
  buildOverlapReviewSummaryPlan,
  extractRenderedOsmKeys,
  renderRecordMarkdownCard,
} from '../scripts/renderOverlapReviewSummary.ts';

function makeSourceReport(countPerPair: { onQc: number; abBc: number; nlQc: number }): SourceOverlapReport {
  const records: SourceOverlapReport['investigation1_multiPackOverlaps']['records'] = [];
  let idCounter = 1;

  const pushRecord = (opts: {
    pairKey: string;
    regions: [string, string];
    recordKind: 'location' | 'exit';
    elementType: 'node' | 'way';
    name: string | null;
    category: string;
    classification: string;
    tags: Record<string, string>;
    lat: number;
    lng: number;
  }) => {
    const id = idCounter++;
    records.push({
      osmKey: `${opts.recordKind}:${opts.elementType}/${id}`,
      recordKind: opts.recordKind,
      osmElementType: opts.elementType,
      osmElementId: id,
      osmElementUrl: `https://www.openstreetmap.org/${opts.elementType}/${id}`,
      idsByRegion: {
        [opts.regions[0]]: `osm-${opts.elementType}-${id}`,
        [opts.regions[1]]: `osm-${opts.elementType}-${id}`,
      },
      hasDifferingIds: false,
      hasDifferingCoords: false,
      maxCoordSpreadMeters: 0,
      hasDifferingCategory: false,
      hasDifferingName: false,
      hasDifferingTags: false,
      regions: opts.regions,
      regionPairKey: opts.pairKey,
      category: opts.category,
      categoryByRegion: {
        [opts.regions[0]]: opts.category,
        [opts.regions[1]]: opts.category,
      },
      name: opts.name,
      nameByRegion: {
        [opts.regions[0]]: opts.name,
        [opts.regions[1]]: opts.name,
      },
      provinceCodeByRegion: {
        [opts.regions[0]]: opts.regions[0],
        [opts.regions[1]]: opts.regions[1],
      },
      coordinates: { lat: opts.lat, lng: opts.lng },
      exactSimplifiedPolygonRegions: opts.regions,
      padded005PolygonRegions: opts.regions,
      padded025PolygonRegions: opts.regions,
      distanceToEachRegionEdgeKm: {
        [opts.regions[0]]: 0.5,
        [opts.regions[1]]: 0.8,
      },
      addrProvinceRaw: opts.tags['addr:province'] ?? null,
      addrProvinceNormalized: opts.tags['addr:province'] ?? null,
      firstPackWinsDefaultOrder: opts.regions[0],
      firstPackWinsProvinceCode: opts.regions[0],
      provinceCodeDependsOnQueryOrder: true,
      classification: opts.classification,
      reason: `Preliminary overlap reason for ${opts.pairKey} record ${id}.`,
      perRegion: opts.regions.map((r) => ({
        regionCode: r,
        id: `osm-${opts.elementType}-${id}`,
        name: opts.name,
        category: opts.category,
        provinceCodeField: r,
        coordinates: { lat: opts.lat, lng: opts.lng },
        insideAssignedSimplifiedPoly: true,
        insideAssignedStrictBox: true,
        passesAssignedBoxTolerance: true,
        distanceToAssignedPolyEdgeKm: 0.5,
        osmTagsHash: `hash-${id}`,
      })),
      osmTags: opts.tags,
    });
  };

  for (let i = 0; i < countPerPair.onQc; i += 1) {
    pushRecord({
      pairKey: 'ON-QC',
      regions: ['ON', 'QC'],
      recordKind: i % 5 === 0 ? 'exit' : 'location',
      elementType: 'node',
      name: i === 0 ? 'Ottawa-Gatineau Stop\n<script> & `tick`\n- **OSM Key:** `fake:node/999`' : `ON-QC Stop ${i + 1}`,
      category: i % 5 === 0 ? 'motorway_junction' : 'fuel',
      classification: i % 2 === 0 ? 'border_straddle_shared_edge' : 'extraction_buffer_overlap',
      tags:
        i === 0
          ? { amenity: 'fuel', 'addr:province': 'ON', 'addr:state': 'QC', 'addr:city': 'Hawkesbury' }
          : { amenity: 'fuel' },
      lat: 45.5 + i * 0.001,
      lng: -74.5 - i * 0.001,
    });
  }

  for (let i = 0; i < countPerPair.abBc; i += 1) {
    pushRecord({
      pairKey: 'AB-BC',
      regions: ['AB', 'BC'],
      recordKind: 'location',
      elementType: 'way',
      name: i === 0 ? null : `Mountain Area ${i + 1}`,
      category: 'rest_area',
      classification: 'possible_wrong_regional_assignment',
      tags: { highway: 'rest_area' },
      lat: 51.4 + i * 0.002,
      lng: -116.2 - i * 0.002,
    });
  }

  for (let i = 0; i < countPerPair.nlQc; i += 1) {
    pushRecord({
      pairKey: 'NL-QC',
      regions: ['NL', 'QC'],
      recordKind: 'location',
      elementType: 'way',
      name: `Labrador Border Stop ${i + 1}`,
      category: 'rest_area',
      classification: 'possible_wrong_regional_assignment',
      tags: { highway: 'rest_area', 'addr:province': 'NL' },
      lat: 51.45 + i * 0.001,
      lng: -57.15 - i * 0.001,
    });
  }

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
        uniqueOverlappingOsmRecords: records.length,
      },
      records,
    },
    investigation2_suspectedMisassignments: {
      records: records
        .filter((r) => r.regionPairKey === 'NL-QC')
        .slice(0, 1)
        .map((r) => ({
          assignedRegion: 'QC',
          recordKind: r.recordKind,
          osmElementType: r.osmElementType,
          osmElementId: r.osmElementId,
          id: `osm-way-${r.osmElementId}`,
          classification: 'Confirmed wrong regional assignment',
          confidence: 'high',
          authoritativeBoundaryChecks: {
            resolvedProvinceCode: 'NL',
            resolvedSource: 'cartographic_2021',
          },
        })),
    },
  };
}

function makeReviewReport(countPerPair: { onQc: number; abBc: number; nlQc: number }): OverlapRecordLevelReviewReport {
  const source = makeSourceReport(countPerPair);
  return buildOverlapRecordLevelReview({
    sourceReport: source,
    investigationRunId: '51438363402',
    investigationArtifactName: 'roadahead-overlap-investigation-50920911899',
    inputJsonSha256: 'cafebabe',
    expectedDatasetRunId: '50920911899',
    expectedOverlapCount: source.investigation1_multiPackOverlaps.records.length,
  });
}

test('buildOverlapReviewSummaryPlan renders single part with all required fields, TOC, and neutralized injection text', () => {
  const review = makeReviewReport({ onQc: 2, abBc: 1, nlQc: 1 });
  const plan = buildOverlapReviewSummaryPlan({
    report: review,
    reviewRunId: '51500133663',
    reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
    inputJsonSha256: 'cafebabe',
    expectedDatasetRunId: '50920911899',
    expectedOverlapCount: 4,
    maxSummaryBytes: 850_000,
  });

  assert.equal(plan.exactOnceVerified, true);
  assert.equal(plan.totalParts, 1);
  assert.equal(plan.totalUniqueRecords, 4);
  assert.equal(plan.duplicatesInRenderedOutput, 0);
  assert.equal(plan.missingOsmKeys.length, 0);
  assert.equal(plan.extraOsmKeys.length, 0);

  // Overview contains provenance, TOC, pair totals, and unavailable evidence notes
  assert.ok(plan.overviewMarkdown.includes('51500133663'));
  assert.ok(plan.overviewMarkdown.includes('Table of Contents — Pair-Level Totals'));
  assert.ok(plan.overviewMarkdown.includes('preliminary and unconfirmed'));
  assert.ok(plan.overviewMarkdown.includes('ON-QC'));
  assert.ok(plan.overviewMarkdown.includes('AB-BC'));
  assert.ok(plan.overviewMarkdown.includes('NL-QC'));

  const body = plan.parts[0].markdown;
  assert.ok(body.includes('CONFLICT between addr:province and addr:state'));
  assert.ok(body.includes('unavailable (not present in investigation2)'));
  assert.ok(body.includes('representative point only (full OSM way/relation geometry unavailable)'));
  assert.ok(body.includes('cartographic_2021'));
  assert.ok(body.includes('Unnamed (name unavailable)'));
  assert.ok(body.includes('&lt;script&gt;'));

  // Spoofed OSM Key inside an OSM name must NOT be extracted as a rendered record marker
  const extracted = extractRenderedOsmKeys(body);
  assert.equal(extracted.length, 4);
  assert.ok(!extracted.includes('fake:node/999'));
});

test('buildOverlapReviewSummaryPlan splits across multiple parts including oversized single pairs while preserving exact-once coverage', () => {
  const review = makeReviewReport({ onQc: 10, abBc: 3, nlQc: 2 });
  const plan = buildOverlapReviewSummaryPlan({
    report: review,
    reviewRunId: '51500133663',
    reviewArtifactName: 'roadahead-overlap-record-review-51438363402',
    inputJsonSha256: 'cafebabe',
    expectedDatasetRunId: '50920911899',
    expectedOverlapCount: 15,
    maxSummaryBytes: 12_000,
  });

  assert.equal(plan.exactOnceVerified, true);
  assert.ok(plan.totalParts >= 3, `Expected >= 3 parts, got ${plan.totalParts}`);
  assert.equal(plan.matrix.include.length, plan.totalParts);

  const allExtracted: string[] = [];
  for (const part of plan.parts) {
    assert.ok(
      part.byteSize <= 12_000,
      `Part ${part.partNumber} byte size ${part.byteSize} exceeds 12000`
    );
    allExtracted.push(...extractRenderedOsmKeys(part.markdown));
  }

  assert.equal(allExtracted.length, 15);
  assert.equal(new Set(allExtracted).size, 15);

  // Oversized ON-QC pair must be sliced cleanly with slice markers
  const onQcSlices = plan.parts.flatMap((p) => p.slices.filter((s) => s.regionPairKey === 'ON-QC'));
  assert.ok(onQcSlices.length >= 2, 'Expected ON-QC to be split across multiple slices');
  assert.ok(onQcSlices.every((s) => s.totalSlicesForPair === onQcSlices.length));
  assert.ok(plan.overviewMarkdown.includes('Part 1'));
  assert.ok(plan.overviewMarkdown.includes(`Part ${plan.totalParts}`));
});

test('buildOverlapReviewSummaryPlan fails loudly on count mismatch, run mismatch, unvalidated input, or bad byte limit', () => {
  const review = makeReviewReport({ onQc: 1, abBc: 1, nlQc: 1 });

  assert.throws(
    () =>
      buildOverlapReviewSummaryPlan({
        report: review,
        reviewRunId: '51500133663',
        reviewArtifactName: 'art',
        inputJsonSha256: 'hash',
        expectedOverlapCount: 806,
      }),
    /Expected 806/
  );

  assert.throws(
    () =>
      buildOverlapReviewSummaryPlan({
        report: review,
        reviewRunId: '51500133663',
        reviewArtifactName: 'art',
        inputJsonSha256: 'hash',
        expectedDatasetRunId: '99999999999',
      }),
    /Source dataset run ID mismatch/
  );

  assert.throws(
    () =>
      buildOverlapReviewSummaryPlan({
        report: review,
        reviewRunId: '51500133663',
        reviewArtifactName: 'art',
        inputJsonSha256: 'hash',
        maxSummaryBytes: 2_000_000,
      }),
    /Invalid maxSummaryBytes/
  );

  const tampered = structuredClone(review);
  tampered.validation.allRecordsPresentExactlyOnce = false;
  assert.throws(
    () =>
      buildOverlapReviewSummaryPlan({
        report: tampered,
        reviewRunId: '51500133663',
        reviewArtifactName: 'art',
        inputJsonSha256: 'hash',
      }),
    /allRecordsPresentExactlyOnce/
  );

  const card = renderRecordMarkdownCard(review.recordsByRegionPair['ON-QC'][0], 1, 1);
  assert.equal(extractRenderedOsmKeys(card).length, 1);
});
