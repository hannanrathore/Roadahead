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

export type SourceProvinceTagResult =
  | { status: 'resolved'; provinceCode: ProvinceTerritoryCode }
  | { status: 'conflict' }
  | { status: 'missing' };

export type ProvinceResolutionReason =
  | 'osm_addr_tag'
  | 'ambiguous_conflicting_tags'
  | 'authoritative_boundary'
  | 'ambiguous_border_straddle'
  | 'missing_unverified';

export interface DeterministicProvinceResolution {
  provinceCode: ProvinceTerritoryCode | null;
  reason: ProvinceResolutionReason;
}

/**
 * Extracts reliable province/territory ownership from OSM address tags.
 * Checks BOTH `addr:province` and `addr:state` so intra-record conflicts return `'conflict'`
 * rather than letting one tag silently mask the other.
 */
export function extractReliableSourceProvince(
  osmTags?: Record<string, string>
): SourceProvinceTagResult {
  if (!osmTags) return { status: 'missing' };

  const provCode = normalizeProvinceCode(osmTags['addr:province'] ?? null);
  const stateCode = normalizeProvinceCode(osmTags['addr:state'] ?? null);

  if (provCode && stateCode && provCode !== stateCode) {
    return { status: 'conflict' };
  }
  const resolved = provCode ?? stateCode;
  return resolved ? { status: 'resolved', provinceCode: resolved } : { status: 'missing' };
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
 * Builds a deterministic, pack-independent fingerprint for non-geographic metadata so
 * equal-quality duplicate copies always break ties identically regardless of query order,
 * without relying on first-pack-wins or alphabetical province codes.
 */
function buildNonGeographicContentKey(loc: HighwayServiceLocation): string {
  const sortedTags = loc.osmTags
    ? Object.keys(loc.osmTags)
        .sort()
        .map((k) => [k, loc.osmTags![k]])
    : [];

  return JSON.stringify({
    id: loc.id,
    name: loc.name ?? null,
    category: loc.category,
    subcategory: loc.subcategory ?? null,
    lat: loc.coordinates.lat,
    lng: loc.coordinates.lng,
    municipality: loc.municipality ?? null,
    address: loc.address ?? null,
    brand: loc.brand ?? null,
    operator: loc.operator ?? null,
    openingHours: loc.openingHours ?? null,
    phone: loc.phone ?? null,
    website: loc.website ?? null,
    direction: loc.direction ?? null,
    evDetails: loc.evDetails ?? null,
    highwayInfo: {
      exitNumber: loc.highwayInfo?.exitNumber ?? null,
      highwayName: loc.highwayInfo?.highwayName ?? null,
      highwayRef: loc.highwayInfo?.highwayRef ?? null,
      junctionName: loc.highwayInfo?.junctionName ?? null,
    },
    osmTags: sortedTags,
  });
}

/**
 * Resolves `provinceCode` deterministically across one or more pack copies of the same OSM
 * record without relying on pack iteration order, alphabetical region ordering, simplified
 * client polygons, or unmarked pipeline-stamped `location.provinceCode` values.
 *
 * Precedence (strictly commutative / order-independent):
 * 1. Reliable OSM source tags (`addr:province` / `addr:state`) when present and conflict-free
 *    both within each record and across all duplicate copies.
 * 2. Optional accurate `authoritativeBoundaryLookup` (when explicitly supplied).
 * 3. Otherwise `null` (`missing_unverified`) — unmarked `location.provinceCode` values
 *    (including `osm_regional_snapshot` pack-stamps) are NOT trusted as geographic ownership.
 */
export function resolveDeterministicProvinceOwnership(
  copies: readonly LocationPackCopy[],
  authoritativeBoundaryLookup?: AuthoritativeBoundaryLookup
): DeterministicProvinceResolution {
  if (copies.length === 0) {
    return { provinceCode: null, reason: 'missing_unverified' };
  }

  // 1. Check reliable OSM address tags within each record and across every copy.
  const sourceTagCodes = new Set<ProvinceTerritoryCode>();
  for (const copy of copies) {
    const tagResult = extractReliableSourceProvince(copy.location.osmTags);
    if (tagResult.status === 'conflict') {
      return {
        provinceCode: null,
        reason: 'ambiguous_conflicting_tags',
      };
    }
    if (tagResult.status === 'resolved') {
      sourceTagCodes.add(tagResult.provinceCode);
    }
  }
  if (sourceTagCodes.size > 1) {
    return {
      provinceCode: null,
      reason: 'ambiguous_conflicting_tags',
    };
  }
  if (sourceTagCodes.size === 1) {
    return {
      provinceCode: sourceTagCodes.values().next().value!,
      reason: 'osm_addr_tag',
    };
  }

  // 2. Check optional accurate provincial/territorial boundary geometry (when supplied).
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

  // 3. Do not trust unmarked pipeline-stamped location.provinceCode values.
  return {
    provinceCode: null,
    reason: 'missing_unverified',
  };
}

/**
 * Selects a single deterministic copy for non-geographic metadata among duplicate copies
 * sharing the same OSM ID.
 *
 * Tie-break order (independent of pack iteration order and alphabetical province ordering):
 * 1. When ownership is resolved, prefer a copy whose pack matches `resolvedProvinceCode`.
 * 2. Higher count of populated non-geographic metadata fields.
 * 3. Canonical serialized content key of non-geographic metadata (lexicographic).
 */
export function selectDeterministicLocationCopy(
  copies: readonly LocationPackCopy[],
  resolvedProvinceCode: ProvinceTerritoryCode | null
): LocationPackCopy {
  let best = copies[0];
  let bestMatchesResolved =
    resolvedProvinceCode !== null && best.packRegionCode === resolvedProvinceCode;
  let bestScore = countPopulatedLocationFields(best.location);
  let bestContentKey = buildNonGeographicContentKey(best.location);

  for (let i = 1; i < copies.length; i++) {
    const candidate = copies[i];
    const candidateMatchesResolved =
      resolvedProvinceCode !== null && candidate.packRegionCode === resolvedProvinceCode;
    const candidateScore = countPopulatedLocationFields(candidate.location);

    if (candidateMatchesResolved && !bestMatchesResolved) {
      best = candidate;
      bestMatchesResolved = true;
      bestScore = candidateScore;
      bestContentKey = buildNonGeographicContentKey(candidate.location);
      continue;
    }
    if (candidateMatchesResolved !== bestMatchesResolved) {
      continue;
    }
    if (candidateScore > bestScore) {
      best = candidate;
      bestScore = candidateScore;
      bestContentKey = buildNonGeographicContentKey(candidate.location);
      continue;
    }
    if (candidateScore === bestScore) {
      const candidateContentKey = buildNonGeographicContentKey(candidate.location);
      if (candidateContentKey < bestContentKey) {
        best = candidate;
        bestContentKey = candidateContentKey;
      }
    }
  }

  return best;
}
