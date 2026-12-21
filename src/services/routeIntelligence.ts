import type {
  DirectionCompatibility,
  HighwayExitNode,
  HighwayServiceLocation,
  RouteAccessStatus,
  RouteData,
  RouteDetourCategory,
  RouteExitAssociation,
  RouteStepSummary,
  RouteStopIntelligence,
  RouteStopRelevanceTier,
  RouteStopSortMode,
  ServiceCategory,
} from '../types/roadahead';
import {
  angularDifferenceDeg,
  buildRoutePolylineIndex,
  haversineDistanceKm,
  projectPointOntoIndexedRoute,
  type RoutePolylineIndex,
} from './geoUtils';
import { deduplicateConservativeLocations } from './stopDeduplication';

export const DEFAULT_ROUTE_CORRIDOR_KM = 15;
export const DEFAULT_ROUTE_EXIT_CORRIDOR_KM = 0.5;
export const ROUTE_CORRIDOR_OPTIONS_KM = [5, 15, 30] as const;

export const RELEVANCE_TIER_LABELS: Record<RouteStopRelevanceTier, string> = {
  direct_highway: 'Direct Highway Service',
  exit_associated: 'Highway Exit Service',
  nearby_navigation: 'Nearby Navigation Required',
  unknown_access: 'Unknown Highway Access',
  too_far: 'Off-Route (>5 km)',
};

export interface RouteStepInterval {
  step: RouteStepSummary;
  startKm: number;
  endKm: number;
  isHighwayStep: boolean;
  normalizedRef: string | null;
}

export function normalizeCorridorKm(corridorKm?: number): number {
  if (corridorKm === undefined || !Number.isFinite(corridorKm)) {
    return DEFAULT_ROUTE_CORRIDOR_KM;
  }
  return Math.max(2, Math.min(50, Math.round(corridorKm)));
}

export function normalizeHighwayRefToken(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(
      /^(hwy|highway|route|rte|autoroute|a-|ab-|bc-|sk-|mb-|on-|qc-|nb-|ns-|pe-|nl-|yt-|nt-)\s*/i,
      ''
    )
    .replace(/\s+/g, ' ');
  const numMatch = cleaned.match(/\b(\d{1,3}[a-z]?)\b/);
  if (numMatch) {
    return numMatch[1];
  }
  return cleaned || null;
}

export function highwayRefsMatch(a?: string | null, b?: string | null): boolean {
  const tokA = normalizeHighwayRefToken(a);
  const tokB = normalizeHighwayRefToken(b);
  if (!tokA || !tokB) return false;
  return tokA === tokB;
}

export function parseOsmDirectionBearing(directionTag?: string | null): number | null {
  if (!directionTag) return null;
  const cleaned = directionTag.trim().toLowerCase();
  if (!cleaned) return null;

  if (/^\d{1,3}(\.\d+)?$/.test(cleaned)) {
    const num = Number.parseFloat(cleaned);
    if (Number.isFinite(num) && num >= 0 && num <= 360) {
      return num % 360;
    }
  }

  switch (cleaned) {
    case 'n':
    case 'nb':
    case 'north':
    case 'northbound':
    case 'nord':
      return 0;
    case 'ne':
    case 'northeast':
    case 'north-east':
      return 45;
    case 'e':
    case 'eb':
    case 'east':
    case 'eastbound':
    case 'est':
      return 90;
    case 'se':
    case 'southeast':
    case 'south-east':
      return 135;
    case 's':
    case 'sb':
    case 'south':
    case 'southbound':
    case 'sud':
      return 180;
    case 'sw':
    case 'southwest':
    case 'south-west':
      return 225;
    case 'w':
    case 'wb':
    case 'west':
    case 'westbound':
    case 'ouest':
      return 270;
    case 'nw':
    case 'northwest':
    case 'north-west':
      return 315;
    default:
      return null;
  }
}

export function evaluateDirectionCompatibility(
  directionTag: string | null | undefined,
  routeBearingDeg: number | null
): DirectionCompatibility {
  const parsedBearing = parseOsmDirectionBearing(directionTag);
  if (parsedBearing === null || routeBearingDeg === null) {
    return 'unknown';
  }
  const diff = angularDifferenceDeg(parsedBearing, routeBearingDeg);
  if (diff <= 65) return 'compatible';
  if (diff >= 115) return 'opposite';
  return 'unknown';
}

function isStepExplicitHighwayName(roadName?: string | null): boolean {
  if (!roadName) return false;
  return /\b(highway|hwy|autoroute|trans-canada|transcanada|expressway|freeway|parkway|qew|qe2|queen elizabeth way)\b/i.test(
    roadName
  );
}

export function buildRouteStepIntervals(
  steps: RouteStepSummary[],
  totalRouteKm: number
): RouteStepInterval[] {
  if (steps.length === 0) return [];
  const sumRawKm = steps.reduce((acc, s) => acc + Math.max(0, s.distanceKm), 0);
  const scale = sumRawKm > 0 && totalRouteKm > 0 ? totalRouteKm / sumRawKm : 1;

  const intervals: RouteStepInterval[] = [];
  let cursorKm = 0;

  for (const step of steps) {
    const scaledLen = Math.max(0, step.distanceKm) * scale;
    const startKm = cursorKm;
    const endKm = cursorKm + scaledLen;
    cursorKm = endKm;

    const normalizedRef = normalizeHighwayRefToken(step.highwayRef);
    const hasExplicitHighwayRoad = isStepExplicitHighwayName(step.roadName);
    const isHighwayStep =
      (Boolean(normalizedRef) && (step.distanceKm >= 1.5 || hasExplicitHighwayRoad)) ||
      hasExplicitHighwayRoad;

    intervals.push({
      step,
      startKm,
      endKm,
      isHighwayStep,
      normalizedRef,
    });
  }

  return intervals;
}

function findRouteStepAtProgress(
  distanceFromOriginKm: number,
  intervals: RouteStepInterval[],
  stepsFallback: RouteStepSummary[],
  coordinates: { lat: number; lng: number }
): {
  highwayRef: string | null;
  roadName: string | null;
  isHighwayStep: boolean;
  ambiguousNearbyRefs: boolean;
} {
  if (intervals.length === 0) {
    if (stepsFallback.length === 0) {
      return {
        highwayRef: null,
        roadName: null,
        isHighwayStep: false,
        ambiguousNearbyRefs: false,
      };
    }
    let bestStep: RouteStepSummary | null = null;
    let bestDist = Infinity;
    for (const step of stepsFallback) {
      if (!step.highwayRef && !step.roadName) continue;
      const d = haversineDistanceKm(coordinates, step.coordinates);
      if (d < bestDist) {
        bestDist = d;
        bestStep = step;
      }
    }
    return {
      highwayRef: bestStep?.highwayRef ?? null,
      roadName: bestStep?.roadName ?? null,
      isHighwayStep: Boolean(bestStep && (bestStep.distanceKm >= 1.5 || isStepExplicitHighwayName(bestStep.roadName))),
      ambiguousNearbyRefs: false,
    };
  }

  let matched = intervals[intervals.length - 1];
  for (const iv of intervals) {
    if (distanceFromOriginKm >= iv.startKm - 1e-6 && distanceFromOriginKm <= iv.endKm + 1e-6) {
      matched = iv;
      break;
    }
  }

  const nearbyHighwayRefs = new Set<string>();
  const windowMin = distanceFromOriginKm - 1.0;
  const windowMax = distanceFromOriginKm + 1.0;
  for (const iv of intervals) {
    if (!iv.isHighwayStep || !iv.normalizedRef) continue;
    if (iv.endKm >= windowMin && iv.startKm <= windowMax) {
      nearbyHighwayRefs.add(iv.normalizedRef);
    }
  }

  return {
    highwayRef: matched.step.highwayRef ?? null,
    roadName: matched.step.roadName ?? null,
    isHighwayStep: matched.isHighwayStep,
    ambiguousNearbyRefs: nearbyHighwayRefs.size > 1,
  };
}

function getExplicitServiceOsmExitTag(loc: HighwayServiceLocation): string | null {
  const tags = loc.osmTags;
  if (tags) {
    return (
      tags.exit?.trim() ||
      tags['addr:exit']?.trim() ||
      tags['junction:ref']?.trim() ||
      null
    );
  }
  if (
    loc.verificationStatus === 'osm_verified' &&
    loc.highwayInfo.exitNumber &&
    !loc.highwayInfo.junctionName
  ) {
    return loc.highwayInfo.exitNumber;
  }
  return null;
}

function getExplicitServiceRoadway(loc: HighwayServiceLocation): {
  highwayRef: string | null;
  streetName: string | null;
  junctionName: string | null;
} {
  const tags = loc.osmTags;
  if (tags) {
    return {
      highwayRef: tags['highway:ref'] || tags.ref || null,
      streetName: tags['addr:street'] || tags['highway:name'] || null,
      junctionName: tags.junction_name || null,
    };
  }
  return {
    highwayRef: loc.highwayInfo.highwayRef,
    streetName: loc.highwayInfo.highwayName,
    junctionName: loc.highwayInfo.junctionName,
  };
}

function shareNameTokens(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const tokenize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(
        (t) =>
          t.length >= 3 &&
          ![
            'street',
            'st',
            'road',
            'rd',
            'avenue',
            'ave',
            'drive',
            'dr',
            'highway',
            'hwy',
            'route',
            'exit',
            'sortie',
            'west',
            'east',
            'north',
            'south',
            'ouest',
            'est',
            'nord',
            'sud',
          ].includes(t)
      );
  const tokensA = tokenize(a);
  const tokensB = new Set(tokenize(b));
  return tokensA.some((t) => tokensB.has(t));
}

export function associateServiceWithRouteExits(params: {
  location: HighwayServiceLocation;
  routeExits: HighwayExitNode[];
  routeBearingDeg: number | null;
  routeCorridors: string[];
  nearestStepRoad: { highwayRef: string | null; roadName: string | null; isHighwayStep?: boolean };
}): RouteExitAssociation {
  const { location, routeExits, routeBearingDeg, routeCorridors, nearestStepRoad } = params;

  const explicitExitRef = getExplicitServiceOsmExitTag(location);
  const serviceRoadway = getExplicitServiceRoadway(location);
  const effectiveServiceHighway = serviceRoadway.highwayRef;
  const routeHighways = [
    ...(nearestStepRoad.highwayRef ? [nearestStepRoad.highwayRef] : []),
    ...routeCorridors,
  ];

  interface CandidateExit {
    exit: HighwayExitNode;
    distanceKm: number;
    highwayMatch: boolean;
    roadNameMatch: boolean;
    destRefMatch: boolean;
    routeHighwayMatch: boolean;
    corridorExit: boolean;
    dirCompat: DirectionCompatibility;
  }

  const candidates: CandidateExit[] = [];
  for (const ex of routeExits) {
    const dist = haversineDistanceKm(location.coordinates, ex.coordinates);
    const matchesExplicitRef =
      explicitExitRef &&
      ex.exitRef &&
      explicitExitRef.trim().toLowerCase() === ex.exitRef.trim().toLowerCase();

    if (dist > (matchesExplicitRef ? 5.0 : 2.5)) continue;

    const corridorExit =
      ex.isCorridorExit !== undefined
        ? ex.isCorridorExit
        : (ex.distanceOffRouteKm ?? 0) <= DEFAULT_ROUTE_EXIT_CORRIDOR_KM;

    const highwayMatch = highwayRefsMatch(effectiveServiceHighway, ex.highwayRef);
    const routeHighwayMatch = routeHighways.some((rh) => highwayRefsMatch(rh, ex.highwayRef));

    const exitToOrName = [
      ex.name,
      ex.osmTags?.exit_to,
      ex.osmTags?.destination,
      ex.osmTags?.['destination:street'],
      ex.osmTags?.['destination:symbol'],
    ]
      .filter(Boolean)
      .join(' ');

    const roadNameMatch =
      shareNameTokens(serviceRoadway.streetName, exitToOrName) ||
      shareNameTokens(serviceRoadway.junctionName, exitToOrName) ||
      shareNameTokens(location.municipality, exitToOrName);

    const destRefMatch = Boolean(
      effectiveServiceHighway &&
        ex.osmTags?.['destination:ref'] &&
        highwayRefsMatch(effectiveServiceHighway, ex.osmTags['destination:ref'])
    );

    const dirCompat = evaluateDirectionCompatibility(ex.direction, routeBearingDeg);

    candidates.push({
      exit: ex,
      distanceKm: Math.round(dist * 100) / 100,
      highwayMatch,
      roadNameMatch,
      destRefMatch,
      routeHighwayMatch,
      corridorExit,
      dirCompat,
    });
  }

  candidates.sort((a, b) => {
    const score = (c: CandidateExit) =>
      (c.corridorExit ? 3 : -3) +
      (c.dirCompat === 'opposite' ? -4 : c.dirCompat === 'compatible' ? 2 : 0) +
      (c.highwayMatch ? 4 : 0) +
      (c.roadNameMatch ? 3 : 0) +
      (c.destRefMatch ? 2 : 0) +
      (c.routeHighwayMatch ? 1 : 0) -
      c.distanceKm;
    return score(b) - score(a);
  });

  if (explicitExitRef) {
    const matchingExit = candidates.find(
      (c) =>
        c.exit.exitRef &&
        c.exit.exitRef.trim().toLowerCase() === explicitExitRef.trim().toLowerCase()
    );
    if (matchingExit && matchingExit.dirCompat === 'opposite') {
      return {
        status: 'uncertain',
        confidence: 'low',
        exitId: matchingExit.exit.id,
        exitNumber: explicitExitRef,
        exitName: matchingExit.exit.name,
        highwayRef: matchingExit.exit.highwayRef ?? effectiveServiceHighway,
        distanceToExitKm: matchingExit.distanceKm,
        label: `Exit ${explicitExitRef} (direction conflict — verify)`,
        reason: `OSM tags specify Exit ${explicitExitRef}, but junction direction (${matchingExit.exit.direction}) appears opposite to your route.`,
      };
    }

    return {
      status: 'explicit_osm',
      confidence: 'high',
      exitId: matchingExit?.exit.id ?? null,
      exitNumber: explicitExitRef,
      exitName: matchingExit?.exit.name ?? serviceRoadway.junctionName,
      highwayRef: matchingExit?.exit.highwayRef ?? effectiveServiceHighway,
      distanceToExitKm: matchingExit?.distanceKm ?? null,
      label: matchingExit?.exit.name
        ? `Exit ${explicitExitRef} · ${matchingExit.exit.name}`
        : `Exit ${explicitExitRef} (OSM tag)`,
      reason: 'Exit reference explicitly tagged in OpenStreetMap record.',
    };
  }

  if (candidates.length === 0) {
    return {
      status: 'none',
      confidence: 'none',
      exitId: null,
      exitNumber: null,
      exitName: null,
      highwayRef: effectiveServiceHighway ?? nearestStepRoad.highwayRef,
      distanceToExitKm: null,
      label: 'No associated highway exit',
      reason: 'No tagged motorway_junction within 2.5 km along this corridor.',
    };
  }

  const best = candidates[0];
  const closeDifferentRefs = new Set(
    candidates
      .filter((c) => c.corridorExit && c.distanceKm <= 1.8 && c.exit.exitRef)
      .map((c) => c.exit.exitRef!.trim().toLowerCase())
  );
  const ambiguousMultipleExits =
    closeDifferentRefs.size > 1 && !best.highwayMatch && !best.roadNameMatch && !best.destRefMatch;

  const highwayConflict = Boolean(
    effectiveServiceHighway &&
      best.exit.highwayRef &&
      !highwayRefsMatch(effectiveServiceHighway, best.exit.highwayRef)
  );

  // Corridor match requires strong corroboration AND the exit must actually be on the routed corridor
  const isHighwayStopType =
    location.category === 'rest_area' ||
    location.category === 'truck_stop' ||
    location.osmTags?.highway === 'services';

  const hasConnectivityEvidence =
    best.highwayMatch ||
    best.roadNameMatch ||
    best.destRefMatch ||
    (best.routeHighwayMatch && best.distanceKm <= 0.8 && (nearestStepRoad.isHighwayStep ?? true)) ||
    (isHighwayStopType && best.distanceKm <= 0.9 && best.corridorExit);

  if (
    best.corridorExit &&
    best.exit.exitRef &&
    best.distanceKm <= 1.2 &&
    hasConnectivityEvidence &&
    !ambiguousMultipleExits &&
    !highwayConflict &&
    best.dirCompat !== 'opposite'
  ) {
    const evidenceParts = [
      best.highwayMatch ? `shared highway ref (${best.exit.highwayRef})` : null,
      best.roadNameMatch ? 'street/destination name match' : null,
      best.destRefMatch ? 'destination ref match' : null,
      best.routeHighwayMatch ? `route highway (${best.exit.highwayRef})` : null,
    ].filter(Boolean);

    return {
      status: 'corridor_match',
      confidence: 'medium',
      exitId: best.exit.id,
      exitNumber: best.exit.exitRef,
      exitName: best.exit.name,
      highwayRef: best.exit.highwayRef ?? effectiveServiceHighway,
      distanceToExitKm: best.distanceKm,
      label: best.exit.name
        ? `Likely Exit ${best.exit.exitRef} · ${best.exit.name}`
        : `Likely Exit ${best.exit.exitRef}`,
      reason: `Corroborated within ${best.distanceKm.toFixed(2)} km via ${
        evidenceParts.join(', ') || 'corridor junction evidence'
      }.`,
    };
  }

  let uncertaintyLabel: string;
  let uncertaintyReason: string;

  if (!best.corridorExit) {
    uncertaintyLabel = best.exit.exitRef
      ? `Near off-route Exit ${best.exit.exitRef} (verify)`
      : 'Near off-route junction (verify)';
    uncertaintyReason = `Nearest junction lies ${best.distanceKm.toFixed(
      2
    )} km away and is not on the routed highway carriageway (> ${DEFAULT_ROUTE_EXIT_CORRIDOR_KM} km offset).`;
  } else if (best.dirCompat === 'opposite') {
    uncertaintyLabel = best.exit.exitRef
      ? `Near Exit ${best.exit.exitRef} (opposing direction — verify)`
      : 'Near highway junction (opposing direction — verify)';
    uncertaintyReason = `Closest junction carries direction tag "${best.exit.direction}", which may serve the opposite carriageway.`;
  } else if (highwayConflict) {
    uncertaintyLabel = best.exit.exitRef
      ? `Near Exit ${best.exit.exitRef} (different highway — verify)`
      : 'Near unconfirmed junction (different highway)';
    uncertaintyReason = `Stop lists ${effectiveServiceHighway}, while nearby junction lists ${best.exit.highwayRef}.`;
  } else if (ambiguousMultipleExits) {
    const refsList = Array.from(closeDifferentRefs).slice(0, 2).join(' / ');
    uncertaintyLabel = best.exit.exitRef
      ? `Near Exit ${best.exit.exitRef} (multiple exits nearby — verify)`
      : 'Multiple nearby exits — verify signage';
    uncertaintyReason = `Multiple distinct exits (${refsList}) sit within 1.8 km without an explicit OSM ramp link.`;
  } else if (!best.exit.exitRef) {
    uncertaintyLabel = 'Near unnumbered junction (verify exit)';
    uncertaintyReason = `An untagged motorway_junction lies ${best.distanceKm.toFixed(
      2
    )} km away without an exit number in OpenStreetMap.`;
  } else {
    uncertaintyLabel = `Near Exit ${best.exit.exitRef} (unconfirmed connection)`;
    uncertaintyReason = `Located ${best.distanceKm.toFixed(
      2
    )} km from Exit ${best.exit.exitRef} without corroborating street or exit tags.`;
  }

  return {
    status: 'uncertain',
    confidence: 'low',
    exitId: best.exit.id,
    exitNumber: best.exit.exitRef,
    exitName: best.exit.name,
    highwayRef: best.exit.highwayRef ?? effectiveServiceHighway,
    distanceToExitKm: best.distanceKm,
    label: uncertaintyLabel,
    reason: uncertaintyReason,
  };
}

export function evaluateDetourAndAccess(params: {
  location: HighwayServiceLocation;
  straightLineOffRouteKm: number;
  directionCompatibility: DirectionCompatibility;
  exitAssociation: RouteExitAssociation;
  nearestStepRoad: { highwayRef: string | null; roadName: string | null; isHighwayStep?: boolean };
  distanceFromOriginKm?: number;
  totalRouteKm?: number;
}): {
  detourCategory: RouteDetourCategory;
  detourLabel: string;
  accessStatus: RouteAccessStatus;
  accessLabel: string;
  accessNote: string;
  relevanceTier: RouteStopRelevanceTier;
  relevanceTierLabel: string;
  isPrimaryHighwayStop: boolean;
  isUrbanEndpointClutter: boolean;
} {
  const {
    location,
    straightLineOffRouteKm,
    directionCompatibility,
    exitAssociation,
    nearestStepRoad,
    distanceFromOriginKm = 0,
    totalRouteKm = 0,
  } = params;

  const accessTag = (location.osmTags?.access || location.accessRaw || '').trim().toLowerCase();
  const isRestrictedAccess =
    location.accessType === 'private' ||
    location.accessType === 'restricted' ||
    accessTag === 'private' ||
    accessTag === 'no' ||
    accessTag === 'military' ||
    accessTag === 'employees' ||
    accessTag === 'residents';
  const isCustomersOnly =
    location.accessType === 'customers' || accessTag === 'customers';
  const straightFmt =
    straightLineOffRouteKm < 1
      ? `${Math.round(straightLineOffRouteKm * 1000)} m`
      : `${straightLineOffRouteKm.toFixed(1)} km`;

  // Tier 4a: Explicitly restricted/private
  if (isRestrictedAccess) {
    return {
      detourCategory: 'unknown_access',
      detourLabel:
        location.accessType === 'private' || accessTag === 'private'
          ? 'Private / Not public'
          : 'Restricted / Not public',
      accessStatus: 'restricted',
      accessLabel:
        location.accessType === 'private' || accessTag === 'private'
          ? 'Private facility (OSM)'
          : 'Restricted access (OSM)',
      accessNote: `OSM tag access=${accessTag || location.accessType}; public highway access is not confirmed (~${straightFmt} straight-line).`,
      relevanceTier: 'unknown_access',
      relevanceTierLabel: RELEVANCE_TIER_LABELS.unknown_access,
      isPrimaryHighwayStop: false,
      isUrbanEndpointClutter: false,
    };
  }

  // Tier 4b: Opposing carriageway direction
  if (directionCompatibility === 'opposite' && straightLineOffRouteKm <= 1.5) {
    return {
      detourCategory: 'unknown_access',
      detourLabel: 'Opposite direction — verify',
      accessStatus: 'verify_access',
      accessLabel: 'Opposing carriageway',
      accessNote: `Direction tag (${location.direction}) appears opposite to your travel heading; verify overpass/median access (~${straightFmt} straight-line).`,
      relevanceTier: 'unknown_access',
      relevanceTierLabel: RELEVANCE_TIER_LABELS.unknown_access,
      isPrimaryHighwayStop: false,
      isUrbanEndpointClutter: false,
    };
  }

  const serviceHighwayTag =
    location.osmTags?.['highway:ref'] ||
    location.osmTags?.ref ||
    location.highwayInfo.highwayRef;
  const sameHighway = highwayRefsMatch(serviceHighwayTag, nearestStepRoad.highwayRef);
  const stepIsHighway = nearestStepRoad.isHighwayStep ?? Boolean(nearestStepRoad.highwayRef);
  const isServicePlaza = location.osmTags?.highway === 'services';
  const isRestArea = location.category === 'rest_area' || location.osmTags?.highway === 'rest_area';
  const hasLocalStreetOnly = Boolean(
    location.osmTags?.['addr:street'] && !sameHighway && !isServicePlaza
  );

  // Tier 1: Direct Highway Service (NEVER proximity alone!)
  const qualifiesDirectHighway =
    directionCompatibility !== 'opposite' &&
    stepIsHighway &&
    ((isServicePlaza && straightLineOffRouteKm <= 0.35) ||
      (isRestArea && straightLineOffRouteKm <= 0.25 && !hasLocalStreetOnly) ||
      (sameHighway && straightLineOffRouteKm <= 0.15));

  if (qualifiesDirectHighway) {
    const dirDisclaimer =
      directionCompatibility === 'unknown'
        ? ' OSM does not specify travel direction—verify median/ramp signage on approach.'
        : ' Heading compatible with your route.';
    return {
      detourCategory: 'on_route',
      detourLabel: 'Direct Highway',
      accessStatus: 'direct',
      accessLabel: 'Direct highway access',
      accessNote: `${
        isServicePlaza
          ? 'Tagged highway service plaza'
          : isRestArea
          ? 'Tagged highway rest area'
          : `Matches route highway ${nearestStepRoad.highwayRef || ''}`.trim()
      } (~${straightFmt} straight-line from corridor).${dirDisclaimer}`,
      relevanceTier: 'direct_highway',
      relevanceTierLabel: RELEVANCE_TIER_LABELS.direct_highway,
      isPrimaryHighwayStop: true,
      isUrbanEndpointClutter: false,
    };
  }

  // Tier 5: Too far from highway corridor to be useful by default (> 5.0 km)
  if (straightLineOffRouteKm > 5.0) {
    return {
      detourCategory: 'significant_detour',
      detourLabel: `Off-route ~${straightFmt}`,
      accessStatus: 'verify_access',
      accessLabel: 'Too far off route',
      accessNote: `~${straightFmt} straight-line from the corridor (> 5 km); requires leaving the highway onto local roads.`,
      relevanceTier: 'too_far',
      relevanceTierLabel: RELEVANCE_TIER_LABELS.too_far,
      isPrimaryHighwayStop: false,
      isUrbanEndpointClutter: false,
    };
  }

  const hasConfirmedExit =
    exitAssociation.status === 'explicit_osm' || exitAssociation.status === 'corridor_match';

  // Tier 2: Associated with a corroborated highway exit
  if (hasConfirmedExit) {
    const exitNumLabel = exitAssociation.exitNumber
      ? `Exit ${exitAssociation.exitNumber}`
      : 'Corridor Exit';
    return {
      detourCategory: straightLineOffRouteKm <= 0.4 ? 'on_route' : 'near_route',
      detourLabel: `${exitNumLabel} · ~${straightFmt}`,
      accessStatus: 'exit_required',
      accessLabel: `Via ${exitNumLabel}`,
      accessNote: `Associated with ${exitNumLabel} (~${straightFmt} straight-line from corridor; actual local road turnoff distance is not routed).`,
      relevanceTier: 'exit_associated',
      relevanceTierLabel: RELEVANCE_TIER_LABELS.exit_associated,
      isPrimaryHighwayStop: true,
      isUrbanEndpointClutter: false,
    };
  }

  // Tier 4c: Physically right beside an active highway without services/rest_area/highwayRef/exit/street proof
  if (stepIsHighway && straightLineOffRouteKm <= 0.25 && !location.osmTags?.['addr:street']) {
    return {
      detourCategory: 'unknown_access',
      detourLabel: 'Verify highway access',
      accessStatus: 'verify_access',
      accessLabel: 'Access unverified',
      accessNote: `Within ~${straightFmt} straight-line of highway traffic lanes without confirmed ramp, exit, or frontage street tags in OSM.`,
      relevanceTier: 'unknown_access',
      relevanceTierLabel: RELEVANCE_TIER_LABELS.unknown_access,
      isPrimaryHighwayStop: false,
      isUrbanEndpointClutter: false,
    };
  }

  // Tier 3: Nearby service requiring local road navigation (split cleanly between highway corridor stops & urban/endpoint clutter)
  const distanceRemainingKm = totalRouteKm > 0 ? Math.max(0, totalRouteKm - distanceFromOriginKm) : Infinity;
  const endpointRadiusKm = totalRouteKm >= 50 ? Math.min(12, totalRouteKm * 0.1) : 4;
  const nearOrigin = distanceFromOriginKm <= endpointRadiusKm;
  const nearDestination = totalRouteKm > 0 && distanceRemainingKm <= endpointRadiusKm;
  const isEndpointZone = nearOrigin || nearDestination;

  const isEssentialTravelCategory =
    location.category === 'fuel' ||
    location.category === 'ev_charging' ||
    location.category === 'truck_stop' ||
    location.category === 'rest_area';

  const isOutdoorDestinationCategory =
    location.category === 'beach' ||
    location.category === 'park' ||
    location.category === 'attraction' ||
    location.category === 'campsite' ||
    location.category === 'playground' ||
    (location.category === 'picnic_site' && location.subcategory === 'picnic_table');

  const isPracticalRoadsideCategory =
    location.category === 'drinking_water' ||
    location.category === 'shower' ||
    location.category === 'viewpoint' ||
    (location.category === 'picnic_site' && location.subcategory !== 'picnic_table');

  // Urban endpoint clutter: POIs along origin/destination municipal streets or urban approach without exit/highway linkage
  const isUrbanEndpointClutter =
    !stepIsHighway ||
    (isEndpointZone &&
      (!isEssentialTravelCategory ||
        straightLineOffRouteKm > 0.65 ||
        location.category === 'restaurant' ||
        location.category === 'washroom' ||
        location.category === 'hotel'));

  // Keep default highway stop view crisp: outdoor destinations (parks, beaches, playgrounds, etc.)
  // and loose city picnic tables stay discoverable via category filters & "All stops" without crowding fuel/food/exits.
  const isPrimaryHighwayStop =
    !isUrbanEndpointClutter &&
    !isOutdoorDestinationCategory &&
    stepIsHighway &&
    ((isEssentialTravelCategory && straightLineOffRouteKm <= 2.0) ||
      (isPracticalRoadsideCategory && straightLineOffRouteKm <= 1.2) ||
      straightLineOffRouteKm <= 1.0);

  const detourLabel = isCustomersOnly
    ? `Customers only · ~${straightFmt}`
    : isOutdoorDestinationCategory
    ? `Detour · ~${straightFmt}`
    : isUrbanEndpointClutter
    ? `Nearby street · ~${straightFmt}`
    : `Near highway · ~${straightFmt}`;

  const accessLabel = isCustomersOnly
    ? 'Customers only (OSM)'
    : isOutdoorDestinationCategory
    ? straightLineOffRouteKm <= 1.5
      ? 'Short off-route stop'
      : 'Local detour required'
    : isUrbanEndpointClutter
    ? 'City / off-ramp navigation'
    : 'Requires local exit / navigation';

  return {
    detourCategory:
      isOutdoorDestinationCategory && straightLineOffRouteKm > 2.0
        ? 'significant_detour'
        : 'near_route',
    detourLabel,
    accessStatus: 'verify_access',
    accessLabel,
    accessNote: `${straightFmt} straight-line from route without an explicit OSM ramp link (actual driving detour is not computed).${
      isCustomersOnly ? ' Tagged access=customers in OpenStreetMap.' : ''
    }`,
    relevanceTier: 'nearby_navigation',
    relevanceTierLabel: RELEVANCE_TIER_LABELS.nearby_navigation,
    isPrimaryHighwayStop,
    isUrbanEndpointClutter,
  };
}

export function computeRouteStopScore(params: {
  location: HighwayServiceLocation;
  selectedCategory: ServiceCategory | 'all';
  distanceFromOriginKm: number;
  totalRouteKm: number;
  straightLineOffRouteKm: number;
  detourCategory: RouteDetourCategory;
  relevanceTier?: RouteStopRelevanceTier;
  isPrimaryHighwayStop?: boolean;
  isUrbanEndpointClutter?: boolean;
  directionCompatibility: DirectionCompatibility;
  exitAssociation: RouteExitAssociation;
  highwayMatch: boolean;
}): { score: number; reasons: string[] } {
  const {
    location,
    selectedCategory,
    distanceFromOriginKm,
    totalRouteKm,
    straightLineOffRouteKm,
    detourCategory,
    relevanceTier,
    isPrimaryHighwayStop = true,
    isUrbanEndpointClutter = false,
    directionCompatibility,
    exitAssociation,
    highwayMatch,
  } = params;

  let score = 0;
  const reasons: string[] = [];

  // 1. Category relevance (up to 22 pts)
  if (selectedCategory === 'all') {
    score += 16;
  } else if (location.category === selectedCategory) {
    score += 22;
    reasons.push('Matches selected category');
  } else if (
    (selectedCategory === 'washroom' && location.amenities.washrooms === 'available') ||
    (selectedCategory === 'fuel' && location.amenities.fuel === 'available') ||
    (selectedCategory === 'ev_charging' && location.amenities.evCharging === 'available') ||
    (selectedCategory === 'restaurant' && location.amenities.food === 'available') ||
    (selectedCategory === 'truck_stop' && location.amenities.truckParking === 'available') ||
    (selectedCategory === 'drinking_water' && location.amenities.drinkingWater === 'available') ||
    (selectedCategory === 'shower' && location.amenities.showers === 'available') ||
    (selectedCategory === 'picnic_site' && location.amenities.picnicTables === 'available')
  ) {
    score += 10;
    reasons.push('Offers requested amenity');
  }

  // 2. Highway stop relevance tier (up to 34 pts)
  if (relevanceTier === 'direct_highway' || detourCategory === 'on_route') {
    score += 34;
    reasons.push('Direct highway access');
  } else if (relevanceTier === 'exit_associated') {
    score += Math.max(24, Math.round(30 - straightLineOffRouteKm * 2));
    reasons.push('Exit-associated highway stop');
  } else if (relevanceTier === 'nearby_navigation') {
    if (isPrimaryHighwayStop) {
      score += Math.max(14, Math.round(22 - straightLineOffRouteKm * 3));
      reasons.push('Near highway corridor');
    } else if (isUrbanEndpointClutter) {
      score += Math.max(4, Math.round(10 - straightLineOffRouteKm * 2));
    } else {
      score += Math.max(8, Math.round(16 - straightLineOffRouteKm * 3));
    }
  } else if (relevanceTier === 'unknown_access') {
    score += 2;
  } else {
    // too_far
    score += Math.max(0, Math.round(6 - straightLineOffRouteKm * 0.4));
  }

  // 3. Distance along route — favour mid-corridor upcoming highway stops over origin clutter (up to 16 pts)
  const progressRatio = totalRouteKm > 0 ? distanceFromOriginKm / totalRouteKm : 0;
  if (isUrbanEndpointClutter) {
    score += 2;
  } else if (distanceFromOriginKm >= 2 && (distanceFromOriginKm <= 120 || progressRatio <= 0.4)) {
    score += 16;
    reasons.push('Upcoming along highway corridor');
  } else {
    score += Math.max(6, Math.round(16 - progressRatio * 10));
  }

  // 4. Accessibility & facility completeness (up to 10 pts)
  if (location.amenities.wheelchairAccessible === 'available') {
    score += 4;
    reasons.push('Wheelchair accessible (OSM)');
  }
  if (location.amenities.washrooms === 'available') {
    score += 3;
  }
  if (location.amenities.open24Hours === 'available') {
    score += 3;
    reasons.push('Tagged 24/7 in OSM');
  }
  if (location.accessType === 'public') {
    score += 2;
  } else if (location.accessType === 'private' || location.accessType === 'restricted') {
    score -= 12;
  } else if (location.accessType === 'customers') {
    score -= 3;
  }
  if (
    selectedCategory === 'all' &&
    (location.category === 'playground' ||
      (location.category === 'picnic_site' && location.subcategory === 'picnic_table'))
  ) {
    score -= 12;
  }

  // 5. Direction, roadway & exit corroboration (up to 12 pts)
  if (directionCompatibility === 'compatible') {
    score += 5;
    reasons.push('Heading compatible');
  } else if (directionCompatibility === 'opposite') {
    score -= 18;
  } else {
    score += 1;
  }

  if (highwayMatch) {
    score += 4;
  }
  if (exitAssociation.confidence === 'high') {
    score += 3;
  } else if (exitAssociation.confidence === 'medium') {
    score += 2;
  }

  // 6. Provenance (up to 6 pts)
  if (location.verificationStatus === 'sample_preview') {
    score -= 50;
  } else if (location.verificationStatus === 'osm_verified' && !location.isCached) {
    score += 6;
  } else if (location.verificationStatus === 'osm_regional_snapshot') {
    score += 5;
  } else if (location.isCached) {
    score += 3;
  }

  return {
    score: Math.max(0, Math.min(100, Math.round(score))),
    reasons: reasons.slice(0, 3),
  };
}

export function enrichExitsWithRouteIntelligence(
  exits: HighwayExitNode[],
  route: RouteData,
  existingIndex?: RoutePolylineIndex
): HighwayExitNode[] {
  const index =
    existingIndex ?? buildRoutePolylineIndex(route.geometry, route.distanceKm);
  const totalRouteKm = Math.max(route.distanceKm, index.authoritativeTotalKm);
  const stepIntervals = buildRouteStepIntervals(route.steps, totalRouteKm);

  return exits
    .map((exit) => {
      const proj = projectPointOntoIndexedRoute(exit.coordinates, index);
      const distanceFromOriginKm = proj.scaledRouteProgressKm;
      const distanceRemainingKm = Math.max(0, totalRouteKm - distanceFromOriginKm);
      const routeProgressPercent =
        totalRouteKm > 0
          ? Math.min(
              100,
              Math.max(0, Math.round((distanceFromOriginKm / totalRouteKm) * 1000) / 10)
            )
          : 0;
      const straightOff = Math.round(proj.distanceOffRouteKm * 100) / 100;
      const isCorridorExit = straightOff <= DEFAULT_ROUTE_EXIT_CORRIDOR_KM;

      let resolvedHighwayRef = exit.highwayRef;
      let exitHighwaySource: HighwayExitNode['exitHighwaySource'] = 'none';

      if (exit.osmTags?.['roadahead:highway_ref_source'] === 'osm_way_relation' && resolvedHighwayRef) {
        exitHighwaySource = 'osm_way_relation';
      } else if (resolvedHighwayRef) {
        exitHighwaySource = 'osm_explicit';
      } else if (straightOff <= 0.12) {
        // Infer highwayRef only when junction sits physically ON an unambiguous routed highway leg
        const stepInfo = findRouteStepAtProgress(
          distanceFromOriginKm,
          stepIntervals,
          route.steps,
          exit.coordinates
        );
        if (stepInfo.isHighwayStep && stepInfo.highwayRef && !stepInfo.ambiguousNearbyRefs) {
          resolvedHighwayRef = stepInfo.highwayRef;
          exitHighwaySource = 'route_corroborated';
        }
      }

      const accessLabel =
        straightOff <= 0.15
          ? 'On route corridor'
          : isCorridorExit
          ? `~${straightOff.toFixed(2)} km on corridor carriageway`
          : `Off-corridor junction (~${straightOff.toFixed(1)} km straight-line)`;

      return {
        ...exit,
        highwayRef: resolvedHighwayRef,
        routeProgressKm: distanceFromOriginKm,
        distanceOffRouteKm: straightOff,
        distanceRemainingKm,
        routeProgressPercent,
        accessLabel,
        isCorridorExit,
        exitHighwaySource,
      };
    })
    .sort((a, b) => (a.routeProgressKm ?? 0) - (b.routeProgressKm ?? 0));
}

export function applyRouteIntelligenceToStops(params: {
  locations: HighwayServiceLocation[];
  exits: HighwayExitNode[];
  route: RouteData;
  selectedCategory?: ServiceCategory | 'all';
  corridorKm?: number;
  sortMode?: RouteStopSortMode;
  existingIndex?: RoutePolylineIndex;
}): {
  locations: HighwayServiceLocation[];
  exits: HighwayExitNode[];
  index: RoutePolylineIndex;
} {
  const {
    locations,
    exits,
    route,
    selectedCategory = 'all',
    corridorKm = DEFAULT_ROUTE_CORRIDOR_KM,
    sortMode = 'progress',
    existingIndex,
  } = params;

  const index =
    existingIndex ?? buildRoutePolylineIndex(route.geometry, route.distanceKm);
  const totalRouteKm = Math.max(route.distanceKm, index.authoritativeTotalKm);
  const maxCorridor = normalizeCorridorKm(corridorKm);
  const stepIntervals = buildRouteStepIntervals(route.steps, totalRouteKm);

  // Deduplicate OSM records conservatively before exit/tier scoring
  const deduped = deduplicateConservativeLocations(locations);
  const enrichedExits = enrichExitsWithRouteIntelligence(exits, route, index);

  const enrichedLocations: HighwayServiceLocation[] = [];

  for (const loc of deduped.locations) {
    const isSample = loc.verificationStatus === 'sample_preview';
    const proj = projectPointOntoIndexedRoute(loc.coordinates, index);
    const straightLineOffRouteKm = Math.round(proj.distanceOffRouteKm * 100) / 100;

    if (!isSample && straightLineOffRouteKm > maxCorridor) {
      continue;
    }

    const distanceFromOriginKm = proj.scaledRouteProgressKm;
    const distanceRemainingKm = Math.max(0, totalRouteKm - distanceFromOriginKm);
    const routeProgressPercent =
      totalRouteKm > 0
        ? Math.min(
            100,
            Math.max(0, Math.round((distanceFromOriginKm / totalRouteKm) * 1000) / 10)
          )
        : 0;

    const nearestStepRoad = findRouteStepAtProgress(
      distanceFromOriginKm,
      stepIntervals,
      route.steps,
      loc.coordinates
    );
    const directionCompatibility = evaluateDirectionCompatibility(
      loc.direction,
      proj.routeBearingDeg
    );

    const exitAssociation = associateServiceWithRouteExits({
      location: loc,
      routeExits: enrichedExits,
      routeBearingDeg: proj.routeBearingDeg,
      routeCorridors: route.highwayCorridors,
      nearestStepRoad,
    });

    const detourInfo = evaluateDetourAndAccess({
      location: loc,
      straightLineOffRouteKm,
      directionCompatibility,
      exitAssociation,
      nearestStepRoad,
      distanceFromOriginKm,
      totalRouteKm,
    });

    const serviceHighway =
      loc.osmTags?.['highway:ref'] ||
      loc.osmTags?.ref ||
      loc.highwayInfo.highwayRef ||
      null;
    const highwayMatch =
      highwayRefsMatch(serviceHighway, nearestStepRoad.highwayRef) ||
      route.highwayCorridors.some((rh) => highwayRefsMatch(serviceHighway, rh));

    const { score, reasons } = computeRouteStopScore({
      location: loc,
      selectedCategory,
      distanceFromOriginKm,
      totalRouteKm,
      straightLineOffRouteKm,
      detourCategory: detourInfo.detourCategory,
      relevanceTier: detourInfo.relevanceTier,
      isPrimaryHighwayStop: detourInfo.isPrimaryHighwayStop,
      isUrbanEndpointClutter: detourInfo.isUrbanEndpointClutter,
      directionCompatibility,
      exitAssociation,
      highwayMatch,
    });

    const routeIntelligence: RouteStopIntelligence = {
      distanceFromOriginKm,
      distanceRemainingKm,
      routeProgressPercent,
      straightLineOffRouteKm,
      detourCategory: detourInfo.detourCategory,
      detourLabel: detourInfo.detourLabel,
      accessStatus: detourInfo.accessStatus,
      accessLabel: detourInfo.accessLabel,
      accessNote: detourInfo.accessNote,
      relevanceTier: detourInfo.relevanceTier,
      relevanceTierLabel: detourInfo.relevanceTierLabel,
      isPrimaryHighwayStop: detourInfo.isPrimaryHighwayStop,
      isUrbanEndpointClutter: detourInfo.isUrbanEndpointClutter,
      directionCompatibility,
      routeBearingDeg:
        proj.routeBearingDeg !== null ? Math.round(proj.routeBearingDeg) : null,
      exitAssociation,
      rankScore: score,
      rankReasons: reasons,
    };

    const vettedExitNumber =
      exitAssociation.status === 'explicit_osm' ||
      exitAssociation.status === 'corridor_match'
        ? exitAssociation.exitNumber
        : null;

    enrichedLocations.push({
      ...loc,
      routeProgressKm: distanceFromOriginKm,
      distanceOffRouteKm: straightLineOffRouteKm,
      highwayInfo: {
        ...loc.highwayInfo,
        exitNumber: vettedExitNumber,
        highwayRef:
          loc.highwayInfo.highwayRef || exitAssociation.highwayRef || null,
        junctionName:
          exitAssociation.status === 'explicit_osm' ||
          exitAssociation.status === 'corridor_match'
            ? exitAssociation.exitName ?? loc.highwayInfo.junctionName
            : null,
      },
      routeIntelligence,
    });
  }

  enrichedLocations.sort((a, b) => {
    if (sortMode === 'ranked') {
      const scoreDiff =
        (b.routeIntelligence?.rankScore ?? 0) -
        (a.routeIntelligence?.rankScore ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
    }
    return (a.routeProgressKm ?? 0) - (b.routeProgressKm ?? 0);
  });

  return {
    locations: enrichedLocations,
    exits: enrichedExits,
    index,
  };
}

export function selectNextRelevantStop(
  locations: HighwayServiceLocation[],
  selectedCategory: ServiceCategory | 'all'
): HighwayServiceLocation | null {
  const realStops = locations.filter((l) => l.verificationStatus !== 'sample_preview');
  const pool =
    selectedCategory === 'all'
      ? realStops
      : realStops.filter((l) => l.category === selectedCategory);

  if (pool.length === 0) return null;

  const upcomingChronological = [...pool].sort(
    (a, b) => (a.routeProgressKm ?? 0) - (b.routeProgressKm ?? 0)
  );

  // Strongly prefer primary highway-relevant upcoming stops ahead of origin
  const primaryUpcoming = upcomingChronological.find(
    (s) =>
      (s.routeProgressKm ?? 0) >= 0.2 &&
      s.routeIntelligence?.isPrimaryHighwayStop !== false &&
      s.routeIntelligence?.accessStatus !== 'restricted' &&
      s.accessType !== 'private' &&
      s.accessType !== 'restricted' &&
      s.routeIntelligence?.directionCompatibility !== 'opposite' &&
      (selectedCategory !== 'all' || s.category !== 'playground')
  );
  if (primaryUpcoming) return primaryUpcoming;

  const accessibleUpcoming = upcomingChronological.find(
    (s) =>
      (s.routeProgressKm ?? 0) >= 0.2 &&
      s.routeIntelligence?.accessStatus !== 'restricted' &&
      s.accessType !== 'private' &&
      s.accessType !== 'restricted' &&
      s.routeIntelligence?.directionCompatibility !== 'opposite'
  );
  if (accessibleUpcoming) return accessibleUpcoming;

  const nonRestricted = upcomingChronological.find(
    (s) =>
      s.routeIntelligence?.accessStatus !== 'restricted' &&
      s.accessType !== 'private' &&
      s.accessType !== 'restricted'
  );
  return nonRestricted ?? upcomingChronological[0];
}
