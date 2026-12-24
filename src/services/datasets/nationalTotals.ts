import type {
  HighwayExitNode,
  HighwayServiceLocation,
  ProvinceTerritoryCode,
  RegionalDatasetManifest,
  RegionalDatasetManifestEntry,
  RegionalDatasetNationalTotals,
  RegionalDatasetPack,
} from '../../types/roadahead.ts';

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

export function getStableLocationOsmKey(
  loc: Pick<HighwayServiceLocation, 'id' | 'osmElementType' | 'osmElementId'>
): string {
  if (
    typeof loc.osmElementType === 'string' &&
    loc.osmElementType.length > 0 &&
    typeof loc.osmElementId === 'number' &&
    Number.isFinite(loc.osmElementId)
  ) {
    return `${loc.osmElementType}/${loc.osmElementId}`;
  }
  return `id:${loc.id}`;
}

export function getStableExitOsmKey(
  exit: Pick<HighwayExitNode, 'id' | 'osmElementType' | 'osmElementId'>
): string {
  if (
    typeof exit.osmElementType === 'string' &&
    exit.osmElementType.length > 0 &&
    typeof exit.osmElementId === 'number' &&
    Number.isFinite(exit.osmElementId)
  ) {
    return `exit:${exit.osmElementType}/${exit.osmElementId}`;
  }
  return `exit-id:${exit.id}`;
}

/**
 * Computes deduplicated national counts across regional dataset packs using stable
 * OSM element identity (`<type>/<id>`, falling back to record `id`).
 *
 * When multiple copies of the same OSM location disagree on category, that unique
 * location is counted once in `uniqueRecordCount` and in `categoryConflictCount`,
 * and is NOT silently assigned to any single category bucket based on pack order.
 *
 * Result is completely independent of input pack order.
 */
export function computeNationalTotalsFromPacks(
  packs: readonly RegionalDatasetPack[]
): RegionalDatasetNationalTotals {
  const categoriesByLocationKey = new Map<string, Set<string>>();
  const seenExits = new Set<string>();
  let totalLocationCopies = 0;
  let duplicateExitCopies = 0;

  for (const pack of packs) {
    const locations = Array.isArray(pack.locations) ? pack.locations : [];
    for (const loc of locations) {
      totalLocationCopies += 1;
      const key = getStableLocationOsmKey(loc);
      let cats = categoriesByLocationKey.get(key);
      if (!cats) {
        cats = new Set<string>();
        categoriesByLocationKey.set(key, cats);
      }
      cats.add(loc.category);
    }

    const exits = Array.isArray(pack.exits) ? pack.exits : [];
    for (const exit of exits) {
      const key = getStableExitOsmKey(exit);
      if (seenExits.has(key)) {
        duplicateExitCopies += 1;
        continue;
      }
      seenExits.add(key);
    }
  }

  const rawCategoryCounts: Record<string, number> = {};
  let categoryConflictCount = 0;

  for (const categories of categoriesByLocationKey.values()) {
    if (categories.size === 1) {
      const onlyCategory = categories.values().next().value!;
      rawCategoryCounts[onlyCategory] = (rawCategoryCounts[onlyCategory] ?? 0) + 1;
    } else {
      categoryConflictCount += 1;
    }
  }

  const uniqueRecordsByCategory: Record<string, number> = {};
  for (const category of Object.keys(rawCategoryCounts).sort()) {
    uniqueRecordsByCategory[category] = rawCategoryCounts[category];
  }

  const uniqueRecordCount = categoriesByLocationKey.size;
  const uniqueExitCount = seenExits.size;
  const duplicateLocationCopies = Math.max(0, totalLocationCopies - uniqueRecordCount);

  return {
    uniqueRecordCount,
    uniqueExitCount,
    uniqueTotalRecords: uniqueRecordCount + uniqueExitCount,
    uniqueRecordsByCategory,
    categoryConflictCount,
    duplicateLocationCopies,
    duplicateExitCopies,
    deduplicationKey: 'osm_element_type_and_id',
  };
}

/**
 * Validates that an optional manifest `nationalTotals` object is structurally sound
 * and internally consistent (backward-compatible when `categoryConflictCount` is omitted).
 */
export function isValidNationalTotals(value: unknown): value is RegionalDatasetNationalTotals {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (
    !isNonNegativeInteger(candidate.uniqueRecordCount) ||
    !isNonNegativeInteger(candidate.uniqueExitCount) ||
    !isNonNegativeInteger(candidate.uniqueTotalRecords)
  ) {
    return false;
  }
  if (candidate.uniqueTotalRecords !== candidate.uniqueRecordCount + candidate.uniqueExitCount) {
    return false;
  }
  if (
    candidate.categoryConflictCount !== undefined &&
    !isNonNegativeInteger(candidate.categoryConflictCount)
  ) {
    return false;
  }
  if (
    candidate.duplicateLocationCopies !== undefined &&
    !isNonNegativeInteger(candidate.duplicateLocationCopies)
  ) {
    return false;
  }
  if (
    candidate.duplicateExitCopies !== undefined &&
    !isNonNegativeInteger(candidate.duplicateExitCopies)
  ) {
    return false;
  }
  if (
    !candidate.uniqueRecordsByCategory ||
    typeof candidate.uniqueRecordsByCategory !== 'object' ||
    Array.isArray(candidate.uniqueRecordsByCategory)
  ) {
    return false;
  }
  let categorySum = 0;
  for (const count of Object.values(candidate.uniqueRecordsByCategory as Record<string, unknown>)) {
    if (!isNonNegativeInteger(count)) {
      return false;
    }
    categorySum += count;
  }
  const conflictCount =
    candidate.categoryConflictCount !== undefined
      ? (candidate.categoryConflictCount as number)
      : 0;
  return categorySum + conflictCount === candidate.uniqueRecordCount;
}

/**
 * Independently verifies a manifest's `nationalTotals` against the actual regional packs.
 * Validates unique counts, category totals, duplicate copy counters, and conflict counters.
 * Returns an array of mismatch descriptions (empty when valid).
 */
export function validateNationalTotalsAgainstPacks(
  manifestTotals: unknown,
  packs: readonly RegionalDatasetPack[]
): string[] {
  if (!isValidNationalTotals(manifestTotals)) {
    return ['manifest.nationalTotals is malformed or internally inconsistent.'];
  }

  const expected = computeNationalTotalsFromPacks(packs);
  const errors: string[] = [];

  if (manifestTotals.uniqueRecordCount !== expected.uniqueRecordCount) {
    errors.push(
      `nationalTotals.uniqueRecordCount (${manifestTotals.uniqueRecordCount}) != recalculated (${expected.uniqueRecordCount}).`
    );
  }
  if (manifestTotals.uniqueExitCount !== expected.uniqueExitCount) {
    errors.push(
      `nationalTotals.uniqueExitCount (${manifestTotals.uniqueExitCount}) != recalculated (${expected.uniqueExitCount}).`
    );
  }
  if (manifestTotals.uniqueTotalRecords !== expected.uniqueTotalRecords) {
    errors.push(
      `nationalTotals.uniqueTotalRecords (${manifestTotals.uniqueTotalRecords}) != recalculated (${expected.uniqueTotalRecords}).`
    );
  }

  const actualConflicts = manifestTotals.categoryConflictCount ?? 0;
  const expectedConflicts = expected.categoryConflictCount ?? 0;
  if (actualConflicts !== expectedConflicts) {
    errors.push(
      `nationalTotals.categoryConflictCount (${actualConflicts}) != recalculated (${expectedConflicts}).`
    );
  }

  if (
    manifestTotals.duplicateLocationCopies !== undefined &&
    manifestTotals.duplicateLocationCopies !== expected.duplicateLocationCopies
  ) {
    errors.push(
      `nationalTotals.duplicateLocationCopies (${manifestTotals.duplicateLocationCopies}) != recalculated (${expected.duplicateLocationCopies}).`
    );
  }
  if (
    manifestTotals.duplicateExitCopies !== undefined &&
    manifestTotals.duplicateExitCopies !== expected.duplicateExitCopies
  ) {
    errors.push(
      `nationalTotals.duplicateExitCopies (${manifestTotals.duplicateExitCopies}) != recalculated (${expected.duplicateExitCopies}).`
    );
  }

  const allCategoryKeys = new Set([
    ...Object.keys(manifestTotals.uniqueRecordsByCategory),
    ...Object.keys(expected.uniqueRecordsByCategory),
  ]);
  for (const key of Array.from(allCategoryKeys).sort()) {
    const actualCat = manifestTotals.uniqueRecordsByCategory[key] ?? 0;
    const expectedCat = expected.uniqueRecordsByCategory[key] ?? 0;
    if (actualCat !== expectedCat) {
      errors.push(
        `nationalTotals.uniqueRecordsByCategory.${key} (${actualCat}) != recalculated (${expectedCat}).`
      );
    }
  }

  return errors;
}

export interface LandingManifestStats {
  regionCount: number;
  totalServices: number;
  totalExits: number;
  totalBytes: number;
  latestSnapshot: string;
  usesUniqueNationalTotals: boolean;
  byCategory: {
    fuel: number;
    ev: number;
    restaurant: number;
    restArea: number;
    washroom: number;
    hotel: number;
    truckStop: number;
  };
  sampleRegions: RegionalDatasetManifestEntry[];
}

const SAMPLE_REGION_CODES: readonly ProvinceTerritoryCode[] = [
  'BC',
  'AB',
  'ON',
  'QC',
  'NS',
  'NB',
];

/**
 * Resolves homepage statistics from a manifest.
 * Prefers validated `manifest.nationalTotals` for unique national service/exit/category counts
 * while always preserving per-region rows and total download sizes.
 * Falls back cleanly to summing per-region counts for older manifests without `nationalTotals`.
 */
export function resolveLandingManifestStats(
  manifest: RegionalDatasetManifest | null | undefined
): LandingManifestStats | null {
  const regions = manifest?.regions ?? [];
  if (regions.length === 0) return null;

  let totalBytes = 0;
  let sumServices = 0;
  let sumExits = 0;
  let sumFuel = 0;
  let sumEv = 0;
  let sumRestaurant = 0;
  let sumRestArea = 0;
  let sumWashroom = 0;
  let sumHotel = 0;
  let sumTruckStop = 0;

  for (const r of regions) {
    sumServices += r.recordCount;
    sumExits += r.exitCount;
    totalBytes += r.byteSize;
    const cats = r.recordsByCategory ?? {};
    sumFuel += cats.fuel ?? 0;
    sumEv += cats.ev_charging ?? 0;
    sumRestaurant += cats.restaurant ?? 0;
    sumRestArea += cats.rest_area ?? 0;
    sumWashroom += cats.washroom ?? 0;
    sumHotel += cats.hotel ?? 0;
    sumTruckStop += cats.truck_stop ?? 0;
  }

  const latestSnapshot = regions
    .map((r) => r.snapshotDate)
    .sort()
    .at(-1);

  const hasValidUniqueTotals = isValidNationalTotals(manifest?.nationalTotals);
  const uniqueTotals = hasValidUniqueTotals ? manifest!.nationalTotals! : null;
  const uniqueCats = uniqueTotals?.uniqueRecordsByCategory ?? {};

  return {
    regionCount: regions.length,
    totalServices: uniqueTotals ? uniqueTotals.uniqueRecordCount : sumServices,
    totalExits: uniqueTotals ? uniqueTotals.uniqueExitCount : sumExits,
    totalBytes,
    latestSnapshot: latestSnapshot ?? '2026-12-18',
    usesUniqueNationalTotals: hasValidUniqueTotals,
    byCategory: uniqueTotals
      ? {
          fuel: uniqueCats.fuel ?? 0,
          ev: uniqueCats.ev_charging ?? 0,
          restaurant: uniqueCats.restaurant ?? 0,
          restArea: uniqueCats.rest_area ?? 0,
          washroom: uniqueCats.washroom ?? 0,
          hotel: uniqueCats.hotel ?? 0,
          truckStop: uniqueCats.truck_stop ?? 0,
        }
      : {
          fuel: sumFuel,
          ev: sumEv,
          restaurant: sumRestaurant,
          restArea: sumRestArea,
          washroom: sumWashroom,
          hotel: sumHotel,
          truckStop: sumTruckStop,
        },
    sampleRegions: regions.filter((r) => SAMPLE_REGION_CODES.includes(r.regionCode)),
  };
}
