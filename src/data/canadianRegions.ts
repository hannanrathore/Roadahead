import type {
  BoundingBox,
  CanadianRegion,
  CorridorPreset,
  GeoPoint,
  ProvinceTerritoryCode,
} from '../types/roadahead';
import { REGIONAL_DATASET_BOUNDS } from './regionBoundsValidation';

export const CANADA_NATIONAL_CENTER = { lat: 56.1304, lng: -106.3468 };
export const CANADA_NATIONAL_ZOOM = 4;

export const CANADIAN_REGIONS: CanadianRegion[] = [
  {
    code: 'AB',
    name: 'Alberta',
    type: 'Province',
    capital: 'Edmonton',
    majorHubs: ['Calgary', 'Edmonton', 'Red Deer', 'Banff', 'Lethbridge', 'Grande Prairie'],
    center: { lat: 52.2681, lng: -113.8112 },
    bounds: REGIONAL_DATASET_BOUNDS.AB,
    defaultZoom: 6,
    primaryHighways: ['Hwy 1 (Trans-Canada)', 'Hwy 2 (QEII)', 'Hwy 16 (Yellowhead)', 'Hwy 43'],
  },
  {
    code: 'BC',
    name: 'British Columbia',
    type: 'Province',
    capital: 'Victoria',
    majorHubs: ['Vancouver', 'Kamloops', 'Kelowna', 'Prince George', 'Hope', 'Revelstoke'],
    center: { lat: 50.6745, lng: -120.3273 },
    bounds: REGIONAL_DATASET_BOUNDS.BC,
    defaultZoom: 6,
    primaryHighways: ['Hwy 1 (Trans-Canada)', 'Hwy 5 (Coquihalla)', 'Hwy 97', 'Hwy 16 (Yellowhead)'],
  },
  {
    code: 'MB',
    name: 'Manitoba',
    type: 'Province',
    capital: 'Winnipeg',
    majorHubs: ['Winnipeg', 'Brandon', 'Portage la Prairie', 'Thompson', 'Kenora Corridor'],
    center: { lat: 49.8951, lng: -97.1384 },
    bounds: REGIONAL_DATASET_BOUNDS.MB,
    defaultZoom: 6,
    primaryHighways: ['Hwy 1 (Trans-Canada)', 'Hwy 16 (Yellowhead)', 'Hwy 75', 'Hwy 6'],
  },
  {
    code: 'NB',
    name: 'New Brunswick',
    type: 'Province',
    capital: 'Fredericton',
    majorHubs: ['Moncton', 'Fredericton', 'Saint John', 'Edmundston', 'Miramichi'],
    center: { lat: 46.4984, lng: -66.1597 },
    bounds: REGIONAL_DATASET_BOUNDS.NB,
    defaultZoom: 7,
    primaryHighways: ['Route 2 (Trans-Canada)', 'Route 1', 'Route 7', 'Route 11'],
  },
  {
    code: 'NL',
    name: 'Newfoundland and Labrador',
    type: 'Province',
    capital: "St. John's",
    majorHubs: ["St. John's", 'Gander', 'Corner Brook', 'Grand Falls-Windsor', 'Happy Valley-Goose Bay'],
    center: { lat: 48.9489, lng: -55.6606 },
    bounds: REGIONAL_DATASET_BOUNDS.NL,
    defaultZoom: 6,
    primaryHighways: ['Route 1 (Trans-Canada)', 'Route 500 (Trans-Labrador)', 'Route 430'],
  },
  {
    code: 'NT',
    name: 'Northwest Territories',
    type: 'Territory',
    capital: 'Yellowknife',
    majorHubs: ['Yellowknife', 'Hay River', 'Fort Simpson', 'Inuvik', 'Behchokǫ̀'],
    center: { lat: 62.454, lng: -114.3718 },
    bounds: REGIONAL_DATASET_BOUNDS.NT,
    defaultZoom: 6,
    primaryHighways: ['Hwy 1 (Mackenzie)', 'Hwy 3 (Yellowknife)', 'Hwy 8 (Dempster)'],
    networkNote: 'Northern corridors have long intervals between fuel and services; verify seasonal ferry or ice-road crossings.',
  },
  {
    code: 'NS',
    name: 'Nova Scotia',
    type: 'Province',
    capital: 'Halifax',
    majorHubs: ['Halifax', 'Truro', 'Sydney', 'New Glasgow', 'Yarmouth'],
    center: { lat: 45.3658, lng: -63.2799 },
    bounds: REGIONAL_DATASET_BOUNDS.NS,
    defaultZoom: 7,
    primaryHighways: ['Hwy 104 (Trans-Canada)', 'Hwy 102', 'Hwy 101', 'Hwy 103'],
  },
  {
    code: 'NU',
    name: 'Nunavut',
    type: 'Territory',
    capital: 'Iqaluit',
    majorHubs: ['Iqaluit', 'Rankin Inlet', 'Cambridge Bay'],
    center: { lat: 63.7467, lng: -68.517 },
    bounds: REGIONAL_DATASET_BOUNDS.NU,
    defaultZoom: 6,
    primaryHighways: ['Community Road Networks'],
    networkNote: 'Nunavut is not connected to the southern highway grid; road services are concentrated within local community road networks.',
  },
  {
    code: 'ON',
    name: 'Ontario',
    type: 'Province',
    capital: 'Toronto',
    majorHubs: ['Toronto', 'Ottawa', 'Thunder Bay', 'Sudbury', 'London', 'Sault Ste. Marie'],
    center: { lat: 44.3894, lng: -79.6903 },
    bounds: REGIONAL_DATASET_BOUNDS.ON,
    defaultZoom: 6,
    primaryHighways: ['Hwy 17 (Trans-Canada)', 'Hwy 11', 'Hwy 401', 'Hwy 400', 'QEW'],
  },
  {
    code: 'PE',
    name: 'Prince Edward Island',
    type: 'Province',
    capital: 'Charlottetown',
    majorHubs: ['Charlottetown', 'Summerside', 'Borden-Carleton', 'Montague'],
    center: { lat: 46.2382, lng: -63.1311 },
    bounds: REGIONAL_DATASET_BOUNDS.PE,
    defaultZoom: 9,
    primaryHighways: ['Route 1 (Trans-Canada)', 'Route 2'],
  },
  {
    code: 'QC',
    name: 'Quebec',
    type: 'Province',
    capital: 'Quebec City',
    majorHubs: ['Montreal', 'Quebec City', 'Trois-Rivières', 'Sherbrooke', 'Rimouski', 'Val-d’Or'],
    center: { lat: 46.8139, lng: -71.208 },
    bounds: REGIONAL_DATASET_BOUNDS.QC,
    defaultZoom: 6,
    primaryHighways: ['Autoroute 20 (Trans-Canada)', 'Autoroute 40', 'Route 117', 'Route 138'],
  },
  {
    code: 'SK',
    name: 'Saskatchewan',
    type: 'Province',
    capital: 'Regina',
    majorHubs: ['Saskatoon', 'Regina', 'Moose Jaw', 'Swift Current', 'Prince Albert'],
    center: { lat: 50.4452, lng: -104.6189 },
    bounds: REGIONAL_DATASET_BOUNDS.SK,
    defaultZoom: 6,
    primaryHighways: ['Hwy 1 (Trans-Canada)', 'Hwy 11', 'Hwy 16 (Yellowhead)'],
  },
  {
    code: 'YT',
    name: 'Yukon',
    type: 'Territory',
    capital: 'Whitehorse',
    majorHubs: ['Whitehorse', 'Watson Lake', 'Dawson City', 'Haines Junction'],
    center: { lat: 60.7212, lng: -135.0568 },
    bounds: REGIONAL_DATASET_BOUNDS.YT,
    defaultZoom: 6,
    primaryHighways: ['Hwy 1 (Alaska Hwy)', 'Hwy 2 (Klondike Hwy)', 'Hwy 5 (Dempster Hwy)'],
    networkNote: 'Northern highways span vast distances; plan fuel and rest stops ahead of departure.',
  },
];

export const REGION_BY_CODE: Record<ProvinceTerritoryCode, CanadianRegion> = CANADIAN_REGIONS.reduce(
  (acc, region) => {
    acc[region.code] = region;
    return acc;
  },
  {} as Record<ProvinceTerritoryCode, CanadianRegion>
);

export const PAN_CANADIAN_CORRIDOR_PRESETS: CorridorPreset[] = [
  {
    id: 'ab-calgary-banff',
    title: 'Calgary to Banff',
    provinceLabel: 'AB',
    highwayLabel: 'Trans-Canada Hwy 1',
    originName: 'Calgary, AB',
    originProvince: 'AB',
    originCoords: { lat: 51.0447, lng: -114.0719 },
    destinationName: 'Banff, AB',
    destinationProvince: 'AB',
    destinationCoords: { lat: 51.1784, lng: -115.5708 },
  },
  {
    id: 'bc-vancouver-kamloops',
    title: 'Vancouver to Kamloops',
    provinceLabel: 'BC',
    highwayLabel: 'Hwy 1 & Coquihalla Hwy 5',
    originName: 'Vancouver, BC',
    originProvince: 'BC',
    originCoords: { lat: 49.2827, lng: -123.1207 },
    destinationName: 'Kamloops, BC',
    destinationProvince: 'BC',
    destinationCoords: { lat: 50.6745, lng: -120.3273 },
  },
  {
    id: 'qc-montreal-quebec',
    title: 'Montreal to Quebec City',
    provinceLabel: 'QC',
    highwayLabel: 'Autoroute 20 / 40',
    originName: 'Montreal, QC',
    originProvince: 'QC',
    originCoords: { lat: 45.5017, lng: -73.5673 },
    destinationName: 'Quebec City, QC',
    destinationProvince: 'QC',
    destinationCoords: { lat: 46.8139, lng: -71.208 },
  },
  {
    id: 'ns-nb-halifax-moncton',
    title: 'Halifax to Moncton',
    provinceLabel: 'NS · NB',
    highwayLabel: 'Hwy 102 / 104 / Route 2',
    originName: 'Halifax, NS',
    originProvince: 'NS',
    originCoords: { lat: 44.6488, lng: -63.5752 },
    destinationName: 'Moncton, NB',
    destinationProvince: 'NB',
    destinationCoords: { lat: 46.0878, lng: -64.7782 },
  },
  {
    id: 'sk-regina-saskatoon',
    title: 'Regina to Saskatoon',
    provinceLabel: 'SK',
    highwayLabel: 'Hwy 11',
    originName: 'Regina, SK',
    originProvince: 'SK',
    originCoords: { lat: 50.4452, lng: -104.6189 },
    destinationName: 'Saskatoon, SK',
    destinationProvince: 'SK',
    destinationCoords: { lat: 52.1579, lng: -106.6702 },
  },
  {
    id: 'mb-winnipeg-brandon',
    title: 'Winnipeg to Brandon',
    provinceLabel: 'MB',
    highwayLabel: 'Trans-Canada Hwy 1',
    originName: 'Winnipeg, MB',
    originProvince: 'MB',
    originCoords: { lat: 49.8951, lng: -97.1384 },
    destinationName: 'Brandon, MB',
    destinationProvince: 'MB',
    destinationCoords: { lat: 49.8485, lng: -99.9501 },
  },
  {
    id: 'nl-stjohns-gander',
    title: "St. John's to Gander",
    provinceLabel: 'NL',
    highwayLabel: 'Route 1 (Trans-Canada)',
    originName: "St. John's, NL",
    originProvince: 'NL',
    originCoords: { lat: 47.5615, lng: -52.7126 },
    destinationName: 'Gander, NL',
    destinationProvince: 'NL',
    destinationCoords: { lat: 48.9544, lng: -54.6103 },
  },
  {
    id: 'yt-whitehorse-haines',
    title: 'Whitehorse to Haines Junction',
    provinceLabel: 'YT',
    highwayLabel: 'Alaska Highway (Hwy 1)',
    originName: 'Whitehorse, YT',
    originProvince: 'YT',
    originCoords: { lat: 60.7212, lng: -135.0568 },
    destinationName: 'Haines Junction, YT',
    destinationProvince: 'YT',
    destinationCoords: { lat: 60.7522, lng: -137.5108 },
  },
  {
    id: 'on-sudbury-ssm',
    title: 'Sudbury to Sault Ste. Marie',
    provinceLabel: 'ON',
    highwayLabel: 'Trans-Canada Hwy 17',
    originName: 'Sudbury, ON',
    originProvince: 'ON',
    originCoords: { lat: 46.4917, lng: -80.993 },
    destinationName: 'Sault Ste. Marie, ON',
    destinationProvince: 'ON',
    destinationCoords: { lat: 46.5136, lng: -84.3358 },
  },
];

const PROVINCE_NAME_MAP: Record<string, ProvinceTerritoryCode> = {
  alberta: 'AB',
  ab: 'AB',
  'british columbia': 'BC',
  'colombie-britannique': 'BC',
  bc: 'BC',
  manitoba: 'MB',
  mb: 'MB',
  'new brunswick': 'NB',
  'nouveau-brunswick': 'NB',
  nb: 'NB',
  'newfoundland and labrador': 'NL',
  'terre-neuve-et-labrador': 'NL',
  nl: 'NL',
  'northwest territories': 'NT',
  'territoires du nord-ouest': 'NT',
  nt: 'NT',
  'nova scotia': 'NS',
  'nouvelle-écosse': 'NS',
  ns: 'NS',
  nunavut: 'NU',
  nu: 'NU',
  ontario: 'ON',
  on: 'ON',
  'prince edward island': 'PE',
  'île-du-prince-édouard': 'PE',
  pei: 'PE',
  pe: 'PE',
  quebec: 'QC',
  québec: 'QC',
  qc: 'QC',
  saskatchewan: 'SK',
  sk: 'SK',
  yukon: 'YT',
  'yukon territory': 'YT',
  yt: 'YT',
};

export function normalizeProvinceCode(raw?: string | null): ProvinceTerritoryCode | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (PROVINCE_NAME_MAP[cleaned]) {
    return PROVINCE_NAME_MAP[cleaned];
  }
  const upper = raw.trim().toUpperCase();
  if (upper in REGION_BY_CODE) {
    return upper as ProvinceTerritoryCode;
  }
  return null;
}

import {
  findRegionsAlongPointsAccurate,
  findRegionsIntersectingBoundsAccurate,
} from './canadianRegionBoundaries';

export const ROUTE_REGION_TOLERANCE_DEG = 0.002;

const ORDERED_REGION_CODES: ProvinceTerritoryCode[] = CANADIAN_REGIONS.map((r) => r.code);

export function boundsIntersect(a: BoundingBox, b: BoundingBox): boolean {
  return a.south <= b.north && a.north >= b.south && a.west <= b.east && a.east >= b.west;
}

export function findRegionsIntersectingBounds(bounds: BoundingBox): ProvinceTerritoryCode[] {
  return findRegionsIntersectingBoundsAccurate(bounds, ORDERED_REGION_CODES);
}

export function findRegionsAlongPoints(
  points: GeoPoint[],
  paddingDeg = ROUTE_REGION_TOLERANCE_DEG
): ProvinceTerritoryCode[] {
  return findRegionsAlongPointsAccurate(points, ORDERED_REGION_CODES, paddingDeg);
}
