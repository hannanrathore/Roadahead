import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalizeProvinceCode } from '../src/data/canadianRegions.ts';

interface SourcePerRegionSnapshot {
  regionCode: string;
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

interface SourceOverlapRecord {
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
  regions: string[];
  regionPairKey: string;
  category: string;
  categoryByRegion: Record<string, string>;
  name: string | null;
  nameByRegion: Record<string, string | null>;
  provinceCodeByRegion: Record<string, string | null>;
  coordinates: { lat: number; lng: number };
  exactSimplifiedPolygonRegions: string[];
  padded005PolygonRegions: string[];
  padded025PolygonRegions: string[];
  distanceToEachRegionEdgeKm: Record<string, number>;
  addrProvinceRaw: string | null;
  addrProvinceNormalized: string | null;
  firstPackWinsDefaultOrder: string;
  firstPackWinsProvinceCode: string | null;
  provinceCodeDependsOnQueryOrder: boolean;
  classification: string;
  reason: string;
  perRegion: SourcePerRegionSnapshot[];
  osmTags: Record<string, string>;
}

interface SourceMisassignmentRecord {
  assignedRegion: string;
  recordKind: 'location' | 'exit';
  osmElementType: string;
  osmElementId: number | null;
  id: string;
  classification: string;
  confidence: string;
  authoritativeBoundaryChecks?: {
    resolvedProvinceCode: string | null;
    resolvedSource: string;
    cartographic2021?: { status: string; pruid?: string | null; prname?: string | null };
    digital2021?: { status: string; pruid?: string | null; prname?: string | null } | null;
  };
}

export interface SourceOverlapReport {
  schemaVersion: number;
  generatedAt?: string;
  source?: {
    repository?: string;
    sourceRunId?: string;
    expectedCommit?: string | null;
    actualHeadSha?: string | null;
    artifactName?: string;
    artifactDigest?: string | null;
    manifestSha256?: string;
    combinedArchivesSha256?: string;
    isLocalBaselineDryRun?: boolean;
  };
  investigation1_multiPackOverlaps: {
    totals: {
      uniqueOverlappingOsmRecords: number;
      extraDuplicateLocationCopies?: number;
      extraDuplicateExitCopies?: number;
    };
    byClassification?: Record<string, number>;
    records: SourceOverlapRecord[];
  };
  investigation2_suspectedMisassignments?: {
    records?: SourceMisassignmentRecord[];
  };
}

export interface CompactOverlapReviewRecord {
  osmKey: string;
  recordKind: 'location' | 'exit';
  osmElementType: string;
  osmElementId: number | null;
  osmElementUrl: string | null;
  name: string | null;
  category: string;
  coordinates: { lat: number; lng: number };
  regionalPacks: string[];
  regionPairKey: string;
  crossPackConsistency: {
    hasDifferingIds: boolean;
    hasDifferingCoords: boolean;
    maxCoordSpreadMeters: number;
    hasDifferingCategory: boolean;
    hasDifferingName: boolean;
    hasDifferingTags: boolean;
    idsByRegion: Record<string, string>;
    provinceCodeByRegion: Record<string, string | null>;
  };
  addressAndProvinceTags: {
    addrProvinceRaw: string | null;
    addrProvinceNormalized: string | null;
    addrStateRaw: string | null;
    addrStateNormalized: string | null;
    hasIntraRecordProvinceStateConflict: boolean;
    relevantTags: Record<string, string>;
  };
  geometryInfo: {
    representation: 'point_node' | 'representative_point_only_no_full_geometry';
    fullOsmGeometryAvailable: false;
    authoritativeBoundaryGeometryAvailable: boolean;
    exactSimplifiedPolygonRegions: string[];
    padded005PolygonRegions: string[];
    padded025PolygonRegions: string[];
    distanceToEachSimplifiedRegionEdgeKm: Record<string, number>;
    perRegionBoxChecks: Array<{
      regionCode: string;
      insideAssignedSimplifiedPoly: boolean;
      insideAssignedStrictBox: boolean;
      passesAssignedBoxTolerance: boolean;
      distanceToAssignedPolyEdgeKm: number;
    }>;
  };
  preliminaryClassification: {
    label: string;
    status: 'preliminary_unconfirmed';
    confidence: string | null;
    confidenceStatus: 'unavailable_in_source_artifact' | 'cross_referenced_from_investigation2';
    sourceReason: string;
    investigation2CrossReference: {
      matchedAssignedRegions: string[];
      classification: string;
      confidence: string;
      authoritativeResolvedProvince: string | null;
      authoritativeSource: string;
    } | null;
  };
  evidence: {
    supporting: string[];
    contradictingOrLimiting: string[];
  };
}

export interface OverlapRecordLevelReviewReport {
  schemaVersion: 1;
  reportMode: 'read_only_overlap_record_level_review';
  generatedAt: string;
  sourceProvenance: {
    investigationRunId: string;
    investigationArtifactName: string;
    inputJsonSha256: string;
    datasetSourceRunId: string | null;
    datasetCommitSha: string | null;
    datasetManifestSha256: string | null;
    datasetCombinedArchivesSha256: string | null;
    sourceArtifactDigest: string | null;
  };
  unavailableFieldsNotice: string[];
  validation: {
    sourceTotalsReported: number;
    sourceRecordsCount: number;
    exportedUniqueRecordsCount: number;
    duplicatesInOutput: number;
    missingOsmKeys: string[];
    extraOsmKeys: string[];
    allRecordsPresentExactlyOnce: boolean;
  };
  summary: {
    totalUniqueOverlappingRecords: number;
    totalRegionPairs: number;
    byRecordKind: Record<string, number>;
    byOsmElementType: Record<string, number>;
    byPreliminaryClassification: Record<string, number>;
    pairCounts: Array<{
      regionPairKey: string;
      total: number;
      locations: number;
      exits: number;
      byPreliminaryClassification: Record<string, number>;
    }>;
  };
  recordsByRegionPair: Record<string, CompactOverlapReviewRecord[]>;
}

const RELEVANT_TAG_KEYS = [
  'addr:province',
  'addr:state',
  'addr:city',
  'addr:town',
  'addr:village',
  'addr:municipality',
  'addr:postcode',
  'addr:street',
  'addr:housenumber',
  'addr:country',
  'is_in',
  'is_in:province',
  'is_in:state',
  'boundary',
  'protection_title',
  'operator',
  'brand',
  'highway',
  'ref',
];

function inc(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function mdCell(value: unknown): string {
  return String(value ?? '—')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function buildOverlapRecordLevelReview(params: {
  sourceReport: SourceOverlapReport;
  investigationRunId: string;
  investigationArtifactName: string;
  inputJsonSha256: string;
  expectedDatasetRunId?: string;
  expectedOverlapCount?: number;
}): OverlapRecordLevelReviewReport {
  const {
    sourceReport,
    investigationRunId,
    investigationArtifactName,
    inputJsonSha256,
    expectedDatasetRunId,
    expectedOverlapCount,
  } = params;

  const inv1 = sourceReport?.investigation1_multiPackOverlaps;
  if (!inv1 || !Array.isArray(inv1.records)) {
    throw new Error('Source JSON is missing investigation1_multiPackOverlaps.records array.');
  }

  const actualDatasetRunId = sourceReport.source?.sourceRunId ?? null;
  if (expectedDatasetRunId && actualDatasetRunId !== expectedDatasetRunId) {
    throw new Error(
      `Source dataset run ID mismatch: expected "${expectedDatasetRunId}", found "${String(actualDatasetRunId)}".`
    );
  }

  const sourceRecords = inv1.records;
  const reportedTotal = inv1.totals?.uniqueOverlappingOsmRecords;
  if (typeof reportedTotal !== 'number' || reportedTotal !== sourceRecords.length) {
    throw new Error(
      `Source JSON internal mismatch: totals.uniqueOverlappingOsmRecords (${String(reportedTotal)}) != records.length (${sourceRecords.length}).`
    );
  }

  if (expectedOverlapCount !== undefined && sourceRecords.length !== expectedOverlapCount) {
    throw new Error(
      `Expected ${expectedOverlapCount} overlapping records, found ${sourceRecords.length} in source artifact.`
    );
  }

  // Index optional Investigation 2 cross-references strictly by OSM element identity
  const inv2ByOsmKey = new Map<string, SourceMisassignmentRecord[]>();
  for (const m of sourceReport.investigation2_suspectedMisassignments?.records ?? []) {
    const key = `${m.recordKind}:${m.osmElementType}/${m.osmElementId ?? m.id}`;
    const list = inv2ByOsmKey.get(key);
    if (list) list.push(m);
    else inv2ByOsmKey.set(key, [m]);
  }

  const seenSourceKeys = new Set<string>();
  const duplicateSourceKeys: string[] = [];
  const recordsByRegionPair: Record<string, CompactOverlapReviewRecord[]> = {};
  const byRecordKind: Record<string, number> = {};
  const byOsmElementType: Record<string, number> = {};
  const byPreliminaryClassification: Record<string, number> = {};

  for (const rec of sourceRecords) {
    if (seenSourceKeys.has(rec.osmKey)) {
      duplicateSourceKeys.push(rec.osmKey);
      continue;
    }
    seenSourceKeys.add(rec.osmKey);

    const tags = rec.osmTags ?? {};
    const relevantTags: Record<string, string> = {};
    for (const k of RELEVANT_TAG_KEYS) {
      if (tags[k] !== undefined && tags[k] !== '') {
        relevantTags[k] = tags[k];
      }
    }

    const addrProvRaw = tags['addr:province'] ?? rec.addrProvinceRaw ?? null;
    const addrProvNorm = normalizeProvinceCode(addrProvRaw);
    const addrStateRaw = tags['addr:state'] ?? null;
    const addrStateNorm = normalizeProvinceCode(addrStateRaw);
    const hasIntraRecordConflict = Boolean(
      addrProvNorm && addrStateNorm && addrProvNorm !== addrStateNorm
    );

    const inv2Matches = inv2ByOsmKey.get(rec.osmKey) ?? [];
    const primaryInv2 = inv2Matches[0] ?? null;
    const inv2AuthProv =
      primaryInv2?.authoritativeBoundaryChecks?.resolvedProvinceCode ?? null;
    const hasAuthoritativeCheck = Boolean(
      primaryInv2?.authoritativeBoundaryChecks &&
        primaryInv2.authoritativeBoundaryChecks.resolvedSource !== 'none'
    );

    const supporting: string[] = [rec.reason];
    const contradictingOrLimiting: string[] = [];

    if (addrProvNorm && !hasIntraRecordConflict) {
      supporting.push(`OSM addr:province="${addrProvRaw}" normalizes to ${addrProvNorm}.`);
    } else if (addrStateNorm && !hasIntraRecordConflict) {
      supporting.push(`OSM addr:state="${addrStateRaw}" normalizes to ${addrStateNorm}.`);
    } else if (hasIntraRecordConflict) {
      contradictingOrLimiting.push(
        `Conflicting tags on record: addr:province="${addrProvRaw}" (${addrProvNorm}) vs addr:state="${addrStateRaw}" (${addrStateNorm}).`
      );
    } else {
      contradictingOrLimiting.push(
        'No reliable addr:province or addr:state tag present in source OSM tags.'
      );
    }

    if (rec.osmElementType !== 'node') {
      contradictingOrLimiting.push(
        `OSM element is a ${rec.osmElementType}; only a single representative coordinate is stored in the artifact (full polygon/line geometry unavailable).`
      );
    }

    if (!hasAuthoritativeCheck) {
      contradictingOrLimiting.push(
        'Authoritative provincial/territorial boundary check (e.g., Statistics Canada 2021) is unavailable in the source artifact for this overlap record; geometry relies on simplified polygons.'
      );
    } else if (inv2AuthProv) {
      supporting.push(
        `Cross-referenced Investigation 2 StatCan 2021 check (${primaryInv2!.authoritativeBoundaryChecks!.resolvedSource}) returned ${inv2AuthProv}.`
      );
    }

    if (rec.exactSimplifiedPolygonRegions.length === 0) {
      contradictingOrLimiting.push(
        'Coordinate falls outside all simplified regional polygons (possible coastal/border geometry omission).'
      );
    } else if (rec.exactSimplifiedPolygonRegions.length > 1) {
      contradictingOrLimiting.push(
        `Coordinate falls inside multiple simplified regional polygons (${rec.exactSimplifiedPolygonRegions.join(', ')}).`
      );
    }

    if (
      rec.classification === 'possible_wrong_regional_assignment' &&
      rec.regions.length > 1
    ) {
      contradictingOrLimiting.push(
        `Record appears in multiple packs (${rec.regions.join(', ')}); presence in an adjacent pack may reflect extraction-buffer overlap rather than a wrong canonical province.`
      );
    }

    const allInsideStrictBox =
      rec.perRegion.length > 0 && rec.perRegion.every((p) => p.insideAssignedStrictBox);
    if (rec.classification === 'possible_wrong_regional_assignment' && allInsideStrictBox) {
      contradictingOrLimiting.push(
        'All regional copies lie inside their respective strict bounding boxes.'
      );
    }

    const compact: CompactOverlapReviewRecord = {
      osmKey: rec.osmKey,
      recordKind: rec.recordKind,
      osmElementType: rec.osmElementType,
      osmElementId: rec.osmElementId,
      osmElementUrl: rec.osmElementUrl,
      name: rec.name,
      category: rec.category,
      coordinates: rec.coordinates,
      regionalPacks: [...rec.regions].sort(),
      regionPairKey: rec.regionPairKey,
      crossPackConsistency: {
        hasDifferingIds: rec.hasDifferingIds,
        hasDifferingCoords: rec.hasDifferingCoords,
        maxCoordSpreadMeters: rec.maxCoordSpreadMeters,
        hasDifferingCategory: rec.hasDifferingCategory,
        hasDifferingName: rec.hasDifferingName,
        hasDifferingTags: rec.hasDifferingTags,
        idsByRegion: rec.idsByRegion,
        provinceCodeByRegion: rec.provinceCodeByRegion,
      },
      addressAndProvinceTags: {
        addrProvinceRaw: addrProvRaw,
        addrProvinceNormalized: addrProvNorm,
        addrStateRaw,
        addrStateNormalized: addrStateNorm,
        hasIntraRecordProvinceStateConflict: hasIntraRecordConflict,
        relevantTags,
      },
      geometryInfo: {
        representation:
          rec.osmElementType === 'node'
            ? 'point_node'
            : 'representative_point_only_no_full_geometry',
        fullOsmGeometryAvailable: false,
        authoritativeBoundaryGeometryAvailable: hasAuthoritativeCheck,
        exactSimplifiedPolygonRegions: rec.exactSimplifiedPolygonRegions,
        padded005PolygonRegions: rec.padded005PolygonRegions,
        padded025PolygonRegions: rec.padded025PolygonRegions,
        distanceToEachSimplifiedRegionEdgeKm: rec.distanceToEachRegionEdgeKm,
        perRegionBoxChecks: rec.perRegion.map((p) => ({
          regionCode: p.regionCode,
          insideAssignedSimplifiedPoly: p.insideAssignedSimplifiedPoly,
          insideAssignedStrictBox: p.insideAssignedStrictBox,
          passesAssignedBoxTolerance: p.passesAssignedBoxTolerance,
          distanceToAssignedPolyEdgeKm: p.distanceToAssignedPolyEdgeKm,
        })),
      },
      preliminaryClassification: {
        label: rec.classification,
        status: 'preliminary_unconfirmed',
        confidence: primaryInv2 ? primaryInv2.confidence : null,
        confidenceStatus: primaryInv2
          ? 'cross_referenced_from_investigation2'
          : 'unavailable_in_source_artifact',
        sourceReason: rec.reason,
        investigation2CrossReference: primaryInv2
          ? {
              matchedAssignedRegions: Array.from(
                new Set(inv2Matches.map((m) => m.assignedRegion))
              ).sort(),
              classification: primaryInv2.classification,
              confidence: primaryInv2.confidence,
              authoritativeResolvedProvince: inv2AuthProv,
              authoritativeSource:
                primaryInv2.authoritativeBoundaryChecks?.resolvedSource ?? 'none',
            }
          : null,
      },
      evidence: {
        supporting,
        contradictingOrLimiting,
      },
    };

    if (!recordsByRegionPair[rec.regionPairKey]) {
      recordsByRegionPair[rec.regionPairKey] = [];
    }
    recordsByRegionPair[rec.regionPairKey].push(compact);

    inc(byRecordKind, rec.recordKind);
    inc(byOsmElementType, rec.osmElementType);
    inc(byPreliminaryClassification, rec.classification);
  }

  if (duplicateSourceKeys.length > 0) {
    throw new Error(
      `Duplicate osmKey entries detected in source artifact: ${duplicateSourceKeys.slice(0, 10).join(', ')}`
    );
  }

  // Deterministic ordering within every regional pair and across pairs
  const orderedPairs: Record<string, CompactOverlapReviewRecord[]> = {};
  const pairCounts: OverlapRecordLevelReviewReport['summary']['pairCounts'] = [];
  const sortedPairEntries = Object.entries(recordsByRegionPair).sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
  );

  const exportedKeys = new Set<string>();
  const extraOsmKeys: string[] = [];
  let duplicatesInOutput = 0;

  for (const [pairKey, list] of sortedPairEntries) {
    list.sort(
      (a, b) =>
        a.preliminaryClassification.label.localeCompare(b.preliminaryClassification.label) ||
        a.osmKey.localeCompare(b.osmKey)
    );
    orderedPairs[pairKey] = list;

    let locations = 0;
    let exits = 0;
    const byCls: Record<string, number> = {};
    for (const item of list) {
      if (exportedKeys.has(item.osmKey)) duplicatesInOutput += 1;
      exportedKeys.add(item.osmKey);
      if (!seenSourceKeys.has(item.osmKey)) extraOsmKeys.push(item.osmKey);
      if (item.recordKind === 'location') locations += 1;
      else exits += 1;
      inc(byCls, item.preliminaryClassification.label);
    }

    pairCounts.push({
      regionPairKey: pairKey,
      total: list.length,
      locations,
      exits,
      byPreliminaryClassification: byCls,
    });
  }

  const missingOsmKeys = Array.from(seenSourceKeys).filter((k) => !exportedKeys.has(k));
  const allRecordsPresentExactlyOnce =
    duplicatesInOutput === 0 &&
    missingOsmKeys.length === 0 &&
    extraOsmKeys.length === 0 &&
    exportedKeys.size === sourceRecords.length;

  if (!allRecordsPresentExactlyOnce) {
    throw new Error(
      `Exact-once validation failed: exported=${exportedKeys.size}, source=${sourceRecords.length}, duplicates=${duplicatesInOutput}, missing=${missingOsmKeys.length}, extra=${extraOsmKeys.length}.`
    );
  }

  return {
    schemaVersion: 1,
    reportMode: 'read_only_overlap_record_level_review',
    generatedAt: new Date().toISOString(),
    sourceProvenance: {
      investigationRunId,
      investigationArtifactName,
      inputJsonSha256,
      datasetSourceRunId: actualDatasetRunId,
      datasetCommitSha: sourceReport.source?.actualHeadSha ?? sourceReport.source?.expectedCommit ?? null,
      datasetManifestSha256: sourceReport.source?.manifestSha256 ?? null,
      datasetCombinedArchivesSha256: sourceReport.source?.combinedArchivesSha256 ?? null,
      sourceArtifactDigest: sourceReport.source?.artifactDigest ?? null,
    },
    unavailableFieldsNotice: [
      'Preliminary overlap classifications in investigation1_multiPackOverlaps.records do NOT include a confidence field; confidence is reported as null unless cross-referenced from investigation2_suspectedMisassignments.records.',
      'Authoritative provincial/territorial boundary geometry (e.g., Statistics Canada 2021) is NOT computed for every overlap record in the source artifact; only simplified polygon checks exist unless cross-referenced from investigation2.',
      'Full OSM way/relation line or polygon geometry is unavailable in the source artifact; only a single representative coordinate is stored.',
      'All classifications remain preliminary and unconfirmed. No classification rules were changed and no records were moved, deleted, or reassigned.',
    ],
    validation: {
      sourceTotalsReported: reportedTotal,
      sourceRecordsCount: sourceRecords.length,
      exportedUniqueRecordsCount: exportedKeys.size,
      duplicatesInOutput,
      missingOsmKeys,
      extraOsmKeys,
      allRecordsPresentExactlyOnce,
    },
    summary: {
      totalUniqueOverlappingRecords: exportedKeys.size,
      totalRegionPairs: pairCounts.length,
      byRecordKind,
      byOsmElementType,
      byPreliminaryClassification,
      pairCounts,
    },
    recordsByRegionPair: orderedPairs,
  };
}

export function renderConciseSummaryMarkdown(
  report: OverlapRecordLevelReviewReport,
  outputArtifactName: string
): string {
  const md: string[] = [];
  md.push('# RoadAhead — Overlap Record-Level Review Summary');
  md.push('');
  md.push(`- **Investigation Run ID:** \`${report.sourceProvenance.investigationRunId}\``);
  md.push(`- **Source Investigation Artifact:** \`${report.sourceProvenance.investigationArtifactName}\``);
  md.push(`- **Source Dataset Run ID:** \`${report.sourceProvenance.datasetSourceRunId ?? 'unknown'}\``);
  md.push(`- **Source Input JSON SHA-256:** \`${report.sourceProvenance.inputJsonSha256}\``);
  md.push(`- **Detailed Output Artifact:** \`${outputArtifactName}\` (\`OVERLAP_RECORD_LEVEL_REVIEW.json\`)`);
  md.push(`- **Exact-Once Validation:** **${report.validation.allRecordsPresentExactlyOnce ? 'PASS' : 'FAIL'}** (${report.validation.exportedUniqueRecordsCount} / ${report.validation.sourceRecordsCount} records, duplicates=${report.validation.duplicatesInOutput}, missing=${report.validation.missingOsmKeys.length})`);
  md.push('');
  md.push('> All classifications below are **preliminary and unconfirmed**. No classification rules were changed and no records were deleted, moved, or reassigned.');
  md.push('');
  md.push('## Preliminary Classification Counts');
  md.push('');
  md.push('| Preliminary Classification | Count |');
  md.push('|---|---:|');
  for (const [k, v] of Object.entries(report.summary.byPreliminaryClassification).sort(
    (a, b) => b[1] - a[1]
  )) {
    md.push(`| \`${mdCell(k)}\` | ${v} |`);
  }
  md.push('');
  md.push('## Breakdown by Regional Pack Pair');
  md.push('');
  md.push('| Region Pair | Total | Locations | Exits | Possible Wrong | Border Straddle | Buffer Overlap | Uncertain |');
  md.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const pair of report.summary.pairCounts) {
    const c = pair.byPreliminaryClassification;
    md.push(
      `| \`${mdCell(pair.regionPairKey)}\` | ${pair.total} | ${pair.locations} | ${pair.exits} | ${c.possible_wrong_regional_assignment ?? 0} | ${c.border_straddle_shared_edge ?? 0} | ${c.extraction_buffer_overlap ?? 0} | ${c.uncertain_border_overlap ?? 0} |`
    );
  }
  md.push('');
  md.push(`- **Record kinds:** ${Object.entries(report.summary.byRecordKind).map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`);
  md.push(`- **OSM element types:** ${Object.entries(report.summary.byOsmElementType).map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`);
  md.push('');
  md.push('## Unavailable Evidence Notes');
  md.push('');
  for (const note of report.unavailableFieldsNotice) {
    md.push(`- ${note}`);
  }
  md.push('');
  md.push(`Download artifact **\`${outputArtifactName}\`** from this workflow run to inspect all ${report.validation.exportedUniqueRecordsCount} records grouped by regional pack pair.`);
  return `${md.join('\n')}\n`;
}

function parseArgs(argv: string[]): {
  input: string;
  outDir: string;
  investigationRunId: string;
  investigationArtifactName: string;
  expectedDatasetRunId?: string;
  expectedOverlapCount?: number;
  outputArtifactName: string;
} {
  const map = new Map<string, string>();
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) {
        map.set(arg.slice(2, eq), arg.slice(eq + 1).trim());
      }
    }
  }

  const input = map.get('input');
  if (!input) {
    throw new Error('Missing required --input=<path-to-OVERLAP_AND_MISASSIGNMENT_REPORT.json>.');
  }

  const expectedCountRaw = map.get('expected-overlap-count');
  const expectedOverlapCount =
    expectedCountRaw && /^\d+$/.test(expectedCountRaw)
      ? Number.parseInt(expectedCountRaw, 10)
      : undefined;

  return {
    input: path.resolve(process.cwd(), input),
    outDir: path.resolve(process.cwd(), map.get('out-dir') || 'overlap-record-review'),
    investigationRunId: map.get('investigation-run-id') || 'unknown',
    investigationArtifactName:
      map.get('investigation-artifact-name') || 'roadahead-overlap-investigation-50920911899',
    expectedDatasetRunId: map.get('expected-dataset-run-id') || undefined,
    expectedOverlapCount,
    outputArtifactName:
      map.get('output-artifact-name') || 'roadahead-overlap-record-review-51438363402',
  };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.input)) {
    throw new Error(`Input investigation JSON not found: ${args.input}`);
  }
  const rawBuffer = fs.readFileSync(args.input);
  const inputJsonSha256 = crypto.createHash('sha256').update(rawBuffer).digest('hex');
  const sourceReport = JSON.parse(rawBuffer.toString('utf8')) as SourceOverlapReport;

  const reviewReport = buildOverlapRecordLevelReview({
    sourceReport,
    investigationRunId: args.investigationRunId,
    investigationArtifactName: args.investigationArtifactName,
    inputJsonSha256,
    expectedDatasetRunId: args.expectedDatasetRunId,
    expectedOverlapCount: args.expectedOverlapCount,
  });

  const summaryMd = renderConciseSummaryMarkdown(reviewReport, args.outputArtifactName);

  fs.mkdirSync(args.outDir, { recursive: true });
  const jsonPath = path.join(args.outDir, 'OVERLAP_RECORD_LEVEL_REVIEW.json');
  const mdPath = path.join(args.outDir, 'OVERLAP_RECORD_LEVEL_REVIEW_SUMMARY.md');
  fs.writeFileSync(jsonPath, `${JSON.stringify(reviewReport, null, 2)}\n`, 'utf8');
  fs.writeFileSync(mdPath, summaryMd, 'utf8');

  console.log(
    `OK: Verified and exported ${reviewReport.validation.exportedUniqueRecordsCount} unique overlapping records across ${reviewReport.summary.totalRegionPairs} regional pack pairs to ${jsonPath}`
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
