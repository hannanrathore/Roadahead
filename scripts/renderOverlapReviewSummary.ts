import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  CompactOverlapReviewRecord,
  OverlapRecordLevelReviewReport,
} from './exportOverlapRecordReview.ts';

/**
 * GitHub Actions enforces a 1 MiB (1,048,576 bytes) limit per step summary.
 * Default to 850,000 UTF-8 bytes to leave ~198 KB of safety headroom.
 */
export const DEFAULT_MAX_SUMMARY_BYTES = 850_000;
export const MIN_MAX_SUMMARY_BYTES = 10_000;
export const MAX_ALLOWED_SUMMARY_BYTES = 950_000;
export const MAX_MATRIX_PARTS = 250;

export interface PairSlice {
  regionPairKey: string;
  startIndex: number;
  endIndexExclusive: number;
  totalInPair: number;
  sliceIndex: number;
  totalSlicesForPair: number;
}

export interface RenderedSummaryPart {
  partNumber: number;
  totalParts: number;
  jobName: string;
  slices: PairSlice[];
  recordCount: number;
  byteSize: number;
  osmKeys: string[];
  markdown: string;
}

export interface MatrixPartEntry {
  part: number;
  total_parts: number;
  job_name: string;
  record_count: number;
  byte_size: number;
  pairs_label: string;
}

export interface SummaryRenderPlan {
  maxSummaryBytes: number;
  totalUniqueRecords: number;
  totalRegionPairs: number;
  totalParts: number;
  totalRenderedBytes: number;
  overviewByteSize: number;
  exactOnceVerified: boolean;
  duplicatesInRenderedOutput: number;
  missingOsmKeys: string[];
  extraOsmKeys: string[];
  overviewMarkdown: string;
  parts: RenderedSummaryPart[];
  matrix: { include: MatrixPartEntry[] };
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

function flattenText(value: unknown): string {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim();
}

function safeTableCell(value: unknown): string {
  return flattenText(value).replace(/\|/g, '\\|') || '—';
}

function safeCodeSpan(value: unknown): string {
  const cleaned = flattenText(value);
  if (!cleaned) return '`—`';
  // Use a backtick fence longer than any run of backticks inside the value.
  const runs = cleaned.match(/`+/g);
  const maxRun = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const fence = '`'.repeat(maxRun + 1);
  const pad = cleaned.startsWith('`') || cleaned.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${cleaned}${pad}${fence}`;
}

function makeAnchor(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

function formatCoord(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toFixed(6)
    : 'unavailable';
}

function formatTagSummary(record: CompactOverlapReviewRecord): string {
  const tags = record.addressAndProvinceTags.relevantTags ?? {};
  const entries = Object.entries(tags).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    return 'none present in source OSM tags (unavailable)';
  }
  return entries.map(([k, v]) => `${safeCodeSpan(k)}=${safeCodeSpan(v)}`).join(', ');
}

function formatRegionMap(map: Record<string, string | number | null | undefined>): string {
  const entries = Object.entries(map ?? {}).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return 'unavailable';
  return entries
    .map(([region, val]) => `${safeCodeSpan(region)}: ${val === null || val === undefined || val === '' ? 'null' : safeCodeSpan(String(val))}`)
    .join(', ');
}

function formatDistances(map: Record<string, number>): string {
  const entries = Object.entries(map ?? {}).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return 'unavailable';
  return entries
    .map(([region, km]) => `${safeCodeSpan(region)}: ${Number.isFinite(km) ? km.toFixed(2) : String(km)} km`)
    .join(', ');
}

function formatBoxChecks(record: CompactOverlapReviewRecord): string {
  const checks = record.geometryInfo.perRegionBoxChecks ?? [];
  if (checks.length === 0) return 'unavailable in source artifact';
  return [...checks]
    .sort((a, b) => a.regionCode.localeCompare(b.regionCode))
    .map(
      (c) =>
        `${safeCodeSpan(c.regionCode)} (poly=${c.insideAssignedSimplifiedPoly ? 'in' : 'out'}, strictBox=${c.insideAssignedStrictBox ? 'in' : 'out'}, tolBox=${c.passesAssignedBoxTolerance ? 'pass' : 'fail'}, edgeDist=${Number.isFinite(c.distanceToAssignedPolyEdgeKm) ? c.distanceToAssignedPolyEdgeKm.toFixed(2) : String(c.distanceToAssignedPolyEdgeKm)} km)`
    )
    .join('; ');
}

function formatCrossPackConsistency(record: CompactOverlapReviewRecord): string {
  const c = record.crossPackConsistency;
  const diffs: string[] = [];
  if (c.hasDifferingIds) diffs.push('IDs');
  if (c.hasDifferingCoords) diffs.push(`coords (max spread ${c.maxCoordSpreadMeters.toFixed(1)} m)`);
  if (c.hasDifferingCategory) diffs.push('category');
  if (c.hasDifferingName) diffs.push('name');
  if (c.hasDifferingTags) diffs.push('tags');
  const diffText = diffs.length === 0 ? 'all copies match' : `differs in: ${diffs.join(', ')}`;
  return `${diffText}; pack-stamped \`provinceCode\`: ${formatRegionMap(c.provinceCodeByRegion)}`;
}

export function renderRecordMarkdownCard(
  record: CompactOverlapReviewRecord,
  indexInPair: number,
  totalInPair: number
): string {
  const displayName = record.name && record.name.trim() !== ''
    ? flattenText(record.name)
    : 'Unnamed (name unavailable)';
  const osmRef = record.osmElementId !== null && record.osmElementId !== undefined
    ? `${record.osmElementType}/${record.osmElementId}`
    : `${record.osmElementType}/unavailable`;
  const urlPart = record.osmElementUrl ? ` ([OSM](${record.osmElementUrl}))` : '';

  const provTags = record.addressAndProvinceTags;
  const addrParts: string[] = [];
  addrParts.push(
    `addr:province=${provTags.addrProvinceRaw ? `${safeCodeSpan(provTags.addrProvinceRaw)} (norm: ${safeCodeSpan(provTags.addrProvinceNormalized ?? 'unrecognized')})` : 'unavailable'}`
  );
  addrParts.push(
    `addr:state=${provTags.addrStateRaw ? `${safeCodeSpan(provTags.addrStateRaw)} (norm: ${safeCodeSpan(provTags.addrStateNormalized ?? 'unrecognized')})` : 'unavailable'}`
  );
  if (provTags.hasIntraRecordProvinceStateConflict) {
    addrParts.push('**CONFLICT between addr:province and addr:state**');
  }

  const cls = record.preliminaryClassification;
  const confidenceText = cls.confidence !== null && cls.confidence !== ''
    ? `${safeCodeSpan(cls.confidence)} (${safeCodeSpan(cls.confidenceStatus)})`
    : `unavailable (${safeCodeSpan(cls.confidenceStatus)})`;

  const inv2 = cls.investigation2CrossReference;
  const inv2Text = inv2
    ? `matched [${inv2.matchedAssignedRegions.map((r) => safeCodeSpan(r)).join(', ')}]; classification=${safeCodeSpan(inv2.classification)}; confidence=${safeCodeSpan(inv2.confidence)}; authoritativeResolvedProvince=${safeCodeSpan(inv2.authoritativeResolvedProvince ?? 'null')}; source=${safeCodeSpan(inv2.authoritativeSource)}`
    : 'unavailable (not present in investigation2)';

  const geo = record.geometryInfo;
  const repText = geo.representation === 'point_node'
    ? 'point node'
    : 'representative point only (full OSM way/relation geometry unavailable)';

  const supporting = record.evidence.supporting.length > 0
    ? record.evidence.supporting.map((item) => `  - ${flattenText(item)}`)
    : ['  - unavailable'];

  const limiting = record.evidence.contradictingOrLimiting.length > 0
    ? record.evidence.contradictingOrLimiting.map((item) => `  - ${flattenText(item)}`)
    : ['  - none noted in source artifact'];

  const unavailableItems: string[] = [];
  if (!record.name || record.name.trim() === '') unavailableItems.push('name');
  if (!provTags.addrProvinceRaw) unavailableItems.push('addr:province');
  if (!provTags.addrStateRaw) unavailableItems.push('addr:state');
  if (cls.confidence === null) unavailableItems.push('confidence');
  if (!geo.fullOsmGeometryAvailable) unavailableItems.push('full OSM way/relation geometry');
  if (!geo.authoritativeBoundaryGeometryAvailable) {
    unavailableItems.push('authoritative provincial/territorial boundary geometry');
  }
  if (!inv2) unavailableItems.push('investigation2 cross-reference');

  const lines: string[] = [
    `#### ${indexInPair}/${totalInPair}. ${safeCodeSpan(osmRef)} — ${displayName}`,
    `- **OSM Key:** ${safeCodeSpan(record.osmKey)}`,
    `- **OSM Type / ID:** ${safeCodeSpan(record.osmElementType)} / ${safeCodeSpan(record.osmElementId ?? 'unavailable')}${urlPart} | **Record Kind:** ${safeCodeSpan(record.recordKind)}`,
    `- **Name:** ${record.name && record.name.trim() !== '' ? safeCodeSpan(record.name) : 'unavailable'} | **Category:** ${safeCodeSpan(record.category)}`,
    `- **Coordinates (lat, lng):** ${safeCodeSpan(`${formatCoord(record.coordinates?.lat)}, ${formatCoord(record.coordinates?.lng)}`)}`,
    `- **Regional Packs:** ${record.regionalPacks.map((r) => safeCodeSpan(r)).join(', ')} (pair ${safeCodeSpan(record.regionPairKey)})`,
    `- **Cross-Pack Consistency:** ${formatCrossPackConsistency(record)}`,
    `- **OSM Address / Province Tags:** ${addrParts.join(' | ')}`,
    `- **Other Relevant OSM Tags:** ${formatTagSummary(record)}`,
    `- **Preliminary Classification:** ${safeCodeSpan(cls.label)} (status: ${safeCodeSpan(cls.status)}) | **Confidence:** ${confidenceText}`,
    `- **Classification Reason:** ${flattenText(cls.sourceReason) || 'unavailable'}`,
    `- **Investigation 2 Cross-Reference:** ${inv2Text}`,
    `- **Geometry & Boundary Evidence:** representation=${safeCodeSpan(repText)}; fullOsmGeometry=${geo.fullOsmGeometryAvailable ? 'available' : 'unavailable'}; authoritativeBoundaryGeometry=${geo.authoritativeBoundaryGeometryAvailable ? 'available' : 'unavailable'}; exactSimplifiedPolys=[${geo.exactSimplifiedPolygonRegions.join(', ') || 'none'}]; padded005Polys=[${geo.padded005PolygonRegions.join(', ') || 'none'}]; padded025Polys=[${geo.padded025PolygonRegions.join(', ') || 'none'}]; edgeDist={${formatDistances(geo.distanceToEachSimplifiedRegionEdgeKm)}}`,
    `- **Per-Region Box / Polygon Checks:** ${formatBoxChecks(record)}`,
    '- **Supporting Evidence:**',
    ...supporting,
    '- **Contradicting / Limiting Evidence:**',
    ...limiting,
    `- **Unavailable Evidence:** ${unavailableItems.length > 0 ? unavailableItems.join(', ') : 'none'}`,
  ];

  return lines.join('\n');
}

/**
 * Extracts every rendered OSM key from the final Markdown text itself,
 * guaranteeing exact-once completeness on the exact bytes written to GitHub.
 */
export function extractRenderedOsmKeys(markdown: string): string[] {
  const keys: string[] = [];
  const lineRegex = /^- \*\*OSM Key:\*\* (`+)(.+?)\1\s*$/gm;
  let match: RegExpExecArray | null;
  while ((match = lineRegex.exec(markdown)) !== null) {
    keys.push(match[2].trim());
  }
  return keys;
}

function summarizePairsLabel(slices: PairSlice[]): string {
  const labels = slices.map((s) =>
    s.totalSlicesForPair > 1
      ? `${s.regionPairKey} (${s.sliceIndex}/${s.totalSlicesForPair})`
      : s.regionPairKey
  );
  const joined = labels.join(', ');
  return joined.length <= 60 ? joined : `${labels[0]} … +${labels.length - 1} more`;
}

function buildPartHeader(params: {
  report: OverlapRecordLevelReviewReport;
  reviewRunId: string;
  reviewArtifactName: string;
  partNumber: number;
  totalParts: number;
  maxSummaryBytes: number;
  slices: PairSlice[];
  recordCount: number;
}): string {
  const {
    report,
    reviewRunId,
    reviewArtifactName,
    partNumber,
    totalParts,
    maxSummaryBytes,
    slices,
    recordCount,
  } = params;

  const lines: string[] = [
    `# Overlap Record-Level Review — Part ${partNumber} of ${totalParts}`,
    '',
    `> **Status:** Preliminary and unconfirmed. Read-only view of artifact \`${reviewArtifactName}\` from GitHub Actions run \`${reviewRunId}\` (dataset run \`${report.sourceProvenance.datasetSourceRunId ?? 'unknown'}\`, investigation run \`${report.sourceProvenance.investigationRunId}\`). No datasets, records, or classification rules were modified.`,
    '',
    `- **Part:** ${partNumber} of ${totalParts} | **Records in this part:** ${recordCount} / ${report.summary.totalUniqueOverlappingRecords} | **Byte budget:** ${maxSummaryBytes.toLocaleString('en-US')} bytes`,
  ];

  if (partNumber > 1 && partNumber < totalParts) {
    lines.push(`- **Navigation:** See Overview job for full index | Previous: **Part ${partNumber - 1}** | Next: **Part ${partNumber + 1}**`);
  } else if (totalParts === 1) {
    lines.push('- **Navigation:** Single part containing all records. See Overview job for summary tables.');
  } else if (partNumber === 1) {
    lines.push(`- **Navigation:** See Overview job for full index | Next: **Part 2**`);
  } else {
    lines.push(`- **Navigation:** See Overview job for full index | Previous: **Part ${partNumber - 1}**`);
  }

  lines.push('');
  lines.push('## Pairs in This Part');
  lines.push('');
  lines.push('| Regional Pack Pair | Records Shown | Total in Pair |');
  lines.push('|---|---:|---:|');

  for (const s of slices) {
    const label =
      s.totalSlicesForPair > 1
        ? `${s.regionPairKey} (slice ${s.sliceIndex}/${s.totalSlicesForPair}: #${s.startIndex + 1}–#${s.endIndexExclusive})`
        : s.regionPairKey;
    const anchor = makeAnchor(label);
    const shown = s.endIndexExclusive - s.startIndex;
    lines.push(`| [${safeTableCell(label)}](#${anchor}) | ${shown} | ${s.totalInPair} |`);
  }

  lines.push('');
  return lines.join('\n');
}

function buildPairSectionHeading(slice: PairSlice, totalLocationsInSlice: number, totalExitsInSlice: number): string {
  const label =
    slice.totalSlicesForPair > 1
      ? `${slice.regionPairKey} (slice ${slice.sliceIndex}/${slice.totalSlicesForPair}: #${slice.startIndex + 1}–#${slice.endIndexExclusive})`
      : slice.regionPairKey;
  const shown = slice.endIndexExclusive - slice.startIndex;
  return `## ${label}\n\n- **Records in section:** ${shown} of ${slice.totalInPair} (locations: ${totalLocationsInSlice}, exits: ${totalExitsInSlice})\n\n`;
}

function buildPartFooter(partNumber: number, totalParts: number, recordCount: number, maxSummaryBytes: number): string {
  return `\n---\n_Part ${partNumber} of ${totalParts} complete: ${recordCount} records rendered (limit: ${maxSummaryBytes.toLocaleString('en-US')} bytes). All classifications remain preliminary and unconfirmed._\n`;
}

function buildPartMarkdownFromSlices(params: {
  report: OverlapRecordLevelReviewReport;
  reviewRunId: string;
  reviewArtifactName: string;
  partNumber: number;
  totalParts: number;
  maxSummaryBytes: number;
  slices: PairSlice[];
}): { markdown: string; recordCount: number } {
  const { report, reviewRunId, reviewArtifactName, partNumber, totalParts, maxSummaryBytes, slices } = params;

  let recordCount = 0;
  const sectionBlocks: string[] = [];

  for (const slice of slices) {
    const pairRecords = report.recordsByRegionPair[slice.regionPairKey] ?? [];
    const subset = pairRecords.slice(slice.startIndex, slice.endIndexExclusive);
    const locs = subset.filter((r) => r.recordKind === 'location').length;
    const exits = subset.length - locs;
    const cards = subset.map((rec, idx) =>
      renderRecordMarkdownCard(rec, slice.startIndex + idx + 1, slice.totalInPair)
    );
    recordCount += subset.length;
    sectionBlocks.push(buildPairSectionHeading(slice, locs, exits) + cards.join('\n\n'));
  }

  const header = buildPartHeader({
    report,
    reviewRunId,
    reviewArtifactName,
    partNumber,
    totalParts,
    maxSummaryBytes,
    slices,
    recordCount,
  });
  const footer = buildPartFooter(partNumber, totalParts, recordCount, maxSummaryBytes);
  const markdown = `${header}\n${sectionBlocks.join('\n\n')}\n${footer}`;
  return { markdown, recordCount };
}

function buildOverviewMarkdown(params: {
  report: OverlapRecordLevelReviewReport;
  reviewRunId: string;
  reviewArtifactName: string;
  inputJsonSha256: string;
  maxSummaryBytes: number;
  parts: RenderedSummaryPart[];
  exactOnceVerified: boolean;
  duplicatesInRenderedOutput: number;
  missingOsmKeys: string[];
  extraOsmKeys: string[];
}): string {
  const {
    report,
    reviewRunId,
    reviewArtifactName,
    inputJsonSha256,
    maxSummaryBytes,
    parts,
    exactOnceVerified,
    duplicatesInRenderedOutput,
    missingOsmKeys,
    extraOsmKeys,
  } = params;

  const pairToParts = new Map<string, string[]>();
  for (const part of parts) {
    for (const s of part.slices) {
      const desc =
        s.totalSlicesForPair > 1
          ? `Part ${part.partNumber} (#${s.startIndex + 1}–#${s.endIndexExclusive})`
          : `Part ${part.partNumber}`;
      const list = pairToParts.get(s.regionPairKey);
      if (list) list.push(desc);
      else pairToParts.set(s.regionPairKey, [desc]);
    }
  }

  const totalRenderedRecords = parts.reduce((acc, p) => acc + p.recordCount, 0);
  const totalBytes = parts.reduce((acc, p) => acc + p.byteSize, 0);

  const lines: string[] = [
    '# RoadAhead — Overlap Record-Level Review (Browser-Readable Report)',
    '',
    '> **Read-Only Notice:** All classifications below are **preliminary and unconfirmed**. No dataset, record, province assignment, or classification rule was modified, deleted, moved, or published.',
    '',
    '## Source Provenance & Verification',
    '',
    `- **Review Artifact Run ID:** \`${reviewRunId}\``,
    `- **Review Artifact Name:** \`${reviewArtifactName}\` (\`OVERLAP_RECORD_LEVEL_REVIEW.json\`)`,
    `- **Source Investigation Run ID:** \`${report.sourceProvenance.investigationRunId}\``,
    `- **Source Dataset Run ID:** \`${report.sourceProvenance.datasetSourceRunId ?? 'unknown'}\``,
    `- **Dataset Commit SHA:** \`${report.sourceProvenance.datasetCommitSha ?? 'unknown'}\``,
    `- **Input JSON SHA-256:** \`${inputJsonSha256}\``,
    `- **Rendered Output Layout:** ${parts.length} summary job${parts.length === 1 ? '' : 's'} (total ${totalBytes.toLocaleString('en-US')} bytes; per-part limit ${maxSummaryBytes.toLocaleString('en-US')} bytes, below GitHub's 1 MiB step summary cap)`,
    `- **Exact-Once Render Verification:** **${exactOnceVerified ? 'PASS' : 'FAIL'}** (${totalRenderedRecords} / ${report.summary.totalUniqueOverlappingRecords} records, duplicates=${duplicatesInRenderedOutput}, missing=${missingOsmKeys.length}, extra=${extraOsmKeys.length})`,
    '',
    '## Summary Totals',
    '',
    `- **Unique overlapping records:** ${report.summary.totalUniqueOverlappingRecords}`,
    `- **Regional pack pairs:** ${report.summary.totalRegionPairs}`,
    `- **Record kinds:** ${Object.entries(report.summary.byRecordKind).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`,
    `- **OSM element types:** ${Object.entries(report.summary.byOsmElementType).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`,
    '',
    '| Preliminary Classification | Count |',
    '|---|---:|',
  ];

  for (const [k, v] of Object.entries(report.summary.byPreliminaryClassification).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  )) {
    lines.push(`| \`${safeTableCell(k)}\` | ${v} |`);
  }

  lines.push('');
  lines.push('## How to Read the Full Report (Part Navigation)');
  lines.push('');
  lines.push('Open each job below in the left sidebar of this GitHub Actions run to view its complete record-level Markdown summary directly in your browser:');
  lines.push('');
  lines.push('| Part | Job Name | Regional Pack Pairs | Records | Size (bytes) | % of Limit |');
  lines.push('|---:|---|---|---:|---:|---:|');

  for (const part of parts) {
    const pct = ((part.byteSize / maxSummaryBytes) * 100).toFixed(1);
    lines.push(
      `| ${part.partNumber}/${part.totalParts} | \`${safeTableCell(part.jobName)}\` | ${safeTableCell(summarizePairsLabel(part.slices))} | ${part.recordCount} | ${part.byteSize.toLocaleString('en-US')} | ${pct}% |`
    );
  }

  lines.push('');
  lines.push('## Table of Contents — Pair-Level Totals');
  lines.push('');
  lines.push('| Regional Pack Pair | Total | Locations | Exits | Possible Wrong | Border Straddle | Buffer Overlap | Uncertain | Located In |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---|');

  for (const pair of report.summary.pairCounts) {
    const c = pair.byPreliminaryClassification;
    const locatedIn = (pairToParts.get(pair.regionPairKey) ?? []).join(', ') || 'missing';
    lines.push(
      `| \`${safeTableCell(pair.regionPairKey)}\` | ${pair.total} | ${pair.locations} | ${pair.exits} | ${c.possible_wrong_regional_assignment ?? 0} | ${c.border_straddle_shared_edge ?? 0} | ${c.extraction_buffer_overlap ?? 0} | ${c.uncertain_border_overlap ?? 0} | ${safeTableCell(locatedIn)} |`
    );
  }

  lines.push('');
  lines.push('## Unavailable Evidence Notes');
  lines.push('');
  for (const note of report.unavailableFieldsNotice) {
    lines.push(`- ${flattenText(note)}`);
  }

  lines.push('');
  return lines.join('\n');
}

function validateSourceReport(params: {
  report: OverlapRecordLevelReviewReport;
  expectedDatasetRunId?: string;
  expectedOverlapCount?: number;
}): string[] {
  const { report, expectedDatasetRunId, expectedOverlapCount } = params;

  if (!report || typeof report !== 'object' || !report.recordsByRegionPair) {
    throw new Error('Input JSON is missing recordsByRegionPair.');
  }
  if (!report.validation?.allRecordsPresentExactlyOnce) {
    throw new Error('Source JSON reports validation.allRecordsPresentExactlyOnce !== true.');
  }
  if (
    expectedDatasetRunId &&
    report.sourceProvenance?.datasetSourceRunId !== expectedDatasetRunId
  ) {
    throw new Error(
      `Source dataset run ID mismatch: expected "${expectedDatasetRunId}", found "${String(report.sourceProvenance?.datasetSourceRunId)}".`
    );
  }

  const allSourceKeys: string[] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];

  for (const [pairKey, records] of Object.entries(report.recordsByRegionPair)) {
    if (!Array.isArray(records)) {
      throw new Error(`recordsByRegionPair["${pairKey}"] is not an array.`);
    }
    for (const rec of records) {
      if (!rec.osmKey) {
        throw new Error(`Record in pair "${pairKey}" is missing osmKey.`);
      }
      if (seen.has(rec.osmKey)) {
        duplicates.push(rec.osmKey);
      }
      seen.add(rec.osmKey);
      allSourceKeys.push(rec.osmKey);
    }
  }

  if (duplicates.length > 0) {
    throw new Error(`Duplicate osmKey entries found in input JSON: ${duplicates.slice(0, 10).join(', ')}`);
  }
  if (allSourceKeys.length !== report.validation.exportedUniqueRecordsCount) {
    throw new Error(
      `Input JSON count mismatch: flattened records (${allSourceKeys.length}) != validation.exportedUniqueRecordsCount (${report.validation.exportedUniqueRecordsCount}).`
    );
  }
  if (expectedOverlapCount !== undefined && allSourceKeys.length !== expectedOverlapCount) {
    throw new Error(
      `Expected ${expectedOverlapCount} overlapping records, found ${allSourceKeys.length} in review JSON.`
    );
  }

  return allSourceKeys;
}

export function buildOverlapReviewSummaryPlan(params: {
  report: OverlapRecordLevelReviewReport;
  reviewRunId: string;
  reviewArtifactName: string;
  inputJsonSha256: string;
  expectedDatasetRunId?: string;
  expectedOverlapCount?: number;
  maxSummaryBytes?: number;
}): SummaryRenderPlan {
  const {
    report,
    reviewRunId,
    reviewArtifactName,
    inputJsonSha256,
    expectedDatasetRunId,
    expectedOverlapCount,
    maxSummaryBytes = DEFAULT_MAX_SUMMARY_BYTES,
  } = params;

  if (
    !Number.isInteger(maxSummaryBytes) ||
    maxSummaryBytes < MIN_MAX_SUMMARY_BYTES ||
    maxSummaryBytes > MAX_ALLOWED_SUMMARY_BYTES
  ) {
    throw new Error(
      `Invalid maxSummaryBytes (${maxSummaryBytes}). Must be an integer between ${MIN_MAX_SUMMARY_BYTES} and ${MAX_ALLOWED_SUMMARY_BYTES}.`
    );
  }

  const allSourceKeys = validateSourceReport({
    report,
    expectedDatasetRunId,
    expectedOverlapCount,
  });
  const sourceKeySet = new Set(allSourceKeys);

  // Use deterministic pair ordering from summary.pairCounts when present; fall back to sorted keys.
  const orderedPairKeys =
    Array.isArray(report.summary?.pairCounts) && report.summary.pairCounts.length > 0
      ? report.summary.pairCounts
          .map((p) => p.regionPairKey)
          .filter((k) => k in report.recordsByRegionPair)
      : Object.keys(report.recordsByRegionPair).sort();

  // Include any pair keys missing from pairCounts deterministically.
  const includedPairKeys = new Set(orderedPairKeys);
  for (const key of Object.keys(report.recordsByRegionPair).sort()) {
    if (!includedPairKeys.has(key)) orderedPairKeys.push(key);
  }

  // Reserve conservative headroom for the final part header/footer & pair TOC rows.
  const framingReserveBytes = 2500;
  const effectivePayloadBudget = Math.max(4000, maxSummaryBytes - framingReserveBytes);

  // Step 1: Pack pairs into chunks, splitting an individual pair deterministically if it exceeds the budget.
  const rawChunks: Array<Array<{
    regionPairKey: string;
    startIndex: number;
    endIndexExclusive: number;
    totalInPair: number;
  }>> = [];

  let currentChunk: Array<{
    regionPairKey: string;
    startIndex: number;
    endIndexExclusive: number;
    totalInPair: number;
  }> = [];
  let currentBytes = 0;

  const flushChunk = () => {
    if (currentChunk.length > 0) {
      rawChunks.push(currentChunk);
      currentChunk = [];
      currentBytes = 0;
    }
  };

  for (const pairKey of orderedPairKeys) {
    const pairRecords = report.recordsByRegionPair[pairKey] ?? [];
    if (pairRecords.length === 0) continue;

    // Pre-render cards once to measure exact UTF-8 byte sizes.
    const renderedCards = pairRecords.map((rec, idx) =>
      renderRecordMarkdownCard(rec, idx + 1, pairRecords.length)
    );
    const cardSizes = renderedCards.map((card) => byteLength(card) + 2); // + "\n\n"
    const sectionHeaderReserve = byteLength(
      buildPairSectionHeading(
        {
          regionPairKey: pairKey,
          startIndex: 0,
          endIndexExclusive: pairRecords.length,
          totalInPair: pairRecords.length,
          sliceIndex: 1,
          totalSlicesForPair: 99,
        },
        pairRecords.length,
        pairRecords.length
      )
    ) + 200; // + room for extra pair row in TOC

    const wholePairBytes = sectionHeaderReserve + cardSizes.reduce((a, b) => a + b, 0);

    // If whole pair fits in current chunk, append it directly.
    if (currentBytes + wholePairBytes <= effectivePayloadBudget) {
      currentChunk.push({
        regionPairKey: pairKey,
        startIndex: 0,
        endIndexExclusive: pairRecords.length,
        totalInPair: pairRecords.length,
      });
      currentBytes += wholePairBytes;
      continue;
    }

    // Otherwise start a fresh chunk so pairs stay grouped whenever possible.
    if (currentChunk.length > 0) {
      flushChunk();
    }

    // If whole pair fits in a fresh chunk by itself, put it there.
    if (wholePairBytes <= effectivePayloadBudget) {
      currentChunk.push({
        regionPairKey: pairKey,
        startIndex: 0,
        endIndexExclusive: pairRecords.length,
        totalInPair: pairRecords.length,
      });
      currentBytes = wholePairBytes;
      continue;
    }

    // Otherwise split this oversized pair deterministically by record index.
    let sliceStart = 0;
    while (sliceStart < pairRecords.length) {
      let sliceBytes = sectionHeaderReserve;
      let sliceEnd = sliceStart;

      while (sliceEnd < pairRecords.length) {
        const nextBytes = cardSizes[sliceEnd];
        if (sliceEnd === sliceStart && sliceBytes + nextBytes > maxSummaryBytes) {
          throw new Error(
            `Single record ${pairRecords[sliceEnd].osmKey} in ${pairKey} (${sliceBytes + nextBytes} bytes) exceeds maxSummaryBytes (${maxSummaryBytes}).`
          );
        }
        if (sliceEnd > sliceStart && sliceBytes + nextBytes > effectivePayloadBudget) {
          break;
        }
        sliceBytes += nextBytes;
        sliceEnd += 1;
      }

      rawChunks.push([
        {
          regionPairKey: pairKey,
          startIndex: sliceStart,
          endIndexExclusive: sliceEnd,
          totalInPair: pairRecords.length,
        },
      ]);
      sliceStart = sliceEnd;
    }
  }
  flushChunk();

  // Compute slice numbers for any pair split across multiple chunks.
  const pairSliceCounts = new Map<string, number>();
  for (const chunk of rawChunks) {
    for (const s of chunk) {
      pairSliceCounts.set(s.regionPairKey, (pairSliceCounts.get(s.regionPairKey) ?? 0) + 1);
    }
  }
  const pairSliceSeen = new Map<string, number>();
  const finalChunkSlices: PairSlice[][] = rawChunks.map((chunk) =>
    chunk.map((s) => {
      const nextIdx = (pairSliceSeen.get(s.regionPairKey) ?? 0) + 1;
      pairSliceSeen.set(s.regionPairKey, nextIdx);
      return {
        ...s,
        sliceIndex: nextIdx,
        totalSlicesForPair: pairSliceCounts.get(s.regionPairKey) ?? 1,
      };
    })
  );

  // Step 2: Render final Markdown for each part and enforce hard byte-size limit.
  const totalParts = finalChunkSlices.length;
  if (totalParts === 0) {
    throw new Error('No summary parts were generated from input JSON.');
  }
  if (totalParts > MAX_MATRIX_PARTS) {
    throw new Error(
      `Generated ${totalParts} parts, exceeding GitHub Actions matrix safety cap (${MAX_MATRIX_PARTS}). Increase maxSummaryBytes.`
    );
  }

  const parts: RenderedSummaryPart[] = [];
  for (let i = 0; i < totalParts; i += 1) {
    const partNumber = i + 1;
    const slices = finalChunkSlices[i];
    const { markdown, recordCount } = buildPartMarkdownFromSlices({
      report,
      reviewRunId,
      reviewArtifactName,
      partNumber,
      totalParts,
      maxSummaryBytes,
      slices,
    });
    const size = byteLength(markdown);
    if (size > maxSummaryBytes) {
      throw new Error(
        `Rendered Part ${partNumber} of ${totalParts} is ${size} bytes, exceeding maxSummaryBytes (${maxSummaryBytes}). Lower effective payload or inspect framing size.`
      );
    }
    const pairsLabel = summarizePairsLabel(slices);
    const jobName = `Part ${partNumber}/${totalParts}: ${pairsLabel} (${recordCount} rec)`.slice(0, 100);
    const osmKeys = extractRenderedOsmKeys(markdown);

    parts.push({
      partNumber,
      totalParts,
      jobName,
      slices,
      recordCount,
      byteSize: size,
      osmKeys,
      markdown,
    });
  }

  // Step 3: Verify exact-once presence of EVERY record directly in the rendered Markdown strings.
  const renderedSeen = new Set<string>();
  const extraOsmKeys: string[] = [];
  let duplicatesInRenderedOutput = 0;

  for (const part of parts) {
    for (const key of part.osmKeys) {
      if (renderedSeen.has(key)) duplicatesInRenderedOutput += 1;
      renderedSeen.add(key);
      if (!sourceKeySet.has(key)) extraOsmKeys.push(key);
    }
  }

  const missingOsmKeys = allSourceKeys.filter((k) => !renderedSeen.has(k));
  const exactOnceVerified =
    duplicatesInRenderedOutput === 0 &&
    missingOsmKeys.length === 0 &&
    extraOsmKeys.length === 0 &&
    renderedSeen.size === allSourceKeys.length;

  if (!exactOnceVerified) {
    throw new Error(
      `Exact-once rendered Markdown verification failed: rendered=${renderedSeen.size}, expected=${allSourceKeys.length}, duplicates=${duplicatesInRenderedOutput}, missing=${missingOsmKeys.length}, extra=${extraOsmKeys.length}.`
    );
  }

  const overviewMarkdown = buildOverviewMarkdown({
    report,
    reviewRunId,
    reviewArtifactName,
    inputJsonSha256,
    maxSummaryBytes,
    parts,
    exactOnceVerified,
    duplicatesInRenderedOutput,
    missingOsmKeys,
    extraOsmKeys,
  });
  const overviewByteSize = byteLength(overviewMarkdown);
  if (overviewByteSize > maxSummaryBytes) {
    throw new Error(
      `Overview Markdown (${overviewByteSize} bytes) exceeds maxSummaryBytes (${maxSummaryBytes}).`
    );
  }

  const matrix: { include: MatrixPartEntry[] } = {
    include: parts.map((p) => ({
      part: p.partNumber,
      total_parts: p.totalParts,
      job_name: p.jobName,
      record_count: p.recordCount,
      byte_size: p.byteSize,
      pairs_label: summarizePairsLabel(p.slices),
    })),
  };

  return {
    maxSummaryBytes,
    totalUniqueRecords: allSourceKeys.length,
    totalRegionPairs: orderedPairKeys.length,
    totalParts,
    totalRenderedBytes: parts.reduce((acc, p) => acc + p.byteSize, 0),
    overviewByteSize,
    exactOnceVerified,
    duplicatesInRenderedOutput,
    missingOsmKeys,
    extraOsmKeys,
    overviewMarkdown,
    parts,
    matrix,
  };
}

function parseArgs(argv: string[]): {
  mode: 'plan' | 'part';
  input: string;
  outDir: string;
  part?: number;
  reviewRunId: string;
  reviewArtifactName: string;
  expectedDatasetRunId?: string;
  expectedOverlapCount?: number;
  expectedJsonSha256?: string;
  maxSummaryBytes: number;
  githubOutput?: string;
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

  const modeRaw = map.get('mode') || 'plan';
  if (modeRaw !== 'plan' && modeRaw !== 'part') {
    throw new Error(`Invalid --mode="${modeRaw}". Expected "plan" or "part".`);
  }

  const input = map.get('input');
  if (!input) {
    throw new Error('Missing required --input=<path-to-OVERLAP_RECORD_LEVEL_REVIEW.json>.');
  }

  const expectedCountRaw = map.get('expected-overlap-count');
  const expectedOverlapCount =
    expectedCountRaw && /^\d+$/.test(expectedCountRaw)
      ? Number.parseInt(expectedCountRaw, 10)
      : undefined;

  const maxBytesRaw = map.get('max-summary-bytes');
  const maxSummaryBytes =
    maxBytesRaw && /^\d+$/.test(maxBytesRaw)
      ? Number.parseInt(maxBytesRaw, 10)
      : DEFAULT_MAX_SUMMARY_BYTES;

  const partRaw = map.get('part');
  let part: number | undefined;
  if (modeRaw === 'part') {
    if (!partRaw || !/^\d+$/.test(partRaw)) {
      throw new Error('Missing or invalid --part=<1..N> for --mode=part.');
    }
    part = Number.parseInt(partRaw, 10);
  }

  return {
    mode: modeRaw,
    input: path.resolve(process.cwd(), input),
    outDir: path.resolve(process.cwd(), map.get('out-dir') || 'summary-out'),
    part,
    reviewRunId: map.get('review-run-id') || '51500133663',
    reviewArtifactName:
      map.get('review-artifact-name') || 'roadahead-overlap-record-review-51438363402',
    expectedDatasetRunId: map.get('expected-dataset-run-id') || undefined,
    expectedOverlapCount,
    expectedJsonSha256: map.get('expected-json-sha256') || undefined,
    maxSummaryBytes,
    githubOutput: map.get('github-output') || undefined,
  };
}

function appendGithubOutput(filePath: string, key: string, value: string): void {
  if (/[\r\n]/.test(value)) {
    throw new Error(`Refusing to write multiline value to GITHUB_OUTPUT for key "${key}".`);
  }
  fs.appendFileSync(filePath, `${key}=${value}\n`, 'utf8');
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.input)) {
    throw new Error(`Input review JSON not found: ${args.input}`);
  }

  const rawBuffer = fs.readFileSync(args.input);
  const inputJsonSha256 = crypto.createHash('sha256').update(rawBuffer).digest('hex');

  if (args.expectedJsonSha256 && inputJsonSha256 !== args.expectedJsonSha256) {
    throw new Error(
      `Input JSON SHA-256 mismatch: expected "${args.expectedJsonSha256}", computed "${inputJsonSha256}".`
    );
  }

  const report = JSON.parse(rawBuffer.toString('utf8')) as OverlapRecordLevelReviewReport;
  const plan = buildOverlapReviewSummaryPlan({
    report,
    reviewRunId: args.reviewRunId,
    reviewArtifactName: args.reviewArtifactName,
    inputJsonSha256,
    expectedDatasetRunId: args.expectedDatasetRunId,
    expectedOverlapCount: args.expectedOverlapCount,
    maxSummaryBytes: args.maxSummaryBytes,
  });

  fs.mkdirSync(args.outDir, { recursive: true });

  if (args.mode === 'plan') {
    const overviewPath = path.join(args.outDir, 'overview.md');
    fs.writeFileSync(overviewPath, plan.overviewMarkdown, 'utf8');

    for (const part of plan.parts) {
      fs.writeFileSync(path.join(args.outDir, `part-${part.partNumber}.md`), part.markdown, 'utf8');
    }

    const planSummary = {
      inputJsonSha256,
      maxSummaryBytes: plan.maxSummaryBytes,
      totalUniqueRecords: plan.totalUniqueRecords,
      totalRegionPairs: plan.totalRegionPairs,
      totalParts: plan.totalParts,
      totalRenderedBytes: plan.totalRenderedBytes,
      overviewByteSize: plan.overviewByteSize,
      exactOnceVerified: plan.exactOnceVerified,
      matrix: plan.matrix,
    };
    fs.writeFileSync(
      path.join(args.outDir, 'plan.json'),
      `${JSON.stringify(planSummary, null, 2)}\n`,
      'utf8'
    );

    if (args.githubOutput) {
      appendGithubOutput(args.githubOutput, 'input_json_sha256', inputJsonSha256);
      appendGithubOutput(args.githubOutput, 'total_parts', String(plan.totalParts));
      appendGithubOutput(args.githubOutput, 'matrix_json', JSON.stringify(plan.matrix));
    }

    console.log(
      `OK [plan]: Verified ${plan.totalUniqueRecords} unique records rendered across ${plan.totalParts} part(s) (${plan.totalRenderedBytes} total bytes, overview ${plan.overviewByteSize} bytes, limit ${plan.maxSummaryBytes} bytes/part).`
    );
    return;
  }

  const targetPart = plan.parts.find((p) => p.partNumber === args.part);
  if (!targetPart) {
    throw new Error(
      `Requested --part=${String(args.part)} is out of range (valid: 1..${plan.totalParts}).`
    );
  }
  const partPath = path.join(args.outDir, `part-${targetPart.partNumber}.md`);
  fs.writeFileSync(partPath, targetPart.markdown, 'utf8');

  console.log(
    `OK [part ${targetPart.partNumber}/${targetPart.totalParts}]: Wrote ${targetPart.recordCount} records (${targetPart.byteSize} / ${plan.maxSummaryBytes} bytes) to ${partPath}`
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
