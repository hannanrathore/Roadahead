import type {
  HighwayServiceLocation,
  ServiceCategory,
} from '../types/roadahead';

const EARTH_RADIUS_KM = 6371;

function localHaversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

const GENERIC_FALLBACK_NAMES = new Set([
  'fuel station',
  'gas station',
  'petrol station',
  'service station',
  'truck stop & fuel',
  'truck stop',
  'truck parking area',
  'truck parking',
  'ev charging station',
  'charging station',
  'highway service plaza',
  'service plaza',
  'highway rest area',
  'rest area',
  'public washroom',
  'washroom',
  'washrooms',
  'toilet',
  'toilets',
  'restroom',
  'restrooms',
  'quick-service food',
  'quick service food',
  'fast food',
  'highway cafe',
  'cafe',
  'restaurant',
  'hotel / lodging',
  'highway motel',
  'hotel',
  'motel',
  'parking',
  'drinking water',
  'water tap',
  'water fountain',
  'public shower',
  'shower',
  'showers',
  'picnic site',
  'picnic area',
  'picnic table',
  'picnic shelter',
  'beach',
  'beach resort',
  'park',
  'nature reserve',
  'national park',
  'viewpoint',
  'scenic viewpoint',
  'tourist attraction',
  'attraction',
  'campsite',
  'campground',
  'camp site',
  'rv park',
  'rv / caravan site',
  'caravan site',
  'playground',
  'unknown',
  'unnamed',
]);

function normalizeText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isGenericServiceName(loc: HighwayServiceLocation): boolean {
  const norm = normalizeText(loc.name);
  if (!norm || norm.length < 3) return true;
  if (GENERIC_FALLBACK_NAMES.has(norm)) return true;

  // If raw OSM tags exist, require at least one explicit identifying tag (name/brand/operator)
  if (loc.osmTags) {
    const hasRealTagName = Boolean(
      loc.osmTags.name?.trim() ||
        loc.osmTags.brand?.trim() ||
        loc.osmTags.operator?.trim()
    );
    if (!hasRealTagName) return true;
  }
  return false;
}

type CardinalToken = 'north' | 'south' | 'east' | 'west';

function extractCardinalTokens(name: string): Set<CardinalToken> {
  const tokens = normalizeText(name).split(' ');
  const found = new Set<CardinalToken>();
  for (const tok of tokens) {
    if (tok === 'north' || tok === 'northbound' || tok === 'nb' || tok === 'nord') {
      found.add('north');
    } else if (tok === 'south' || tok === 'southbound' || tok === 'sb' || tok === 'sud') {
      found.add('south');
    } else if (tok === 'east' || tok === 'eastbound' || tok === 'eb' || tok === 'est') {
      found.add('east');
    } else if (tok === 'west' || tok === 'westbound' || tok === 'wb' || tok === 'ouest') {
      found.add('west');
    }
  }
  return found;
}

function parseDirectionBearingDeg(raw?: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  if (/^\d{1,3}(\.\d+)?$/.test(cleaned)) {
    const num = Number.parseFloat(cleaned);
    if (Number.isFinite(num) && num >= 0 && num <= 360) return num % 360;
  }
  switch (cleaned) {
    case 'n':
    case 'nb':
    case 'north':
    case 'northbound':
      return 0;
    case 'ne':
    case 'northeast':
    case 'north-east':
      return 45;
    case 'e':
    case 'eb':
    case 'east':
    case 'eastbound':
      return 90;
    case 'se':
    case 'southeast':
    case 'south-east':
      return 135;
    case 's':
    case 'sb':
    case 'south':
    case 'southbound':
      return 180;
    case 'sw':
    case 'southwest':
    case 'south-west':
      return 225;
    case 'w':
    case 'wb':
    case 'west':
    case 'westbound':
      return 270;
    case 'nw':
    case 'northwest':
    case 'north-west':
      return 315;
    default:
      return null;
  }
}

function directionsConflict(a: HighwayServiceLocation, b: HighwayServiceLocation): boolean {
  const dirA = parseDirectionBearingDeg(
    a.direction || a.osmTags?.direction || a.osmTags?.bound
  );
  const dirB = parseDirectionBearingDeg(
    b.direction || b.osmTags?.direction || b.osmTags?.bound
  );
  if (dirA !== null && dirB !== null) {
    const diff = Math.abs(dirA - dirB) % 360;
    const minDiff = diff > 180 ? 360 - diff : diff;
    if (minDiff >= 90) return true;
  }

  const cardA = extractCardinalTokens(a.name);
  const cardB = extractCardinalTokens(b.name);
  if (cardA.size > 0 || cardB.size > 0) {
    if (cardA.size !== cardB.size) return true;
    for (const c of cardA) {
      if (!cardB.has(c)) return true;
    }
  }

  return false;
}

function normalizeStreet(raw?: string | null): string {
  if (!raw) return '';
  return normalizeText(raw)
    .replace(/\bstreet\b/g, 'st')
    .replace(/\bavenue\b/g, 'ave')
    .replace(/\broad\b/g, 'rd')
    .replace(/\bdrive\b/g, 'dr')
    .replace(/\bboulevard\b/g, 'blvd')
    .replace(/\bhighway\b/g, 'hwy')
    .replace(/\s+/g, ' ')
    .trim();
}

function addressesConflict(a: HighwayServiceLocation, b: HighwayServiceLocation): boolean {
  const houseA = normalizeText(a.osmTags?.['addr:housenumber']);
  const houseB = normalizeText(b.osmTags?.['addr:housenumber']);
  if (houseA && houseB && houseA !== houseB) {
    return true;
  }

  const streetA = normalizeStreet(a.osmTags?.['addr:street'] || a.highwayInfo.highwayName);
  const streetB = normalizeStreet(b.osmTags?.['addr:street'] || b.highwayInfo.highwayName);
  if (streetA && streetB && streetA !== streetB) {
    return true;
  }

  return false;
}

function evSpecsCompatible(a: HighwayServiceLocation, b: HighwayServiceLocation): boolean {
  const opA = normalizeText(a.operator || a.brand || a.name);
  const opB = normalizeText(b.operator || b.brand || b.name);
  if (opA && opB && opA !== opB) return false;

  const evA = a.evDetails;
  const evB = b.evDetails;
  if (!evA || !evB) return true;

  if (evA.capacity && evB.capacity && evA.capacity.trim() !== evB.capacity.trim()) {
    return false;
  }
  if (
    evA.maxOutputKw &&
    evB.maxOutputKw &&
    evA.maxOutputKw.trim().toLowerCase() !== evB.maxOutputKw.trim().toLowerCase()
  ) {
    return false;
  }
  if (evA.connectorTypes.length > 0 && evB.connectorTypes.length > 0) {
    const setA = new Set(evA.connectorTypes);
    const sameSet =
      evA.connectorTypes.length === evB.connectorTypes.length &&
      evB.connectorTypes.every((c) => setA.has(c));
    if (!sameSet) return false;
  }

  return true;
}

function getMergeMaxDistanceKm(
  a: HighwayServiceLocation,
  b: HighwayServiceLocation
): number | null {
  if (a.category !== b.category) return null;
  if (isGenericServiceName(a) || isGenericServiceName(b)) return null;

  const normNameA = normalizeText(a.name);
  const normNameB = normalizeText(b.name);
  if (!normNameA || normNameA !== normNameB) return null;

  if (directionsConflict(a, b)) return null;
  if (addressesConflict(a, b)) return null;

  const typeA = a.osmElementType ?? 'node';
  const typeB = b.osmElementType ?? 'node';
  const isNodeAndArea = typeA !== typeB;

  if (a.category === 'ev_charging') {
    // Distinct EV charger pedestals sitting metres apart MUST be preserved.
    // Only merge a point node inside its enclosing station way/relation polygon (<= 35 m).
    if (!isNodeAndArea) return null;
    if (!evSpecsCompatible(a, b)) return null;
    return 0.035;
  }

  // Distinct drinking water taps, picnic tables, showers, playgrounds, and viewpoints
  // often sit close together in the same park — never merge same-type nodes/ways carelessly.
  if (
    a.category === 'drinking_water' ||
    a.category === 'shower' ||
    a.category === 'playground' ||
    a.category === 'viewpoint' ||
    (a.category === 'picnic_site' && a.subcategory === 'picnic_table')
  ) {
    if (!isNodeAndArea) return null;
    return 0.04;
  }

  if (a.category === 'park' || a.category === 'beach' || a.category === 'campsite' || a.category === 'attraction') {
    if (isNodeAndArea) return 0.25;
    return 0.05;
  }

  if (isNodeAndArea) {
    return 0.12; // 120 m for building/plaza polygon centroid vs entrance node
  }

  // Same OSM element type (e.g. two nodes): only merge very tight true duplicates
  const streetA = normalizeStreet(a.osmTags?.['addr:street']);
  const streetB = normalizeStreet(b.osmTags?.['addr:street']);
  return streetA && streetB && streetA === streetB ? 0.04 : 0.025;
}

function metadataScore(loc: HighwayServiceLocation): number {
  let score = loc.rawTagsCount ?? (loc.osmTags ? Object.keys(loc.osmTags).length : 0);
  if (loc.osmElementType === 'way') score += 2;
  else if (loc.osmElementType === 'relation') score += 3;
  if (loc.address) score += 2;
  if (loc.openingHours) score += 2;
  if (loc.phone) score += 1;
  if (loc.website) score += 1;
  if (loc.highwayInfo.exitNumber) score += 2;
  if (loc.highwayInfo.highwayRef) score += 2;
  return score;
}

function mergeTwoRecords(
  first: HighwayServiceLocation,
  second: HighwayServiceLocation
): HighwayServiceLocation {
  const scoreFirst = metadataScore(first);
  const scoreSecond = metadataScore(second);

  const winner =
    scoreFirst > scoreSecond
      ? first
      : scoreSecond > scoreFirst
      ? second
      : first.id.localeCompare(second.id) <= 0
      ? first
      : second;
  const loser = winner === first ? second : first;

  const mergedAmenities = { ...winner.amenities };
  (Object.keys(mergedAmenities) as Array<keyof typeof mergedAmenities>).forEach((k) => {
    if (
      (mergedAmenities[k] === 'unavailable' || mergedAmenities[k] === undefined) &&
      loser.amenities[k] !== undefined &&
      loser.amenities[k] !== 'unavailable'
    ) {
      mergedAmenities[k] = loser.amenities[k];
    }
  });
  (Object.keys(loser.amenities) as Array<keyof typeof loser.amenities>).forEach((k) => {
    if (mergedAmenities[k] === undefined && loser.amenities[k] !== undefined) {
      mergedAmenities[k] = loser.amenities[k];
    }
  });

  const existingRecords =
    winner.mergedRecords && winner.mergedRecords.length > 0
      ? winner.mergedRecords
      : [
          {
            id: winner.id,
            osmElementType: winner.osmElementType,
            osmElementId: winner.osmElementId,
            osmElementUrl: winner.osmElementUrl,
          },
        ];

  const loserRecords =
    loser.mergedRecords && loser.mergedRecords.length > 0
      ? loser.mergedRecords
      : [
          {
            id: loser.id,
            osmElementType: loser.osmElementType,
            osmElementId: loser.osmElementId,
            osmElementUrl: loser.osmElementUrl,
          },
        ];

  const seenRecordIds = new Set<string>();
  const combinedRecords: NonNullable<HighwayServiceLocation['mergedRecords']> = [];
  for (const rec of [...existingRecords, ...loserRecords]) {
    if (!seenRecordIds.has(rec.id)) {
      seenRecordIds.add(rec.id);
      combinedRecords.push(rec);
    }
  }
  combinedRecords.sort((a, b) => a.id.localeCompare(b.id));

  const mergedOsmTags =
    winner.osmTags || loser.osmTags
      ? { ...(loser.osmTags ?? {}), ...(winner.osmTags ?? {}) }
      : undefined;

  return {
    ...winner,
    municipality: winner.municipality ?? loser.municipality,
    address: winner.address ?? loser.address,
    brand: winner.brand ?? loser.brand,
    operator: winner.operator ?? loser.operator,
    openingHours: winner.openingHours ?? loser.openingHours,
    phone: winner.phone ?? loser.phone,
    website: winner.website ?? loser.website,
    direction: winner.direction ?? loser.direction,
    evDetails: winner.evDetails ?? loser.evDetails,
    highwayInfo: {
      exitNumber: winner.highwayInfo.exitNumber ?? loser.highwayInfo.exitNumber,
      highwayName: winner.highwayInfo.highwayName ?? loser.highwayInfo.highwayName,
      highwayRef: winner.highwayInfo.highwayRef ?? loser.highwayInfo.highwayRef,
      junctionName: winner.highwayInfo.junctionName ?? loser.highwayInfo.junctionName,
    },
    amenities: mergedAmenities,
    subcategory: winner.subcategory ?? loser.subcategory,
    accessType:
      winner.accessType && winner.accessType !== 'unknown'
        ? winner.accessType
        : loser.accessType ?? winner.accessType,
    accessRaw: winner.accessRaw ?? loser.accessRaw,
    feeStatus:
      winner.feeStatus && winner.feeStatus !== 'unknown'
        ? winner.feeStatus
        : loser.feeStatus ?? winner.feeStatus,
    feeRaw: winner.feeRaw ?? loser.feeRaw,
    seasonalStatus:
      winner.seasonalStatus && winner.seasonalStatus !== 'unknown'
        ? winner.seasonalStatus
        : loser.seasonalStatus ?? winner.seasonalStatus,
    seasonalRaw: winner.seasonalRaw ?? loser.seasonalRaw,
    confirmedAttributes: Array.from(
      new Set([...(winner.confirmedAttributes ?? []), ...(loser.confirmedAttributes ?? [])])
    ).sort(),
    inferredAttributes: Array.from(
      new Set([...(winner.inferredAttributes ?? []), ...(loser.inferredAttributes ?? [])])
    )
      .filter(
        (attr) =>
          !(winner.confirmedAttributes ?? []).includes(attr) &&
          !(loser.confirmedAttributes ?? []).includes(attr)
      )
      .sort(),
    osmTags: mergedOsmTags,
    rawTagsCount: mergedOsmTags ? Object.keys(mergedOsmTags).length : winner.rawTagsCount,
    mergedSourceIds: combinedRecords.map((r) => r.id),
    mergedRecords: combinedRecords,
  };
}

export function deduplicateConservativeLocations(locations: HighwayServiceLocation[]): {
  locations: HighwayServiceLocation[];
  mergedCount: number;
} {
  if (locations.length <= 1) {
    return { locations: [...locations], mergedCount: 0 };
  }

  // Deterministic input ordering ensures duplicate collapsing is invariant to input permutation
  const sorted = [...locations].sort((a, b) => a.id.localeCompare(b.id));
  const groups = new Map<string, HighwayServiceLocation[]>();

  for (const loc of sorted) {
    if (loc.verificationStatus === 'sample_preview' || isGenericServiceName(loc)) {
      const uniqueBucket = `__keep__:${loc.id}`;
      groups.set(uniqueBucket, [loc]);
      continue;
    }
    const key = `${loc.category}:${normalizeText(loc.name)}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(loc);
    else groups.set(key, [loc]);
  }

  const output: HighwayServiceLocation[] = [];
  let mergedCount = 0;

  for (const bucket of groups.values()) {
    if (bucket.length === 1) {
      output.push(bucket[0]);
      continue;
    }

    const clusters: HighwayServiceLocation[] = [];
    for (const candidate of bucket) {
      let mergedIntoIdx = -1;
      let bestDist = Infinity;

      for (let i = 0; i < clusters.length; i++) {
        const rep = clusters[i];
        const maxDistKm = getMergeMaxDistanceKm(rep, candidate);
        if (maxDistKm === null) continue;
        const dist = localHaversineKm(rep.coordinates, candidate.coordinates);
        if (dist <= maxDistKm && dist < bestDist) {
          bestDist = dist;
          mergedIntoIdx = i;
        }
      }

      if (mergedIntoIdx >= 0) {
        clusters[mergedIntoIdx] = mergeTwoRecords(clusters[mergedIntoIdx], candidate);
        mergedCount += 1;
      } else {
        clusters.push(candidate);
      }
    }

    output.push(...clusters);
  }

  return {
    locations: output,
    mergedCount,
  };
}
