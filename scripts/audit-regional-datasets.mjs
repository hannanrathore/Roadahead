import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const INPUT_DIR = process.env.AUDIT_INPUT_DIR || './audit_tmp';
const OUTPUT_DIR = process.env.AUDIT_OUTPUT_DIR || './audit_reports';

// Expected 13 Canadian provinces/territories from your build summary
const EXPECTED_REGIONS = [
  'ab', 'bc', 'mb', 'nb', 'nl', 'ns', 'nt', 'nu', 'on', 'pe', 'qc', 'sk', 'yt'
];

// Approximate bounding boxes [minLat, maxLat, minLon, maxLon] for quick boundary sanity checks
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
  summary: {
    regionsAudited: 0,
    totalServices: 0,
    totalExits: 0,
    errors: 0,
    warnings: 0,
    qualityIssues: 0
  },
  issues: [], // { severity: 'ERROR' | 'WARNING' | 'QUALITY', region, check, message }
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

function isValidCoord(lat, lon) {
  return typeof lat === 'number' && typeof lon === 'number' &&
    !Number.isNaN(lat) && !Number.isNaN(lon) &&
    lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

function runAudit() {
  const allFiles = walkFiles(INPUT_DIR);

  // 1 & 2. Locate manifest and validate presence
  const manifestPath = allFiles.find((f) => path.basename(f).toLowerCase().includes('manifest') && f.endsWith('.json'));
  let manifest = null;
  if (!manifestPath) {
    addIssue('WARNING', 'global', 'manifest', 'No top-level manifest.json found in artifact.');
  } else {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const licenseStr = JSON.stringify(manifest).toLowerCase();
      // 10. ODbL licensing & provenance check
      if (!licenseStr.includes('odbl') || !licenseStr.includes('openstreetmap')) {
        addIssue('WARNING', 'global', 'provenance', 'Manifest may be missing explicit ODbL-1.0 or OpenStreetMap attribution.');
      }
    } catch (err) {
      addIssue('ERROR', 'global', 'manifest', `Failed to parse manifest.json: ${err.message}`);
    }
  }

  // Group .json.gz / .json files by region code
  const regionFiles = allFiles.filter((f) => f.endsWith('.json.gz') || (f.endsWith('.json') && f !== manifestPath));

  for (const region of EXPECTED_REGIONS) {
    const matches = regionFiles.filter((f) => path.basename(f).toLowerCase().includes(region));
    if (matches.length === 0) {
      addIssue('ERROR', region, 'archive_integrity', `Missing dataset file for region: ${region.toUpperCase()}`);
      continue;
    }

    const filePath = matches[0];
    let data = null;

    // 1. Archive integrity & decompression
    try {
      const raw = fs.readFileSync(filePath);
      const text = filePath.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
      data = JSON.parse(text);
    } catch (err) {
      addIssue('ERROR', region, 'archive_integrity', `Decompression or JSON parse failed for ${path.basename(filePath)}: ${err.message}`);
      continue;
    }

    report.summary.regionsAudited++;
    const services = Array.isArray(data.services) ? data.services : (Array.isArray(data.records) ? data.records : []);
    const exits = Array.isArray(data.exits) ? data.exits : [];

    report.summary.totalServices += services.length;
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
    let exitsMissingRef = 0;

    const bbox = REGION_BBOX[region];

    // 3-7 & 9. Audit service records
    for (const item of services) {
      const cat = (item.category || item.type || 'unknown').toLowerCase();
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;

      if (PHASE_6_CATEGORIES.includes(cat)) {
        phase6Counts[cat]++;
      }

      if (!item.category && !item.type) missingCategory++;
      if (!item.name || String(item.name).trim() === '') missingName++;

      // Duplicate ID check
      if (item.id) {
        if (seenIds.has(item.id)) duplicateIds++;
        else seenIds.add(item.id);
      }

      // Coordinate & boundary check
      const lat = item.lat ?? item.latitude;
      const lon = item.lon ?? item.lng ?? item.longitude;
      if (!isValidCoord(lat, lon)) {
        invalidCoords++;
      } else {
        if (bbox && (lat < bbox[0] || lat > bbox[1] || lon < bbox[2] || lon > bbox[3])) {
          outOfBounds++;
        }
        const coordKey = `${lat.toFixed(5)},${lon.toFixed(5)},${cat}`;
        if (seenCoords.has(coordKey)) possibleDupLocations++;
        else seenCoords.add(coordKey);
      }
    }

    // 8. Audit highway exit records
    for (const ex of exits) {
      const lat = ex.lat ?? ex.latitude;
      const lon = ex.lon ?? ex.lng ?? ex.longitude;
      if (!isValidCoord(lat, lon)) invalidCoords++;
      if (!ex.ref && !ex.highway && !ex.exit_ref) exitsMissingRef++;
    }

    // Categorize findings
    if (invalidCoords > 0) addIssue('ERROR', region, 'coordinates', `${invalidCoords} records have missing or invalid coordinates.`);
    if (duplicateIds > 0) addIssue('ERROR', region, 'duplicates', `${duplicateIds} duplicate record IDs detected.`);
    if (outOfBounds > 0) addIssue('WARNING', region, 'boundaries', `${outOfBounds} records fall outside approximate ${region.toUpperCase()} bounding box.`);
    if (possibleDupLocations > 0) addIssue('QUALITY', region, 'duplicates', `${possibleDupLocations} possible duplicate locations (same rounded lat/lon + category).`);
    if (missingName > 0) addIssue('QUALITY', region, 'attributes', `${missingName} service records are missing a name.`);
    if (exits.length > 0 && exitsMissingRef > 0) addIssue('QUALITY', region, 'highway_exits', `${exitsMissingRef}/${exits.length} exits are missing a highway reference.`);

    report.regions[region] = {
      file: path.basename(filePath),
      version: data.version || data.snapshot || 'unknown',
      serviceCount: services.length,
      exitCount: exits.length,
      invalidCoords,
      outOfBounds,
      duplicateIds,
      possibleDupLocations,
      missingName,
      missingCategory,
      exitsMissingRef,
      categoryCounts,
      phase6Counts
    };
  }

  // Write JSON report
  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'DATASET_AUDIT_REPORT.json'),
    JSON.stringify(report, null, 2)
  );

  // Write concise Markdown report
  const md = [
    `# RoadAhead Dataset Audit Report`,
    ``,
    `**Generated:** ${report.generatedAt}`,
    `**Regions Audited:** ${report.summary.regionsAudited} / 13`,
    `**Total Services:** ${report.summary.totalServices.toLocaleString()} | **Total Exits:** ${report.summary.totalExits.toLocaleString()}`,
    `**Findings:** ${report.summary.errors} Errors | ${report.summary.warnings} Warnings | ${report.summary.qualityIssues} Quality Issues`,
    ``,
    `## Regional Summary`,
    ``,
    `| Region | Services | Exits | Invalid Coords | Out of Bounds | Dup IDs | Missing Name |`,
    `| :--- | ---: | ---: | ---: | ---: | ---: | ---: |`,
    ...Object.entries(report.regions).map(([r, s]) =>
      `| ${r.toUpperCase()} | ${s.serviceCount} | ${s.exitCount} | ${s.invalidCoords} | ${s.outOfBounds} | ${s.duplicateIds} | ${s.missingName} |`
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
