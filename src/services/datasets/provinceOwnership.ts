import { normalizeProvinceCode } from '../../data/canadianRegions.ts';
import type {
  GeoPoint,
  HighwayServiceLocation,
  ProvinceTerritoryCode,
} from '../../types/roadahead.ts';

/**
 * Optional callback backed by accurate provincial/territorial boundary geometry
 * (e.g., Statistics Canada or OSM admin_level=4 multipolygons).
 * Return `'ambiguous'` when a coordinate straddles or sits directly on a border.
 * Return `null` when the coordinate falls outside available authoritative polygons.
 *
 * Simplified client polygons in `canadianRegionBoundaries.ts` MUST NOT be wired here
 * as authoritative ownership evidence.
 */
export type AuthoritativeBoundaryLookup = (
  coordinates: GeoPoint
) => ProvinceTerritoryCode | 'ambiguous' | null;

export interface LocationPackCopy {
  location: HighwayServiceLocation;
  packRegionCode: ProvinceTerritoryCode;
}

export type ProvinceResolutionReason =
  | 'osm_addr_tag'
  | 'ambiguous_conflicting_tags'
  | 'authoritative_boundary'
  | 'ambiguous_border_straddle'
  | 'record_existing_single_pack'
  | 'record_existing_consensus'
  | 'ambiguous_multi_pack'
  | 'missing_unverified';

export interface DeterministicProvinceResolution {
  provinceCode: ProvinceTerritoryCode | null;
  reason: ProvinceResolutionReason;
}

export function extractReliableSourceProvince(
  osmTags?: Record<string, string>
): ProvinceTerritoryCode | null {
  if (!osmTags) return null;
  const raw = osmTags['addr:province'] ?? osmTags['addr:state'] ?? null;
  return normalizeProvinceCode(raw);
}

function countPopulatedLocationFields(loc: HighwayServiceLocation): number {
  let count = 0;
  if (loc.municipality) count += 1;
  if (loc.address) count += 1;
  if (loc.brand) count += 1;
  if (loc.operator) count += 1;
  if (loc.openingHours) count += 1;
  if (loc.phone) count += 1;
  if (loc.website) count += 1;
  if (loc.evDetails) count += 1;
  if (loc.subcategory) count += 1;
  if (loc.highwayInfo?.exitNumber) count += 1;
  if (loc.highwayInfo?.highwayRef) count += 1;
  if (loc.highwayInfo?.highwayName) count += 1;
  if (loc.osmTags) count += Math.min(20, Object.keys(loc.osmTags).length) * 0.01;
  return count;
}

/**
 * Resolves `provinceCode` deterministically across one or more pack copies of the same OSM
 * record without relying on pack iteration order, alphabetical region ordering, or simplified
 * client polygons.
 *
 * Precedence (strictly commutative / order-independent):
 * 1. Reliable OSM source tags (`addr:province` / `addr:state`) when all present tags agree.
 * 2. Optional accurate `authoritativeBoundaryLookup` (if provided).
 * 3. Existing record `provinceCode` only when all copies unanimously agree (or single pack
 *    already has a non-null `provinceCode`).
 * 4. Otherwise `null` (ambiguous border straddle, conflicting pack-stamps, or missing data).
 */
export function resolveDeterministicProvinceOwnership(
  copies: readonly LocationPackCopy[],
  authoritativeBoundaryLookup?: AuthoritativeBoundaryLookup
): DeterministicProvinceResolution {
  if (copies.length === 0) {
    return { provinceCode: null, reason: 'missing_unverified' };
  }

  // 1. Check reliable OSM address tags across every copy (order-independent set).
  const sourceTagCodes = new Set<ProvinceTerritoryCode>();
  for (const copy of copies) {
    const tagCode = extractReliableSourceProvince(copy.location.osmTags);
    if (tagCode) sourceTagCodes.add(tagCode);
  }
  if (sourceTagCodes.size === 1) {
    return {
      provinceCode: sourceTagCodes.values().next().value!,
      reason: 'osm_addr_tag',
    };
  }
  if (sourceTagCodes.size > 1) {
    return {
      provinceCode: null,
      reason: 'ambiguous_conflicting_tags',
    };
  }

  // 2. Check optional accurate provincial/territorial boundary geometry (when available).
  if (authoritativeBoundaryLookup) {
    const boundaryResults = new Set<ProvinceTerritoryCode | 'ambiguous'>();
    for (const copy of copies) {
      const hit = authoritativeBoundaryLookup(copy.location.coordinates);
      if (hit !== null) {
        boundaryResults.add(hit);
      }
    }
    if (boundaryResults.has('ambiguous') || boundaryResults.size > 1) {
      return {
        provinceCode: null,
        reason: 'ambiguous_border_straddle',
      };
    }
    if (boundaryResults.size === 1) {
      const only = boundaryResults.values().next().value!;
      if (only !== 'ambiguous') {
        return {
          provinceCode: only,
          reason: 'authoritative_boundary',
        };
      }
    }
  }

  // 3. Preserve existing non-null record provinceCode only when unanimous across all copies.
  const existingValues = new Set<ProvinceTerritoryCode | null>();
  for (const copy of copies) {
    existingValues.add(copy.location.provinceCode ?? null);
  }

  if (copies.length === 1) {
    const only = copies[0].location.provinceCode ?? null;
    return only
      ? { provinceCode: only, reason: 'record_existing_single_pack' }
      : { provinceCode: null, reason: 'missing_unverified' };
  }

  if (existingValues.size === 1) {
    const consensus = existingValues.values().next().value!;
    return consensus
      ? { provinceCode: consensus, reason: 'record_existing_consensus' }
      : { provinceCode: null, reason: 'missing_unverified' };
  }

  // Conflicting pack-stamped provinceCode values (or missing in some copies): never guess.
  return {
    provinceCode: null,
    reason: 'ambiguous_multi_pack',
  };
}

/**
 * Selects a single deterministic copy for non-geographic metadata among duplicate copies
 * sharing the same OSM ID. Never assigns `provinceCode` from pack iteration order.
 */
export function selectDeterministicLocationCopy(
  copies: readonly LocationPackCopy[],
  resolvedProvinceCode: ProvinceTerritoryCode | null
): LocationPackCopy {
  let best = copies[0];
  let bestMatchesResolved =
    resolvedProvinceCode !== null && best.packRegionCode === resolvedProvinceCode;
  let bestScore = countPopulatedLocationFields(best.location);

  for (let i = 1; i < copies.length; i++) {
    const candidate = copies[i];
    const candidateMatchesResolved =
      resolvedProvinceCode !== null && candidate.packRegionCode === resolvedProvinceCode;
    const candidateScore = countPopulatedLocationFields(candidate.location);

    if (candidateMatchesResolved && !bestMatchesResolved) {
      best = candidate;
      bestMatchesResolved = true;
      bestScore = candidateScore;
      continue;
    }
    if (candidateMatchesResolved === bestMatchesResolved && candidateScore > bestScore) {
      best = candidate;
      bestScore = candidateScore;
    }
  }

  return best;
}
