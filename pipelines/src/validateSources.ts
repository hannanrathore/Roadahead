import { pathToFileURL } from 'node:url';
import {
  REGIONAL_SOURCE_CONFIGS,
  type RegionalSourceConfig,
  type SourceAvailabilityStatus,
} from '../config/regions.ts';

export interface SourceValidationResult {
  regionCode: RegionalSourceConfig['regionCode'];
  regionName: string;
  sourceUrl: string;
  resolvedUrl: string | null;
  checksumUrl: string;
  httpStatus: number | null;
  checksumStatus: number | null;
  contentLengthBytes: number | null;
  lastModified: string | null;
  availabilityStatus: SourceAvailabilityStatus;
  recommendedAlternative: string | null;
  error: string | null;
}

export async function validateSingleSource(
  cfg: RegionalSourceConfig,
  timeoutMs = 15000
): Promise<SourceValidationResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(cfg.sourceUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
    });

    const checksumRes = await fetch(cfg.checksumUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
    }).catch(() => null);

    const contentLengthHeader = res.headers.get('content-length');
    const contentLengthBytes = contentLengthHeader ? Number(contentLengthHeader) : null;
    const lastModified = res.headers.get('last-modified');
    const isOk = res.ok && res.status === 200;

    return {
      regionCode: cfg.regionCode,
      regionName: cfg.regionName,
      sourceUrl: cfg.sourceUrl,
      resolvedUrl: res.url || cfg.sourceUrl,
      checksumUrl: cfg.checksumUrl,
      httpStatus: res.status,
      checksumStatus: checksumRes?.status ?? null,
      contentLengthBytes: Number.isFinite(contentLengthBytes) ? contentLengthBytes : null,
      lastModified,
      availabilityStatus: isOk ? 'available' : 'unavailable',
      recommendedAlternative: isOk ? null : cfg.fallbackExtractRecommended,
      error: isOk ? null : `HTTP ${res.status} ${res.statusText}`.trim(),
    };
  } catch (err) {
    return {
      regionCode: cfg.regionCode,
      regionName: cfg.regionName,
      sourceUrl: cfg.sourceUrl,
      resolvedUrl: null,
      checksumUrl: cfg.checksumUrl,
      httpStatus: null,
      checksumStatus: null,
      contentLengthBytes: null,
      lastModified: null,
      availabilityStatus: 'unavailable',
      recommendedAlternative: cfg.fallbackExtractRecommended,
      error: err instanceof Error ? err.message : 'Request failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function validateAllSources(
  configs: RegionalSourceConfig[] = REGIONAL_SOURCE_CONFIGS
): Promise<SourceValidationResult[]> {
  const results: SourceValidationResult[] = [];
  for (const cfg of configs) {
    results.push(await validateSingleSource(cfg));
  }
  return results;
}

async function main() {
  const jsonFlag = process.argv.includes('--json');
  const results = await validateAllSources();
  const unavailable = results.filter((r) => r.availabilityStatus !== 'available');

  if (jsonFlag) {
    console.log(
      JSON.stringify(
        {
          checkedAt: new Date().toISOString(),
          totalRegions: results.length,
          availableCount: results.length - unavailable.length,
          unavailableCount: unavailable.length,
          results,
        },
        null,
        2
      )
    );
  } else {
    console.log('RoadAhead Canadian OSM Source URL Validation');
    console.log('============================================');
    for (const r of results) {
      const sizeMb =
        r.contentLengthBytes !== null ? `${(r.contentLengthBytes / (1024 * 1024)).toFixed(1)} MB` : 'n/a';
      console.log(
        `${r.regionCode} (${r.regionName}): ${r.availabilityStatus.toUpperCase()} | HTTP ${r.httpStatus ?? 'ERR'} | ${sizeMb} | ${r.resolvedUrl ?? r.sourceUrl}`
      );
      if (r.availabilityStatus !== 'available') {
        console.log(`   -> Gap / Alternative: ${r.recommendedAlternative}`);
      }
    }
    console.log(
      `\nSummary: ${results.length - unavailable.length}/${results.length} sources reachable, ${unavailable.length} unavailable.`
    );
  }

  if (unavailable.length > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Source validation failed:', err);
    process.exit(1);
  });
}
