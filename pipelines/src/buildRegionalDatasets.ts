import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import type {
  ProvinceTerritoryCode,
  RegionalDatasetManifestEntry,
  RegionalDatasetNationalTotals,
  RegionalDatasetPack,
} from '../../src/types/roadahead.ts';
import {
  OSM_ATTRIBUTION,
  OSM_DERIVED_NOTICE,
  OSM_ODBL_LICENSE,
  OSM_ODBL_LICENSE_URL,
  REGIONAL_SOURCE_BY_CODE,
  REGIONAL_SOURCE_CONFIGS,
  type RegionalSourceConfig,
} from '../config/regions.ts';
import {
  buildHighwayRefIndexFromOplFile,
  normalizeGeoJsonSeqFile,
} from './normalizeOsm.ts';
import { validateRegionalPackArchive, type PackValidationReport } from './validatePack.ts';
import { validateSingleSource } from './validateSources.ts';
import { computeNationalTotalsFromPacks } from '../../src/services/datasets/nationalTotals.ts';

export interface ManifestDocument {
  schemaVersion: number;
  generatedAt: string;
  license: {
    id: string;
    name: string;
    url: string;
    attribution: string;
    derivedDatabaseNotice: string;
  };
  availableCount: number;
  unavailableCount: number;
  nationalTotals?: RegionalDatasetNationalTotals;
  unavailableRegions: Array<{
    regionCode: ProvinceTerritoryCode;
    regionName: string;
    reason: string;
    recommendedAlternative: string;
  }>;
  regions: RegionalDatasetManifestEntry[];
}

export function computeNationalTotalsForFullRun(params: {
  outDir: string;
  requestedRegionCodes: readonly ProvinceTerritoryCode[];
  validatedRegionCodes: readonly ProvinceTerritoryCode[];
  unavailableCount: number;
  orderedRegions: RegionalDatasetManifestEntry[];
}): RegionalDatasetNationalTotals | undefined {
  const {
    outDir,
    requestedRegionCodes,
    validatedRegionCodes,
    unavailableCount,
    orderedRegions,
  } = params;

  const expectedCodes = new Set(REGIONAL_SOURCE_CONFIGS.map((r) => r.regionCode));
  const requestedUnique = new Set(requestedRegionCodes);
  const validatedUnique = new Set(validatedRegionCodes);

  if (
    unavailableCount !== 0 ||
    requestedUnique.size !== REGIONAL_SOURCE_CONFIGS.length ||
    validatedUnique.size !== REGIONAL_SOURCE_CONFIGS.length ||
    orderedRegions.length !== REGIONAL_SOURCE_CONFIGS.length
  ) {
    return undefined;
  }

  const packs: RegionalDatasetPack[] = [];

  for (const entry of orderedRegions) {
    if (!expectedCodes.has(entry.regionCode)) {
      return undefined;
    }
    const fileName = entry.fileName ?? `${entry.regionCode.toLowerCase()}.json.gz`;
    const archivePath = path.join(outDir, fileName);
    if (!fs.existsSync(archivePath)) {
      return undefined;
    }
    const archiveCheck = validateRegionalPackArchive({ archivePath, manifestEntry: entry });
    if (!archiveCheck.valid) {
      return undefined;
    }
    try {
      const pack = JSON.parse(
        zlib.gunzipSync(fs.readFileSync(archivePath)).toString('utf8')
      ) as RegionalDatasetPack;
      if (
        !pack ||
        pack.regionCode !== entry.regionCode ||
        !Array.isArray(pack.locations) ||
        !Array.isArray(pack.exits)
      ) {
        return undefined;
      }
      packs.push(pack);
    } catch {
      return undefined;
    }
  }

  return packs.length === REGIONAL_SOURCE_CONFIGS.length
    ? computeNationalTotalsFromPacks(packs)
    : undefined;
}

interface CliArgs {
  regions: RegionalSourceConfig[];
  outDir: string;
  cacheDir: string;
  localPbf: string | null;
  baseDownloadUrl: string | null;
  keepIntermediate: boolean;
  cleanupPbf: boolean;
  strict: boolean;
  skipValidate: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  let regionsArg = 'all';
  let outDir = path.resolve(process.cwd(), 'pipelines/output');
  let cacheDir = path.resolve(process.cwd(), 'pipelines/.cache');
  let localPbf: string | null = null;
  let baseDownloadUrl: string | null = null;
  let keepIntermediate = false;
  let cleanupPbf = false;
  let strict = false;
  let skipValidate = false;

  for (const arg of argv) {
    if (arg.startsWith('--regions=')) {
      regionsArg = arg.slice('--regions='.length).trim();
    } else if (arg.startsWith('--out-dir=')) {
      outDir = path.resolve(process.cwd(), arg.slice('--out-dir='.length).trim());
    } else if (arg.startsWith('--cache-dir=')) {
      cacheDir = path.resolve(process.cwd(), arg.slice('--cache-dir='.length).trim());
    } else if (arg.startsWith('--local-pbf=')) {
      localPbf = path.resolve(process.cwd(), arg.slice('--local-pbf='.length).trim());
    } else if (arg.startsWith('--base-download-url=')) {
      baseDownloadUrl = arg.slice('--base-download-url='.length).trim().replace(/\/+$/, '');
    } else if (arg === '--keep-intermediate') {
      keepIntermediate = true;
    } else if (arg === '--cleanup-pbf') {
      cleanupPbf = true;
    } else if (arg === '--strict') {
      strict = true;
    } else if (arg === '--skip-validate') {
      skipValidate = true;
    }
  }

  let selected: RegionalSourceConfig[];
  if (!regionsArg || regionsArg.toLowerCase() === 'all') {
    selected = REGIONAL_SOURCE_CONFIGS;
  } else {
    const codes = regionsArg
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    selected = codes.map((code) => {
      const cfg = REGIONAL_SOURCE_BY_CODE[code as ProvinceTerritoryCode];
      if (!cfg) {
        throw new Error(
          `Unknown region code "${code}". Expected one of: ${REGIONAL_SOURCE_CONFIGS.map((r) => r.regionCode).join(', ')}`
        );
      }
      return cfg;
    });
  }

  if (localPbf && selected.length !== 1) {
    throw new Error('--local-pbf requires specifying exactly one --regions=<CODE>.');
  }

  return {
    regions: selected,
    outDir,
    cacheDir,
    localPbf,
    baseDownloadUrl,
    keepIntermediate,
    cleanupPbf,
    strict,
    skipValidate,
  };
}

function ensureOsmiumAvailable(): void {
  try {
    execFileSync('osmium', ['--version'], { stdio: 'pipe' });
  } catch {
    throw new Error(
      'osmium-tool ("osmium") is required but not installed or not in PATH.'
    );
  }
}

async function computeFileMd5(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('md5');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function downloadFileToDisk(url: string, destPath: string): Promise<void> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status} ${res.statusText}`);
  }
  const tmpPath = `${destPath}.part`;
  const writeStream = fs.createWriteStream(tmpPath);
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await pipeline(Readable.fromWeb(res.body as any), writeStream);
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw err;
  }
}

async function fetchRemoteMd5(checksumUrl: string): Promise<string | null> {
  try {
    const res = await fetch(checksumUrl, { redirect: 'follow' });
    if (!res.ok) return null;
    const text = await res.text();
    const match = text.trim().match(/^([a-f0-9]{32})\b/i);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

async function obtainSourcePbf(
  cfg: RegionalSourceConfig,
  cacheDir: string
): Promise<{ pbfPath: string; cached: boolean }> {
  const pbfPath = path.join(cacheDir, `${cfg.geofabrikSlug}-latest.osm.pbf`);
  const expectedMd5 = await fetchRemoteMd5(cfg.checksumUrl);

  if (fs.existsSync(pbfPath)) {
    if (expectedMd5) {
      const actualMd5 = await computeFileMd5(pbfPath);
      if (actualMd5 === expectedMd5) {
        return { pbfPath, cached: true };
      }
    } else {
      const stat = fs.statSync(pbfPath);
      if (stat.size > 0) {
        return { pbfPath, cached: true };
      }
    }
  }

  await downloadFileToDisk(cfg.sourceUrl, pbfPath);

  if (expectedMd5) {
    const actualMd5 = await computeFileMd5(pbfPath);
    if (actualMd5 !== expectedMd5) {
      fs.rmSync(pbfPath, { force: true });
      throw new Error(
        `MD5 mismatch for downloaded ${cfg.geofabrikSlug}-latest.osm.pbf (expected ${expectedMd5}, got ${actualMd5})`
      );
    }
  }

  return { pbfPath, cached: false };
}

function readOsmSnapshotTimestamp(pbfPath: string): {
  timestamp: string | null;
  snapshotDate: string;
} {
  const candidates = [
    ['fileinfo', '-g', 'header.option.osmosis_replication_timestamp', pbfPath],
    ['fileinfo', '-e', '-g', 'data.timestamp.last', pbfPath],
  ];

  for (const args of candidates) {
    try {
      const out = execFileSync('osmium', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      if (out && /^\d{4}-\d{2}-\d{2}/.test(out)) {
        return {
          timestamp: out,
          snapshotDate: out.slice(0, 10),
        };
      }
    } catch {
      // Try next timestamp field
    }
  }

  const fallbackDate = fs.statSync(pbfPath).mtime.toISOString().slice(0, 10);
  return { timestamp: null, snapshotDate: fallbackDate };
}

function runOsmiumExtraction(
  pbfPath: string,
  filteredPbfPath: string,
  geoJsonSeqPath: string,
  highwayRefsPbfPath: string,
  highwayRefsOplPath: string
): void {
  // Filter existing RoadAhead highway service & motorway junction categories
  // plus Phase 6 practical roadside facilities and outdoor/scenic stops.
  // Keep referenced way/relation nodes intact so osmium export computes clean polygon centroids.
  execFileSync(
    'osmium',
    [
      'tags-filter',
      pbfPath,
      'nw/amenity=fuel,charging_station,restaurant,fast_food,toilets,parking,drinking_water,shower,shelter',
      'nw/man_made=water_tap',
      'nw/tourism=hotel,motel,picnic_site,viewpoint,attraction,camp_site,caravan_site',
      'nw/highway=rest_area,services',
      'nw/leisure=picnic_table,beach_resort,playground',
      'nwr/leisure=park,nature_reserve',
      'nwr/natural=beach',
      'nwr/boundary=national_park',
      'n/highway=motorway_junction',
      '-O',
      '-o',
      filteredPbfPath,
    ],
    { stdio: 'inherit' }
  );

  execFileSync(
    'osmium',
    [
      'export',
      filteredPbfPath,
      '--attributes=type,id',
      '-u',
      'type_id',
      '-f',
      'geojsonseq',
      '-O',
      '-o',
      geoJsonSeqPath,
    ],
    { stdio: 'inherit' }
  );

  // Extract motorway/trunk ways and road route relations cleanly into compact OPL
  // so motorway_junction nodes inherit parent highway ref evidence (e.g. Hwy 401, Hwy 1).
  execFileSync(
    'osmium',
    [
      'tags-filter',
      pbfPath,
      '--omit-referenced',
      'w/highway=motorway,trunk',
      'r/type=route,route=road',
      '-O',
      '-o',
      highwayRefsPbfPath,
    ],
    { stdio: 'inherit' }
  );

  execFileSync(
    'osmium',
    ['cat', highwayRefsPbfPath, '-f', 'opl', '-O', '-o', highwayRefsOplPath],
    { stdio: 'inherit' }
  );
}

async function processRegion(params: {
  cfg: RegionalSourceConfig;
  outDir: string;
  cacheDir: string;
  localPbf: string | null;
  baseDownloadUrl: string | null;
  keepIntermediate: boolean;
  cleanupPbf: boolean;
  skipValidate: boolean;
}): Promise<{
  entry: RegionalDatasetManifestEntry | null;
  unavailableReason: string | null;
  validation: PackValidationReport | null;
}> {
  const {
    cfg,
    outDir,
    cacheDir,
    localPbf,
    baseDownloadUrl,
    keepIntermediate,
    cleanupPbf,
    skipValidate,
  } = params;

  let pbfPath: string;
  if (localPbf) {
    if (!fs.existsSync(localPbf)) {
      return {
        entry: null,
        unavailableReason: `Local PBF file not found: ${localPbf}`,
        validation: null,
      };
    }
    pbfPath = localPbf;
  } else {
    const sourceCheck = await validateSingleSource(cfg);
    if (sourceCheck.availabilityStatus !== 'available') {
      return {
        entry: null,
        unavailableReason:
          sourceCheck.error || `Source extract unavailable (${cfg.sourceUrl})`,
        validation: null,
      };
    }
    const obtained = await obtainSourcePbf(cfg, cacheDir);
    pbfPath = obtained.pbfPath;
    console.log(
      `[${cfg.regionCode}] Source extract ready (${obtained.cached ? 'cached MD5 verified' : 'downloaded'}): ${pbfPath}`
    );
  }

  const workDir = path.join(cacheDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const filteredPbfPath = path.join(workDir, `${cfg.regionCode.toLowerCase()}.filtered.osm.pbf`);
  const geoJsonSeqPath = path.join(workDir, `${cfg.regionCode.toLowerCase()}.geojsonseq`);
  const highwayRefsPbfPath = path.join(
    workDir,
    `${cfg.regionCode.toLowerCase()}.highway-refs.osm.pbf`
  );
  const highwayRefsOplPath = path.join(
    workDir,
    `${cfg.regionCode.toLowerCase()}.highway-refs.opl`
  );

  try {
    const { timestamp: osmSnapshotTimestamp, snapshotDate } = readOsmSnapshotTimestamp(pbfPath);
    const datasetVersion = `${snapshotDate.replace(/-/g, '.')}-${cfg.regionCode.toLowerCase()}`;
    const generatedAt = new Date().toISOString();

    console.log(
      `[${cfg.regionCode}] Filtering & exporting OSM elements (snapshot ${osmSnapshotTimestamp ?? snapshotDate})...`
    );
    runOsmiumExtraction(
      pbfPath,
      filteredPbfPath,
      geoJsonSeqPath,
      highwayRefsPbfPath,
      highwayRefsOplPath
    );

    console.log(`[${cfg.regionCode}] Indexing motorway & route refs + normalizing schema...`);
    const highwayRefIndex = await buildHighwayRefIndexFromOplFile(highwayRefsOplPath);
    const summary = await normalizeGeoJsonSeqFile({
      geoJsonSeqPath,
      regionCode: cfg.regionCode,
      datasetVersion,
      snapshotDate,
      osmSnapshotTimestamp,
      updatedAt: generatedAt,
      highwayRefIndex,
    });

    const jsonString = JSON.stringify(summary.pack);
    const uncompressedBuf = Buffer.from(jsonString, 'utf8');
    const compressedBuf = zlib.gzipSync(uncompressedBuf, { level: 9 });

    const archivePath = path.join(outDir, cfg.outputFileName);
    fs.writeFileSync(archivePath, compressedBuf);
    const sha256 = crypto.createHash('sha256').update(compressedBuf).digest('hex');

    const downloadUrl = baseDownloadUrl
      ? `${baseDownloadUrl}/${cfg.outputFileName}`
      : `./${cfg.outputFileName}`;

    const entry: RegionalDatasetManifestEntry = {
      regionCode: cfg.regionCode,
      regionName: cfg.regionName,
      fileName: cfg.outputFileName,
      datasetVersion,
      snapshotDate,
      osmSnapshotTimestamp,
      downloadUrl,
      sha256,
      byteSize: compressedBuf.length,
      uncompressedByteSize: uncompressedBuf.length,
      recordCount: summary.pack.locations.length,
      exitCount: summary.pack.exits.length,
      totalRecords: summary.pack.locations.length + summary.pack.exits.length,
      recordsByCategory: summary.recordsByCategory,
      license: OSM_ODBL_LICENSE,
      attribution: OSM_ATTRIBUTION,
      status: 'generated',
      updatedAt: generatedAt,
    };

    let validation: PackValidationReport | null = null;
    if (!skipValidate) {
      validation = validateRegionalPackArchive({
        archivePath,
        manifestEntry: entry,
      });
      if (!validation.valid) {
        throw new Error(
          `Validation failed for ${cfg.regionCode}: ${validation.errors.join('; ')}`
        );
      }
    }

    let exitExplicit = 0;
    let exitWayRel = 0;
    let exitAmbiguous = 0;
    let exitNone = 0;
    for (const ex of summary.pack.exits) {
      if (ex.exitHighwaySource === 'osm_explicit') exitExplicit++;
      else if (ex.exitHighwaySource === 'osm_way_relation') exitWayRel++;
      else if (ex.osmTags?.['roadahead:candidate_highway_refs']) exitAmbiguous++;
      else exitNone++;
    }

    console.log(
      `[${cfg.regionCode}] Built ${cfg.outputFileName}: ${entry.totalRecords} records (${entry.recordCount} services, ${entry.exitCount} exits, ${summary.deduplicatedCount ?? 0} dupes merged, ${summary.skippedOutOfBoundsCount ?? 0} out-of-bounds skipped) | exit highwayRefs: explicit=${exitExplicit}, way_rel=${exitWayRel}, ambiguous=${exitAmbiguous}, none=${exitNone} | ${(compressedBuf.length / 1024).toFixed(1)} KB gzip (${(uncompressedBuf.length / 1024).toFixed(1)} KB JSON) | sha256=${sha256.slice(0, 12)}...`
    );
    if (summary.excludedOutOfBoundsSamples && summary.excludedOutOfBoundsSamples.length > 0) {
      for (const sample of summary.excludedOutOfBoundsSamples) {
        console.log(
          `[${cfg.regionCode}] Excluded out-of-bounds ${sample.category} ${sample.id}: ${sample.reason}`
        );
      }
      if ((summary.skippedOutOfBoundsCount ?? 0) > summary.excludedOutOfBoundsSamples.length) {
        console.log(
          `[${cfg.regionCode}] ...and ${(summary.skippedOutOfBoundsCount ?? 0) - summary.excludedOutOfBoundsSamples.length} more out-of-bounds record(s) excluded.`
        );
      }
    }

    return { entry, unavailableReason: null, validation };
  } finally {
    if (!keepIntermediate) {
      fs.rmSync(filteredPbfPath, { force: true });
      fs.rmSync(geoJsonSeqPath, { force: true });
      fs.rmSync(highwayRefsPbfPath, { force: true });
      fs.rmSync(highwayRefsOplPath, { force: true });
    }
    if (cleanupPbf && !localPbf) {
      fs.rmSync(pbfPath, { force: true });
      fs.rmSync(`${pbfPath}.part`, { force: true });
    }
  }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  ensureOsmiumAvailable();

  fs.mkdirSync(args.outDir, { recursive: true });
  fs.mkdirSync(args.cacheDir, { recursive: true });

  const manifestPath = path.join(args.outDir, 'manifest.json');
  const existingEntries = new Map<ProvinceTerritoryCode, RegionalDatasetManifestEntry>();
  if (args.regions.length < REGIONAL_SOURCE_CONFIGS.length && fs.existsSync(manifestPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ManifestDocument;
      for (const entry of existing.regions ?? []) {
        existingEntries.set(entry.regionCode, entry);
      }
    } catch {
      // Rebuild fresh manifest if prior manifest was corrupt
    }
  }

  const unavailableRegions: ManifestDocument['unavailableRegions'] = [];
  const builtReports: PackValidationReport[] = [];

  for (const cfg of args.regions) {
    try {
      const result = await processRegion({
        cfg,
        outDir: args.outDir,
        cacheDir: args.cacheDir,
        localPbf: args.localPbf,
        baseDownloadUrl: args.baseDownloadUrl,
        keepIntermediate: args.keepIntermediate,
        cleanupPbf: args.cleanupPbf,
        skipValidate: args.skipValidate,
      });

      if (result.entry) {
        existingEntries.set(cfg.regionCode, result.entry);
      }
      if (result.unavailableReason) {
        unavailableRegions.push({
          regionCode: cfg.regionCode,
          regionName: cfg.regionName,
          reason: result.unavailableReason,
          recommendedAlternative: cfg.fallbackExtractRecommended,
        });
      }
      if (result.validation) {
        builtReports.push(result.validation);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[${cfg.regionCode}] Failed: ${msg}`);
      unavailableRegions.push({
        regionCode: cfg.regionCode,
        regionName: cfg.regionName,
        reason: msg,
        recommendedAlternative: cfg.fallbackExtractRecommended,
      });
    }
  }

  const orderedRegions = Array.from(existingEntries.values()).sort((a, b) =>
    a.regionCode.localeCompare(b.regionCode)
  );

  const nationalTotals = computeNationalTotalsForFullRun({
    outDir: args.outDir,
    requestedRegionCodes: args.regions.map((r) => r.regionCode),
    validatedRegionCodes: builtReports
      .filter((r) => r.valid)
      .map((r) => r.regionCode as ProvinceTerritoryCode),
    unavailableCount: unavailableRegions.length,
    orderedRegions,
  });

  const manifest: ManifestDocument = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    license: {
      id: OSM_ODBL_LICENSE,
      name: 'Open Database License 1.0',
      url: OSM_ODBL_LICENSE_URL,
      attribution: OSM_ATTRIBUTION,
      derivedDatabaseNotice: OSM_DERIVED_NOTICE,
    },
    availableCount: orderedRegions.length,
    unavailableCount: unavailableRegions.length,
    ...(nationalTotals ? { nationalTotals } : {}),
    unavailableRegions,
    regions: orderedRegions,
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  // Copy ODbL license document into output directory alongside downloadable assets
  const licenseSrc = path.resolve(process.cwd(), 'pipelines/LICENSE-OSM-ODbL.md');
  if (fs.existsSync(licenseSrc)) {
    fs.copyFileSync(licenseSrc, path.join(args.outDir, 'ODbL-LICENSE.txt'));
  }

  console.log('\nPipeline Summary');
  console.log('----------------');
  console.log(`Generated & validated packs: ${builtReports.length}`);
  console.log(`Manifest written: ${manifestPath} (${orderedRegions.length} region(s) listed)`);
  if (unavailableRegions.length > 0) {
    console.warn(`Unavailable/failed regions (${unavailableRegions.length}):`);
    for (const u of unavailableRegions) {
      console.warn(` - ${u.regionCode} (${u.regionName}): ${u.reason}`);
      console.warn(`   Alternative: ${u.recommendedAlternative}`);
    }
    if (args.strict || builtReports.length === 0) {
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Pipeline failed:', err);
    process.exit(1);
  });
}
