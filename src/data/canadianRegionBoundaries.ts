import type { BoundingBox, GeoPoint, ProvinceTerritoryCode } from '../types/roadahead';

/**
 * Polygon rings in [lat, lng] coordinates representing Canada's 13 provinces and territories.
 * Shared interprovincial borders (AB/BC Continental Divide, 60°N northern border, 110°W AB/SK,
 * ~101.5-102°W SK/MB, MB/ON, ON/QC Ottawa River & Lake Timiskaming & St. Lawrence,
 * QC/NB Restigouche/Matapedia, NB/NS Chignecto Isthmus, PE island & Confederation Bridge)
 * are traced cleanly so routes do not falsely match adjacent provinces across rectangles.
 */
export type LatLngTuple = readonly [number, number];
export type RegionPolygonRing = readonly LatLngTuple[];

export interface RegionBoundaryDefinition {
  code: ProvinceTerritoryCode;
  polygons: readonly RegionPolygonRing[];
  bboxes: readonly BoundingBox[];
}

function ringToBbox(ring: RegionPolygonRing): BoundingBox {
  let south = 90;
  let north = -90;
  let west = 180;
  let east = -180;
  for (const [lat, lng] of ring) {
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lng < west) west = lng;
    if (lng > east) east = lng;
  }
  return { south, west, north, east };
}

function defineRegion(
  code: ProvinceTerritoryCode,
  polygons: readonly RegionPolygonRing[]
): RegionBoundaryDefinition {
  return {
    code,
    polygons,
    bboxes: polygons.map(ringToBbox),
  };
}

// Shared Continental Divide waypoints between BC (west) and AB (east) from 49°N to 54°N,
// then north along 120.0°W to 60°N.
const BC_AB_DIVIDE_SOUTH_TO_NORTH: readonly LatLngTuple[] = [
  [49.0, -114.07],
  [49.4, -114.55],
  [49.65, -114.7], // Crowsnest Pass
  [50.0, -114.72],
  [50.55, -115.3], // Kananaskis Lakes east of BC divide
  [51.02, -115.85], // Sunshine / Continental Divide
  [51.25, -116.1],
  [51.45, -116.29], // Kicking Horse Pass (west of Lake Louise -116.18)
  [51.75, -116.65],
  [52.18, -117.18],
  [52.5, -117.75],
  [52.88, -118.45], // Yellowhead Pass (-118.46)
  [53.45, -119.3],
  [54.0, -120.0],
  [60.0, -120.0],
];

// Shared ON/QC boundary from St. Lawrence River / US border up Ottawa River & Lake Timiskaming to James Bay
const ON_QC_BORDER_SOUTH_TO_NORTH: readonly LatLngTuple[] = [
  [44.99, -74.67], // Cornwall / Akwesasne
  [45.18, -74.36], // Rivière-Beaudette / Hwy 20/401 border
  [45.32, -74.4], // Rigaud / Hwy 417-A40 border
  [45.49, -74.38], // Pointe-Fortune
  [45.62, -74.6], // Hawkesbury / Grenville
  [45.55, -75.25], // Thurso / Clarence
  [45.47, -75.55], // Gatineau East / Rockcliffe
  [45.43, -75.7], // Ottawa-Gatineau bridges (Ottawa downtown is 45.4215)
  [45.46, -75.95], // Aylmer / Kanata North
  [45.52, -76.35], // Arnprior
  [45.82, -76.9], // Portage-du-Fort / Pembroke
  [46.18, -77.65], // Deep River
  [46.32, -78.72], // Mattawa
  [46.65, -79.1], // Témiscaming
  [47.55, -79.52], // Lake Timiskaming / New Liskeard
  [48.55, -79.52], // Rouyn-Noranda / Kirkland Lake border
  [51.48, -79.52], // James Bay south tip
];

// Shared NB/QC boundary from Maine corner across Restigouche/Chaleur Bay
const NB_QC_BORDER_WEST_TO_EAST: readonly LatLngTuple[] = [
  [47.46, -69.23], // Pohénégamook / Edmundston corridor
  [47.62, -68.92], // Cabano / Dégelis border (Hwy 85/TCH 2)
  [47.95, -68.45],
  [48.07, -67.85], // Kedgwick / Patapédia
  [47.98, -66.95], // Campbellton / Matapédia
  [48.05, -66.35], // Dalhousie / Carleton-sur-Mer
];

// Shared NB/NS border across the narrow Chignecto Isthmus (~24 km wide)
const NB_NS_ISTHMUS_WEST_TO_EAST: readonly LatLngTuple[] = [
  [45.82, -64.32], // Cumberland Basin / Sackville-Amherst (Hwy 104 / TCH 2)
  [45.92, -64.15],
  [46.01, -63.88], // Tidnish / Port Elgin (Baie Verte)
];

// Shared SK/MB boundary (~102°W north, slightly east to ~101.36°W south)
const SK_MB_BORDER_SOUTH_TO_NORTH: readonly LatLngTuple[] = [
  [48.99, -101.36],
  [51.25, -101.55],
  [53.85, -101.85],
  [54.75, -101.88], // Creighton / Flin Flon
  [55.6, -102.0],
  [60.0, -102.0],
];

// Shared MB/ON boundary
const MB_ON_BORDER_SOUTH_TO_NORTH: readonly LatLngTuple[] = [
  [49.0, -95.15], // Lake of the Woods
  [49.85, -95.15], // Trans-Canada Hwy 1 West Hawk / Falcon Lake
  [52.85, -95.15],
  [56.85, -88.95], // Hudson Bay Manitoba/Ontario point
];

// Shared YT/NT Mackenzie Mountain divide from 60°N to Beaufort Sea
const YT_NT_BORDER_SOUTH_TO_NORTH: readonly LatLngTuple[] = [
  [60.0, -123.95],
  [61.5, -127.8],
  [63.2, -130.1],
  [64.5, -132.4],
  [66.2, -135.4],
  [67.15, -136.22], // Dempster Hwy Wright Pass
  [68.6, -136.45],
  [69.5, -136.45],
];

export const REGION_BOUNDARIES: Record<ProvinceTerritoryCode, RegionBoundaryDefinition> = {
  AB: defineRegion('AB', [
    [
      [48.99, -110.0],
      [60.0, -110.0],
      ...[...BC_AB_DIVIDE_SOUTH_TO_NORTH].reverse(),
      [48.99, -114.07],
      [48.99, -110.0],
    ],
  ]),

  BC: defineRegion('BC', [
    // Mainland & coastal islands (Vancouver Island / Victoria, Haida Gwaii)
    [
      [48.2, -123.6],
      [48.35, -124.8],
      [49.0, -126.5],
      [50.6, -128.5],
      [52.2, -131.5],
      [54.2, -133.4], // Haida Gwaii
      [54.7, -130.8],
      [56.2, -131.8],
      [58.8, -137.0],
      [60.0, -139.06],
      [60.0, -120.0],
      ...[...BC_AB_DIVIDE_SOUTH_TO_NORTH].reverse(),
      [49.0, -114.07],
      [49.0, -123.15], // Lower Mainland / Tsawwassen border
      [48.65, -123.28], // Sidney / Gulf Islands
      [48.4, -123.25], // Victoria / Oak Bay
      [48.2, -123.6],
    ],
  ]),

  SK: defineRegion('SK', [
    [
      [48.99, -110.01],
      [60.0, -110.01],
      ...[...SK_MB_BORDER_SOUTH_TO_NORTH].reverse(),
      [48.99, -110.01],
    ],
  ]),

  MB: defineRegion('MB', [
    [
      [48.99, -101.36],
      ...SK_MB_BORDER_SOUTH_TO_NORTH.slice(1),
      [60.0, -94.6], // Churchill / Hudson Bay coast
      [58.7, -92.5],
      [56.85, -88.95],
      ...[...MB_ON_BORDER_SOUTH_TO_NORTH].reverse().slice(1),
      [48.99, -95.15],
      [48.99, -101.36],
    ],
  ]),

  ON: defineRegion('ON', [
    [
      [48.99, -95.15],
      ...MB_ON_BORDER_SOUTH_TO_NORTH.slice(1),
      [55.2, -82.2], // Hudson Bay / Cape Henrietta Maria
      [51.48, -79.52], // James Bay ON/QC point
      ...[...ON_QC_BORDER_SOUTH_TO_NORTH].reverse().slice(1),
      [44.99, -74.67],
      [44.2, -76.5], // Kingston / Thousand Islands
      [43.88, -77.0], // Prince Edward County / Picton
      [43.6, -78.9],
      [42.85, -78.9], // Fort Erie / Niagara
      [42.7, -80.2],
      [41.66, -82.7], // Pelee Island / Lake Erie
      [42.02, -83.15], // Amherstburg
      [42.3, -83.15], // Windsor
      [43.0, -82.45], // Sarnia
      [45.8, -83.6], // Manitoulin / Bruce
      [46.5, -84.4], // Sault Ste. Marie
      [48.0, -89.6], // Thunder Bay / Pigeon River
      [48.99, -95.15],
    ],
  ]),

  QC: defineRegion('QC', [
    [
      ...ON_QC_BORDER_SOUTH_TO_NORTH,
      [55.0, -78.5], // Hudson Bay east coast
      [62.6, -78.0], // Ivujivik / Hudson Strait
      [62.3, -72.0],
      [60.5, -64.4], // Ungava / Torngat border
      [57.5, -64.3], // QC / Labrador height of land
      [54.8, -67.3], // Schefferville
      [52.0, -64.0],
      [51.4, -57.1], // Blanc-Sablon
      [49.8, -61.5], // Anticosti Island
      [49.2, -64.2], // Gaspé East
      [48.4, -64.3], // Percé / Chaleur
      ...[...NB_QC_BORDER_WEST_TO_EAST].reverse(),
      [47.35, -69.23],
      [46.6, -69.9],
      [45.8, -70.35], // Beauce / Saint-Georges
      [45.0, -71.5], // Eastern Townships / US border
      [44.99, -74.67],
    ],
    // Magdalen Islands (Îles de la Madeleine)
    [
      [47.15, -62.15],
      [47.92, -62.15],
      [47.92, -61.05],
      [47.15, -61.05],
      [47.15, -62.15],
    ],
  ]),

  NB: defineRegion('NB', [
    [
      [44.55, -66.65], // Grand Manan Island
      [44.5, -67.15], // Passamaquoddy Bay
      [45.15, -67.45], // St. Stephen
      [46.0, -67.82],
      [47.2, -69.08], // Clair / Edmundston
      [47.46, -69.23],
      ...NB_QC_BORDER_WEST_TO_EAST.slice(1),
      [48.05, -64.45], // Miscou Island / Acadian Peninsula
      [46.8, -64.75], // Miramichi Bay
      [46.25, -63.75], // Confederation Bridge NB abutment / Cape Tormentine
      [46.01, -63.88],
      ...[...NB_NS_ISTHMUS_WEST_TO_EAST].reverse().slice(1),
      [45.6, -64.8], // Fundy coast
      [45.15, -66.1], // Saint John
      [44.55, -66.65],
    ],
  ]),

  NS: defineRegion('NS', [
    [
      [43.35, -65.9], // Cape Sable
      [44.4, -66.4], // Yarmouth / Digby Neck
      [45.35, -65.0], // Minas Basin
      ...NB_NS_ISTHMUS_WEST_TO_EAST,
      [45.88, -63.2], // Tatamagouche / Northumberland Strait south shore
      [45.7, -61.9], // Antigonish / Cape George
      [46.65, -61.05], // Chéticamp / Cape Breton Highlands west
      [47.06, -60.5], // Cape Breton North (Bay St. Lawrence)
      [46.0, -59.65], // Louisbourg / Glace Bay
      [45.3, -60.95], // Canso
      [44.6, -63.4], // Halifax Harbour
      [43.7, -65.0], // Shelburne / Lockeport south shore
      [43.35, -65.9],
    ],
  ]),

  PE: defineRegion('PE', [
    [
      // Strict Prince Edward Island polygon + Confederation Bridge terminus (~46.21, -63.74)
      [46.4, -64.44], // West Point
      [46.88, -64.4], // Miminegash / North Cape west
      [47.08, -64.02], // North Cape
      [46.48, -61.95], // East Point
      [45.95, -62.5], // Wood Islands / Murray Harbour
      [46.16, -63.73], // Borden-Carleton / Confederation Bridge mid-strait
      [46.4, -64.44],
    ],
  ]),

  NL: defineRegion('NL', [
    // Island of Newfoundland
    [
      [46.55, -53.05], // Cape Race / Avalon
      [47.5, -59.5], // Port aux Basques
      [49.0, -58.6], // Bay of Islands / Corner Brook
      [50.2, -57.7], // Gros Morne / St. Pauls
      [50.75, -57.55], // Port au Choix / Hawke's Bay
      [51.55, -56.9], // Flower's Cove / Strait shore
      [51.72, -55.4], // St. Anthony / Quirpon
      [49.5, -53.5],
      [47.55, -52.58], // St. John's / Cape Spear
      [46.55, -53.05],
    ],
    // Labrador mainland
    [
      [51.4, -57.1], // Blanc-Sablon / L'Anse-au-Clair
      [52.0, -64.0],
      [52.7, -67.22], // Wabush / Trans-Labrador Hwy
      [52.85, -67.2], // Labrador City
      [54.8, -67.3], // Schefferville
      [57.5, -64.3],
      [60.4, -64.4], // Cape Chidley
      [55.5, -59.5],
      [52.2, -55.5], // Battle Harbour / Red Bay
      [51.4, -57.1],
    ],
  ]),

  YT: defineRegion('YT', [
    [
      [59.99, -141.06],
      [69.65, -141.06],
      [69.65, -136.45],
      ...[...YT_NT_BORDER_SOUTH_TO_NORTH].reverse(),
      [59.99, -123.95],
      [59.99, -141.06],
    ],
  ]),

  NT: defineRegion('NT', [
    [
      [60.0, -123.95],
      ...YT_NT_BORDER_SOUTH_TO_NORTH.slice(1),
      [78.8, -125.0], // Banks / Victoria / Melville Island west
      [77.8, -108.0],
      [70.0, -110.0], // Victoria Island NT/NU 110°W boundary
      [68.8, -116.0], // Dolphin & Union Strait
      [67.65, -115.6], // West of Kugluktuk (NU)
      [66.8, -110.0],
      [68.5, -102.0], // Queen Maud Gulf border
      [60.0, -102.0],
      [60.0, -123.95],
    ],
  ]),

  NU: defineRegion('NU', [
    // Mainland & Arctic archipelago north of 60°N (including Kugluktuk & Cambridge Bay)
    [
      [60.0, -102.0],
      [68.5, -102.0],
      [66.8, -110.0],
      [67.65, -115.6], // Kugluktuk (Coppermine)
      [68.8, -116.0],
      [70.0, -110.0],
      [77.8, -108.0],
      [83.2, -95.0],
      [83.2, -61.0],
      [61.5, -64.0],
      [60.0, -78.0],
      [60.0, -102.0],
    ],
    // Hudson Bay & James Bay islands (Sanikiluaq / Belcher Islands / Akimiski Island)
    [
      [51.68, -83.5],
      [60.0, -83.5],
      [60.0, -77.5],
      [51.68, -77.5],
      [51.68, -83.5],
    ],
  ]),
};

function pointInRing(lat: number, lng: number, ring: RegionPolygonRing): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i];
    const [yj, xj] = ring[j];
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointToSegmentDistDeg(
  lat: number,
  lng: number,
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dx = lng2 - lng1;
  const dy = lat2 - lat1;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, ((lng - lng1) * dx + (lat - lat1) * dy) / lenSq));
  }
  const projLng = lng1 + t * dx;
  const projLat = lat1 + t * dy;
  return Math.hypot(lng - projLng, lat - projLat);
}

function pointNearRingEdge(
  lat: number,
  lng: number,
  ring: RegionPolygonRing,
  toleranceDeg: number
): boolean {
  if (toleranceDeg <= 0) return false;
  for (let i = 0; i < ring.length - 1; i++) {
    const [y1, x1] = ring[i];
    const [y2, x2] = ring[i + 1];
    if (pointToSegmentDistDeg(lat, lng, y1, x1, y2, x2) <= toleranceDeg) {
      return true;
    }
  }
  return false;
}

function boundsOverlap(a: BoundingBox, b: BoundingBox, padDeg = 0): boolean {
  return (
    a.south <= b.north + padDeg &&
    a.north >= b.south - padDeg &&
    a.west <= b.east + padDeg &&
    a.east >= b.west - padDeg
  );
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

function ringIntersectsBoundingBox(ring: RegionPolygonRing, box: BoundingBox): boolean {
  // 1. Any vertex inside box
  for (const [lat, lng] of ring) {
    if (lat >= box.south && lat <= box.north && lng >= box.west && lng <= box.east) {
      return true;
    }
  }
  // 2. Any box corner (or center) inside polygon
  const samples: readonly LatLngTuple[] = [
    [box.south, box.west],
    [box.south, box.east],
    [box.north, box.west],
    [box.north, box.east],
    [(box.south + box.north) / 2, (box.west + box.east) / 2],
  ];
  for (const [lat, lng] of samples) {
    if (pointInRing(lat, lng, ring)) return true;
  }
  // 3. Any polygon edge crosses any box edge
  const boxEdges: readonly [number, number, number, number][] = [
    [box.west, box.south, box.east, box.south],
    [box.east, box.south, box.east, box.north],
    [box.east, box.north, box.west, box.north],
    [box.west, box.north, box.west, box.south],
  ];
  for (let i = 0; i < ring.length - 1; i++) {
    const [y1, x1] = ring[i];
    const [y2, x2] = ring[i + 1];
    for (const [bx1, by1, bx2, by2] of boxEdges) {
      if (segmentsIntersect(x1, y1, x2, y2, bx1, by1, bx2, by2)) {
        return true;
      }
    }
  }
  return false;
}

export function isPointInRegionBoundary(
  point: GeoPoint,
  code: ProvinceTerritoryCode,
  toleranceDeg = 0.002
): boolean {
  const def = REGION_BOUNDARIES[code];
  if (!def) return false;
  for (let i = 0; i < def.polygons.length; i++) {
    const bbox = def.bboxes[i];
    if (
      point.lat < bbox.south - toleranceDeg ||
      point.lat > bbox.north + toleranceDeg ||
      point.lng < bbox.west - toleranceDeg ||
      point.lng > bbox.east + toleranceDeg
    ) {
      continue;
    }
    const ring = def.polygons[i];
    if (
      pointInRing(point.lat, point.lng, ring) ||
      pointNearRingEdge(point.lat, point.lng, ring, toleranceDeg)
    ) {
      return true;
    }
  }
  return false;
}

export function findRegionsIntersectingBoundsAccurate(
  bounds: BoundingBox,
  orderedCodes: readonly ProvinceTerritoryCode[]
): ProvinceTerritoryCode[] {
  const matches: ProvinceTerritoryCode[] = [];
  for (const code of orderedCodes) {
    const def = REGION_BOUNDARIES[code];
    if (!def) continue;
    const hit = def.polygons.some(
      (ring, idx) => boundsOverlap(def.bboxes[idx], bounds) && ringIntersectsBoundingBox(ring, bounds)
    );
    if (hit) {
      matches.push(code);
    }
  }
  return matches;
}

/**
 * Finds every Canadian province or territory genuinely traversed by a route polyline.
 * Checks all vertices and subdivides sparse long segments (> ~5 km) so no narrow corridor
 * crossing is skipped while avoiding oversized rectangular padding artifacts.
 */
export function findRegionsAlongPointsAccurate(
  points: GeoPoint[],
  orderedCodes: readonly ProvinceTerritoryCode[],
  toleranceDeg = 0.002
): ProvinceTerritoryCode[] {
  if (points.length === 0) return [];

  // Densify sparse segments (> ~0.05 deg ~ 5.5 km) in case simplified test/overview geometry is passed
  const samplePoints: GeoPoint[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const dDeg = Math.hypot(curr.lat - prev.lat, curr.lng - prev.lng);
    if (dDeg > 0.05) {
      const steps = Math.min(40, Math.ceil(dDeg / 0.04));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        samplePoints.push({
          lat: prev.lat + (curr.lat - prev.lat) * t,
          lng: prev.lng + (curr.lng - prev.lng) * t,
        });
      }
    }
    samplePoints.push(curr);
  }

  // Compute polyline bbox once to pre-filter candidate provinces in O(13)
  let south = 90;
  let north = -90;
  let west = 180;
  let east = -180;
  for (const p of samplePoints) {
    if (p.lat < south) south = p.lat;
    if (p.lat > north) north = p.lat;
    if (p.lng < west) west = p.lng;
    if (p.lng > east) east = p.lng;
  }
  const routeBbox: BoundingBox = { south, west, north, east };

  const candidates = orderedCodes.filter((code) => {
    const def = REGION_BOUNDARIES[code];
    return def?.bboxes.some((b) => boundsOverlap(b, routeBbox, toleranceDeg));
  });

  const matched = new Set<ProvinceTerritoryCode>();
  for (const pt of samplePoints) {
    for (const code of candidates) {
      if (isPointInRegionBoundary(pt, code, toleranceDeg)) {
        matched.add(code);
      }
    }
  }

  return Array.from(matched);
}
