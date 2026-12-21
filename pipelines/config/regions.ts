import type { BoundingBox, ProvinceTerritoryCode } from '../../src/types/roadahead.ts';
import { REGIONAL_DATASET_BOUNDS } from '../../src/data/regionBoundsValidation.ts';

export type SourceAvailabilityStatus = 'available' | 'unavailable' | 'unverified';

export interface RegionalSourceConfig {
  regionCode: ProvinceTerritoryCode;
  regionName: string;
  regionType: 'Province' | 'Territory';
  geofabrikSlug: string;
  sourceUrl: string;
  checksumUrl: string;
  expectedFormat: 'osm.pbf';
  outputFileName: string;
  datasetVersionScheme: string;
  defaultDatasetVersion: string;
  attribution: string;
  license: 'ODbL-1.0';
  licenseUrl: string;
  derivedDatabaseNotice: string;
  availabilityStatus: SourceAvailabilityStatus;
  fallbackExtractRecommended: string;
  /** Authoritative validation envelope shared with frontend installer */
  bounds: BoundingBox;
}

export const OSM_ODBL_LICENSE = 'ODbL-1.0' as const;
export const OSM_ODBL_LICENSE_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const OSM_DERIVED_NOTICE =
  'Derived OpenStreetMap database licensed under ODbL 1.0 (© OpenStreetMap contributors).';
export const CANADA_FALLBACK_PBF_URL =
  'https://download.geofabrik.de/north-america/canada-latest.osm.pbf';

function makeGeofabrikRegion(params: {
  regionCode: ProvinceTerritoryCode;
  regionName: string;
  regionType: 'Province' | 'Territory';
  geofabrikSlug: string;
  bounds?: BoundingBox;
}): RegionalSourceConfig {
  const { regionCode, regionName, regionType, geofabrikSlug } = params;
  const bounds = REGIONAL_DATASET_BOUNDS[regionCode];
  const baseUrl = `https://download.geofabrik.de/north-america/canada/${geofabrikSlug}-latest.osm.pbf`;
  return {
    regionCode,
    regionName,
    regionType,
    geofabrikSlug,
    sourceUrl: baseUrl,
    checksumUrl: `${baseUrl}.md5`,
    expectedFormat: 'osm.pbf',
    outputFileName: `${regionCode.toLowerCase()}.json.gz`,
    datasetVersionScheme: 'YYYY.MM.DD-<regionCode_lower>',
    defaultDatasetVersion: `pending-${regionCode.toLowerCase()}`,
    attribution: OSM_ATTRIBUTION,
    license: OSM_ODBL_LICENSE,
    licenseUrl: OSM_ODBL_LICENSE_URL,
    derivedDatabaseNotice: OSM_DERIVED_NOTICE,
    // Verified HTTP 200 against download.geofabrik.de/north-america/canada/*.osm.pbf;
    // re-checked dynamically at runtime by validateSources.ts before each build.
    availabilityStatus: 'available',
    fallbackExtractRecommended: `If ${geofabrikSlug}-latest.osm.pbf is temporarily unreachable, slice ${CANADA_FALLBACK_PBF_URL} using osmium extract --bbox ${bounds.west},${bounds.south},${bounds.east},${bounds.north}.`,
    bounds,
  };
}

export const REGIONAL_SOURCE_CONFIGS: RegionalSourceConfig[] = [
  makeGeofabrikRegion({
    regionCode: 'AB',
    regionName: 'Alberta',
    regionType: 'Province',
    geofabrikSlug: 'alberta',
    bounds: { south: 48.99, west: -120.0, north: 60.0, east: -110.0 },
  }),
  makeGeofabrikRegion({
    regionCode: 'BC',
    regionName: 'British Columbia',
    regionType: 'Province',
    geofabrikSlug: 'british-columbia',
    bounds: { south: 48.22, west: -139.06, north: 60.0, east: -114.03 },
  }),
  makeGeofabrikRegion({
    regionCode: 'MB',
    regionName: 'Manitoba',
    regionType: 'Province',
    geofabrikSlug: 'manitoba',
    bounds: { south: 48.99, west: -102.01, north: 60.0, east: -88.98 },
  }),
  makeGeofabrikRegion({
    regionCode: 'NB',
    regionName: 'New Brunswick',
    regionType: 'Province',
    geofabrikSlug: 'new-brunswick',
    bounds: { south: 44.56, west: -69.06, north: 48.07, east: -63.77 },
  }),
  makeGeofabrikRegion({
    regionCode: 'NL',
    regionName: 'Newfoundland and Labrador',
    regionType: 'Province',
    geofabrikSlug: 'newfoundland-and-labrador',
    bounds: { south: 46.55, west: -67.81, north: 60.38, east: -52.61 },
  }),
  makeGeofabrikRegion({
    regionCode: 'NT',
    regionName: 'Northwest Territories',
    regionType: 'Territory',
    geofabrikSlug: 'northwest-territories',
    bounds: { south: 60.0, west: -136.47, north: 78.76, east: -102.0 },
  }),
  makeGeofabrikRegion({
    regionCode: 'NS',
    regionName: 'Nova Scotia',
    regionType: 'Province',
    geofabrikSlug: 'nova-scotia',
    bounds: { south: 43.38, west: -66.39, north: 47.04, east: -59.68 },
  }),
  makeGeofabrikRegion({
    regionCode: 'NU',
    regionName: 'Nunavut',
    regionType: 'Territory',
    geofabrikSlug: 'nunavut',
    bounds: { south: 51.68, west: -120.7, north: 83.14, east: -61.0 },
  }),
  makeGeofabrikRegion({
    regionCode: 'ON',
    regionName: 'Ontario',
    regionType: 'Province',
    geofabrikSlug: 'ontario',
    bounds: { south: 41.67, west: -95.16, north: 56.86, east: -74.32 },
  }),
  makeGeofabrikRegion({
    regionCode: 'PE',
    regionName: 'Prince Edward Island',
    regionType: 'Province',
    geofabrikSlug: 'prince-edward-island',
    bounds: { south: 45.94, west: -64.42, north: 47.06, east: -61.96 },
  }),
  makeGeofabrikRegion({
    regionCode: 'QC',
    regionName: 'Quebec',
    regionType: 'Province',
    geofabrikSlug: 'quebec',
    bounds: { south: 44.99, west: -79.77, north: 62.58, east: -57.1 },
  }),
  makeGeofabrikRegion({
    regionCode: 'SK',
    regionName: 'Saskatchewan',
    regionType: 'Province',
    geofabrikSlug: 'saskatchewan',
    bounds: { south: 48.99, west: -110.01, north: 60.0, east: -101.36 },
  }),
  makeGeofabrikRegion({
    regionCode: 'YT',
    regionName: 'Yukon',
    regionType: 'Territory',
    geofabrikSlug: 'yukon',
    bounds: { south: 60.0, west: -141.0, north: 69.65, east: -123.8 },
  }),
];

export const REGIONAL_SOURCE_BY_CODE: Record<ProvinceTerritoryCode, RegionalSourceConfig> =
  REGIONAL_SOURCE_CONFIGS.reduce(
    (acc, cfg) => {
      acc[cfg.regionCode] = cfg;
      return acc;
    },
    {} as Record<ProvinceTerritoryCode, RegionalSourceConfig>
  );
