import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type {
  ProvinceTerritoryCode,
  RegionalDatasetManifest,
  RegionalDatasetPack,
} from '../src/types/roadahead.ts';
import { REGIONAL_SOURCE_CONFIGS } from '../pipelines/config/regions.ts';
import { validateRegionalPackArchive } from '../pipelines/src/validatePack.ts';
import { validateDecompressedPack } from '../src/services/datasets/regionalDatasetManager.ts';
import {
  isValidNationalTotals,
  validateNationalTotalsAgainstPacks,
} from '../src/services/datasets/nationalTotals.ts';

interface PipelineManifestDocument extends RegionalDatasetManifest {
  unavailableRegions?: Array<{
    regionCode: string;
    regionName?: string;
    reason?: string;
    recommendedAlternative?: string;
  }>;
}

function parseArgs(argv: string[]): {
  dir: string;
  expectedCodes: ProvinceTerritoryCode[];
} {
  let dir = path.resolve(process.cwd(), 'pipelines/output');
  let expectedArg = 'all';

  for (const arg of argv) {
    if (arg.startsWith('--dir=')) {
      dir = path.resolve(process.cwd(), arg.slice('--dir='.length).trim());
    } else if (arg.startsWith('--expected-regions=')) {
      expectedArg = arg.slice('--expected-regions='.length).trim();
    }
  }

  const allCodes = REGIONAL_SOURCE_CONFIGS.map((r) => r.regionCode);
  let expectedCodes: ProvinceTerritoryCode[];
  if (!expectedArg || expectedArg.toLowerCase() === 'all') {
    expectedCodes = allCodes;
  } else {
    const validSet = new Set<string>(allCodes);
    const parsed = expectedArg
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    for (const code of parsed) {
      if (!validSet.has(code)) {
        throw new Error(
          `Unknown region code "${code}". Expected one of: ${allCodes.join(', ')}`
        );
      }
    }
    expectedCodes = Array.from(new Set(parsed)) as ProvinceTerritoryCode[];
  }

  return { dir, expectedCodes };
}

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function main(): void {
  const { dir, expectedCodes } = parseArgs(process.argv.slice(2));
  const errors: string[] = [];

  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    fail(`Dataset output directory does not exist: ${dir}`);
  }

  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail(`Missing manifest.json in ${dir}`);
  }

  const licensePath = path.join(dir, 'ODbL-LICENSE.txt');
  if (!fs.existsSync(licensePath)) {
    errors.push(`Missing ODbL-LICENSE.txt in ${dir}`);
  } else {
    const licenseContent = fs.readFileSync(licensePath, 'utf8').trim();
    if (licenseContent.length === 0) {
      errors.push(`ODbL-LICENSE.txt is empty in ${dir}`);
    }
  }

  let manifest: PipelineManifestDocument;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PipelineManifestDocument;
  } catch (err) {
    fail(
      `Invalid manifest.json JSON in ${dir}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (manifest.license?.id !== 'ODbL-1.0') {
    errors.push(`Expected manifest license.id "ODbL-1.0", got "${String(manifest.license?.id)}"`);
  }

  if (!Array.isArray(manifest.regions)) {
    fail('manifest.json is missing regions array.');
  }

  const unavailableCount = manifest.unavailableCount ?? 0;
  const unavailableList = manifest.unavailableRegions ?? [];
  if (unavailableCount !== 0 || unavailableList.length !== 0) {
    errors.push(
      `Manifest reports unavailable regions (unavailableCount=${unavailableCount}, list=${unavailableList.map((u) => u.regionCode).join(',') || 'none'})`
    );
  }

  if (manifest.availableCount !== expectedCodes.length) {
    errors.push(
      `Manifest availableCount (${manifest.availableCount}) does not match expected region count (${expectedCodes.length})`
    );
  }

  const seenManifestCodes = new Set<string>();
  const entryByCode = new Map<string, (typeof manifest.regions)[number]>();
  for (const entry of manifest.regions) {
    if (seenManifestCodes.has(entry.regionCode)) {
      errors.push(`Duplicate regionCode "${entry.regionCode}" in manifest.json`);
    }
    seenManifestCodes.add(entry.regionCode);
    entryByCode.set(entry.regionCode, entry);
  }

  let totalServices = 0;
  let totalExits = 0;
  let totalGzBytes = 0;
  let totalUncompressedBytes = 0;
  let warningCount = 0;
  let passedRegions = 0;
  const verifiedPacks: RegionalDatasetPack[] = [];

  console.log(`Verifying ${expectedCodes.length} expected dataset(s) in ${dir}`);

  for (const code of expectedCodes) {
    const entry = entryByCode.get(code);
    if (!entry) {
      errors.push(`Missing manifest entry for expected region ${code}`);
      continue;
    }

    const expectedFileName = `${code.toLowerCase()}.json.gz`;
    if (entry.fileName !== expectedFileName) {
      errors.push(
        `Unexpected fileName for ${code}: expected "${expectedFileName}", got "${String(entry.fileName)}"`
      );
      continue;
    }

    const archivePath = path.join(dir, expectedFileName);
    if (!fs.existsSync(archivePath)) {
      errors.push(`Missing archive file for ${code}: ${archivePath}`);
      continue;
    }

    const archiveReport = validateRegionalPackArchive({
      archivePath,
      manifestEntry: entry,
    });

    if (!archiveReport.valid) {
      errors.push(
        `${code} failed archive validation: ${archiveReport.errors.join('; ')}`
      );
      continue;
    }

    let decompressedPack: unknown;
    try {
      const gzBuf = fs.readFileSync(archivePath);
      decompressedPack = JSON.parse(zlib.gunzipSync(gzBuf).toString('utf8'));
    } catch (err) {
      errors.push(
        `${code} failed gzip/JSON decompression: ${err instanceof Error ? err.message : String(err)}`
      );
      continue;
    }

    try {
      validateDecompressedPack({
        pack: decompressedPack,
        expectedRegionCode: code,
        manifestEntry: entry,
      });
    } catch (err) {
      errors.push(
        `${code} failed frontend validation: ${err instanceof Error ? err.message : String(err)}`
      );
      continue;
    }

    passedRegions++;
    verifiedPacks.push(decompressedPack as RegionalDatasetPack);
    totalServices += entry.recordCount;
    totalExits += entry.exitCount;
    totalGzBytes += entry.byteSize;
    totalUncompressedBytes += entry.uncompressedByteSize ?? archiveReport.uncompressedBytes;
    warningCount += archiveReport.warnings.length;

    console.log(
      `PASS ${code} | ${expectedFileName} | services=${entry.recordCount} | exits=${entry.exitCount} | gz=${entry.byteSize}B | warnings=${archiveReport.warnings.length} | sha256=${(entry.sha256 ?? archiveReport.sha256).slice(0, 12)}...`
    );
    for (const warning of archiveReport.warnings) {
      console.log(`  WARN ${code}: ${warning}`);
    }
  }

  const allRegionsCount = REGIONAL_SOURCE_CONFIGS.length;
  if (manifest.nationalTotals !== undefined) {
    if (!isValidNationalTotals(manifest.nationalTotals)) {
      errors.push('manifest.nationalTotals is malformed or internally inconsistent.');
    } else if (
      expectedCodes.length === allRegionsCount &&
      verifiedPacks.length === allRegionsCount
    ) {
      const totalsErrors = validateNationalTotalsAgainstPacks(
        manifest.nationalTotals,
        verifiedPacks
      );
      if (totalsErrors.length > 0) {
        errors.push(...totalsErrors);
      } else {
        console.log(
          `PASS nationalTotals | uniqueServices=${manifest.nationalTotals.uniqueRecordCount} | uniqueExits=${manifest.nationalTotals.uniqueExitCount} | uniqueTotal=${manifest.nationalTotals.uniqueTotalRecords} | conflicts=${manifest.nationalTotals.categoryConflictCount ?? 0} | rawSum=${totalServices + totalExits}`
        );
      }
    }
  }

  console.log(
    `Summary: ${passedRegions}/${expectedCodes.length} passed | services=${totalServices} | exits=${totalExits} | total=${totalServices + totalExits} | gz=${totalGzBytes}B (${(totalGzBytes / (1024 * 1024)).toFixed(2)} MiB) | uncompressed=${(totalUncompressedBytes / (1024 * 1024)).toFixed(2)} MiB | warnings=${warningCount}`
  );

  if (errors.length > 0) {
    console.error(`\nVerification failed with ${errors.length} error(s):`);
    for (const err of errors) {
      console.error(` - ${err}`);
    }
    process.exit(1);
  }
}

main();
