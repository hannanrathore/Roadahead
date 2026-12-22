import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const INPUT_DIR = process.env.AUDIT_INPUT_DIR || './audit_tmp';
const OUTPUT_DIR = process.env.AUDIT_OUTPUT_DIR || './audit_reports';

const EXPECTED_REGIONS = [
  'ab', 'bc', 'mb', 'nb', 'nl', 'ns', 'nt', 'nu', 'on', 'pe', 'qc', 'sk', 'yt'
];

// Approximate bounding boxes [minLat, maxLat, minLon, maxLon] for quick sanity checks
const REGION_BBOX = {
  ab: [48.99, 60.01, -120.01, -109.99],
  bc: [48.29, 60.01, -139.07, -114.03],
  mb: [48.99, 60.01, -102.02, -88.98],
  nb: [44.58, 48.08, -69.06, -63.77],
  nl: [46.60, 60.38, -67.81, -52.61],
  ns: [43.40, 47.04, -66.33, -59.68],
  nt: [59.99, 78.77, -136.47, -101.99],
  nu: [51.63, 83.12, -120.69, -61.07],
  on: [41.67, 56.86, -95.16, -74.31],
  pe: [45.94, 47.07, -64.42, -61.97],
  qc: [44.99, 62.59, -79.77, -57.10],
  sk: [48.99, 60.01, -110.01, -101.36],
  yt: [59.99, 69.65, -141.01, -123.79]
};

// Phase 6 target categories
const PHASE_6_CATEGORIES = [
  'toilets', 'drinking_water', 'showers', 'beach', 'park',
  'viewpoint', 'picnic_site', 'attraction', 'camp_site'
];

const report = {
  generatedAt: new Date().toISOString(),
  schemaVersion: 'roadahead-audit-v2',
  summary: {
    regionsAudited: 0,
    totalLocations: 0,
    totalExits: 0,
    totalInvalidCoords: 0,
    totalExitsWithHighwayRef: 0,
    totalExitsMissingHighwayRef: 0,
    errors: 0,
    warnings: 0,
    qualityIssues: 0
  },
  issues: [],
  regions: {}
};

function addIssue(severity, region, check, message) {
  report.issues.push({ severity, region, check, message });
  if (severity === 'ERROR') report.summary.errors++;
  else if (severity === 'WARNING') report.summary.warnings++;
  else report.summary.qualityIssues++;
}

function walkFiles(dir) {
  let results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) results = results.concat(walkFiles(fullPath));
    else results.push(fullPath);
  }
  return results;
}

function extractCoords(record) {
  if (record?.coordinates && typeof record.coordinates === 'object') {
    return { lat: record.coordinates.lat, lng: record.coordinates.lng };
  }
  return { lat: record?.lat, lng: record?.lng ?? record?.lon };
}

function isValidCoord(lat, lng) {
  return typeof lat === 'number' && typeof lng === 'number' &&
    !Number.isNaN(lat) && !Number.isNaN(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function runAudit() {
  const allFiles = walkFiles(INPUT_DIR);

  // 1 & 2. Locate and validate manifest.json
  const manifestPath = allFiles.find((f) => path.basename(f).toLowerCase() === 'manifest.json');
  let manifest = null;
  if (!manifestPath) {
    addIssue('WARNING', 'global', 'manifest', 'manifest.json not found in artifact.');
  } else {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const manifestText = JSON.stringify(manifest).toLowerCase();
      if (!manifestText.includes('odbl') || !manifestText.includes('openstreetmap')) {
        addIssue('WARNING', 'global', 'provenance', 'manifest.json may be missing explicit ODbL or OpenStreetMap attribution.');
      }
    } catch (err) {
      addIssue('ERROR', 'global', 'manifest', `Failed to parse manifest.json: ${err.message}`);
    }
  }

  for (const region of EXPECTED_REGIONS) {
    // Exact filename match prevents substring bugs (e.g. "on" matching another file)
    const filePath = allFiles.find((f) => path.basename(f).toLowerCase() === `${region}.json.gz`);
    if (!filePath) {
      addIssue('ERROR', region, 'archive_integrity', `Missing ${region}.json.gz archive.`);
      continue;
    }

    let data;
    try {
      const raw = fs.readFileSync(filePath);
      const text = zlib.gunzipSync(raw).toString('utf8');
      data = JSON.parse(text);
    } catch (err) {
      addIssue('ERROR', region, 'archive_integrity', `Decompression/JSON parse failed for ${region}.json.gz: ${err.message}`);
      continue;
    }

    report.summary.regionsAudited++;

    // 10. ODbL & provenance fields check on each regional file
    if (!data.license || !data.attribution || !data.derivedDatabaseNotice) {
      addIssue('WARNING', region, 'provenance', `${region.toUpperCase()} is missing license, attribution or derivedDatabaseNotice metadata.`);
    }

    const locations = Array.isArray(data.locations) ? data.locations : [];
    const exits = Array.isArray(data.exits) ? data.exits : [];

    report.summary.totalLocations += locations.length;
    report.summary.totalExits += exits.length;

    const categoryCounts = {};
    const phase6Counts = Object.fromEntries(PHASE_6_CATEGORIES.map((c) => [c, 0]));
    const seenIds = new Set();
    const seenCoords = new Set();

    let invalidCoords = 0;
    let outOfBounds = 0;
    let duplicateIds = 0;
    let possibleDupLocations = 0;
    let missingName = 0;
    let missingCategory = 0;
    let exitsWithHighwayRef = 0;
    let exitsMissingHighwayRef = 0;
    let exitsWithExitRef = 0;

    const bbox = REGION_BBOX[region];

    // Audit location/service records
    for (const item of locations) {
      const cat = (item.category || 'unknown').toLowerCase();
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;

      if (PHASE_6_CATEGORIES.includes(cat)) {
        phase6Counts[cat]++;
      }

      if (!item.category) missingCategory++;
      if (!item.name || String(item.name).trim() === '') missingName++;

      if (item.id) {
        if (seenIds.has(item.id)) duplicateIds++;
        else seenIds.add(item.id);
      }

      const { lat, lng } = extractCoords(item);
      if (!isValidCoord(lat, lng)) {
        invalidCoords++;
      } else {
        if (bbox && (lat < bbox[0] || lat > bbox[1] || lng < bbox[2] || lng > bbox[3])) {
          outOfBounds++;
        }
        const coordKey = `${lat.toFixed(5)},${lng.toFixed(5)},${cat}`;
        if (seenCoords.has(coordKey)) possibleDupLocations++;
        else seenCoords.add(coordKey);
      }
    }

    // Audit highway exit records
    for (const ex of exits) {
      const { lat, lng } = extractCoords(ex);
      if (!isValidCoord(lat, lng)) invalidCoords++;

      if (ex.exitRef) exitsWithExitRef++;
      const hasHighwayRef = Boolean(ex.highwayRef && String(ex.highwayRef).trim() !== '');
      if (hasHighwayRef) exitsWithHighwayRef++;
      else exitsMissingHighwayRef++;
    }

    report.summary.totalInvalidCoords += invalidCoords;
    report.summary.totalExitsWithHighwayRef += exitsWithHighwayRef;
    report.summary.totalExitsMissingHighwayRef += exitsMissingHighwayRef;

    if (invalidCoords > 0) addIssue('ERROR', region, 'coordinates', `${invalidCoords} records have missing or invalid coordinates.`);
    if (duplicateIds > 0) addIssue('ERROR', region, 'duplicates', `${duplicateIds} duplicate record IDs detected.`);
    if (missingCategory > 0) addIssue('ERROR', region, 'attributes', `${missingCategory} location records are missing a category.`);
    if (outOfBounds > 0) addIssue('WARNING', region, 'boundaries', `${outOfBounds} records fall outside approximate ${region.toUpperCase()} bounding box.`);
    if (possibleDupLocations > 0) addIssue('QUALITY', region, 'duplicates', `${possibleDupLocations} possible duplicate locations (same rounded lat/lng + category).`);
    if (missingName > 0) addIssue('QUALITY', region, 'attributes', `${missingName} location records are missing a name.`);
    if (exits.length > 0 && exitsMissingHighwayRef > 0) {
      addIssue('QUALITY', region, 'highway_exits', `${exitsMissingHighwayRef}/${exits.length} exits have null highwayRef (often OSM noref=yes junctions).`);
    }

    report.regions[region] = {
      file: path.basename(filePath),
      datasetVersion: data.datasetVersion || 'unknown',
      snapshotDate: data.snapshotDate || 'unknown',
      locations: locations.length,
      exits: exits.length,
      exitsWithHighwayRef,
      exitsMissingHighwayRef,
      exitsWithExitRef,
      invalidCoords,
      outOfBounds,
      duplicateIds,
      possibleDupLocations,
      missingName,
      missingCategory,
      categoryCounts,
      phase6Counts
    };
  }

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'DATASET_AUDIT_REPORT.json'),
    JSON.stringify(report, null, 2)
  );

  const md = [
    `# RoadAhead Dataset Audit Report (v2 - Schema Corrected)`,
    ``,
    `**Generated:** ${report.generatedAt}`,
    `**Regions Audited:** ${report.summary.regionsAudited} / 13`,
    `**Total Locations:** ${report.summary.totalLocations.toLocaleString()} | **Total Exits:** ${report.summary.totalExits.toLocaleString()}`,
    `**Invalid Coords:** ${report.summary.totalInvalidCoords} | **Exits With highwayRef:** ${report.summary.totalExitsWithHighwayRef.toLocaleString()} / ${report.summary.totalExits.toLocaleString()}`,
    `**Findings:** ${report.summary.errors} Errors | ${report.summary.warnings} Warnings | ${report.summary.qualityIssues} Quality Issues`,
    ``,
    `## Regional Summary`,
    ``,
    `| Region | Locations | Exits | Exits w/ HwyRef | Invalid Coords | Out of Bounds | Dup IDs | Missing Name |`,
    `| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
    ...Object.entries(report.regions).map(([r, s]) =>
      `| ${r.toUpperCase()} | ${s.locations.toLocaleString()} | ${s.exits.toLocaleString()} | ${s.exitsWithHighwayRef.toLocaleString()} | ${s.invalidCoords} | ${s.outOfBounds} | ${s.duplicateIds} | ${s.missingName.toLocaleString()} |`
    ),
    ``,
    `## Issues Requiring Attention`,
    ``,
    report.issues.length === 0
      ? 'No errors, warnings or quality issues detected.'
      : report.issues.map((i) => `- **[${i.severity}]** \`${i.region.toUpperCase()}\` (${i.check}): ${i.message}`).join('\n')
  ].join('\n');

  fs.writeFileSync(path.join(OUTPUT_DIR, 'DATASET_AUDIT_REPORT.md'), md);
}

runAudit();
