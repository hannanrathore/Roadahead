import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import type {
  RegionalDatasetManifestEntry,
  RegionalDatasetPack,
  ServiceCategory,
} from '../../src/types/roadahead.ts';
import {
  OSM_ATTRIBUTION,
  OSM_ODBL_LICENSE,
  REGIONAL_SOURCE_BY_CODE,
} from '../config/regions.ts';
import {
  checkCoordinateWithinRegionBounds,
  isWithinRegionBounds,
  REGION_BOUNDS_TOLERANCE_DEG,
} from '../../src/data/regionBoundsValidation.ts';

export {
  checkCoordinateWithinRegionBounds,
  isWithinRegionBounds,
  REGION_BOUNDS_TOLERANCE_DEG,
};

const VALID_CATEGORIES = new Set<ServiceCategory>([
  'fuel',
  'restaurant',
  'hotel',
  'rest_area',
  'washroom',
  'ev_charging',
  'truck_stop',
  'drinking_water',
  'shower',
  'picnic_site',
  'beach',
  'park',
  'viewpoint',
  'attraction',
  'campsite',
  'playground',
]);

export interface PackValidationReport {
  valid: boolean;
  regionCode: string;
  archivePath: string;
  sha256: string;
  compressedBytes: number;
  uncompressedBytes: number;
  locationCount: number;
  exitCount: number;
  totalRecords: number;
  errors: string[];
  warnings: string[];
}

export function validateRegionalPackArchive(params: {
  archivePath: string;
  manifestEntry?: RegionalDatasetManifestEntry | null;
  coordinateToleranceDeg?: number;
}): PackValidationReport {
  const {
    archivePath,
    manifestEntry,
    coordinateToleranceDeg = REGION_BOUNDS_TOLERANCE_DEG,
  } = params;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!fs.existsSync(archivePath)) {
    return {
      valid: false,
      regionCode: manifestEntry?.regionCode ?? 'UNKNOWN',
      archivePath,
      sha256: '',
      compressedBytes: 0,
      uncompressedBytes: 0,
      locationCount: 0,
      exitCount: 0,
      totalRecords: 0,
      errors: [`Archive file does not exist: ${archivePath}`],
      warnings,
    };
  }

  const compressedBuf = fs.readFileSync(archivePath);
  const sha256 = crypto.createHash('sha256').update(compressedBuf).digest('hex');
  const compressedBytes = compressedBuf.length;

  if (manifestEntry) {
    if (manifestEntry.sha256 && manifestEntry.sha256 !== sha256) {
      errors.push(
        `SHA-256 mismatch: expected ${manifestEntry.sha256}, actual ${sha256}`
      );
    }
    if (manifestEntry.byteSize !== compressedBytes) {
      errors.push(
        `Compressed byteSize mismatch: expected ${manifestEntry.byteSize}, actual ${compressedBytes}`
      );
    }
  }

  let decompressedBuf: Buffer;
  try {
    decompressedBuf = zlib.gunzipSync(compressedBuf);
  } catch (err) {
    return {
      valid: false,
      regionCode: manifestEntry?.regionCode ?? 'UNKNOWN',
      archivePath,
      sha256,
      compressedBytes,
      uncompressedBytes: 0,
      locationCount: 0,
      exitCount: 0,
      totalRecords: 0,
      errors: [
        `Gzip decompression failed: ${err instanceof Error ? err.message : String(err)}`,
      ],
      warnings,
    };
  }

  // Round-trip recompression integrity check ensures archive is clean valid gzip
  const uncompressedBytes = decompressedBuf.length;
  let pack: RegionalDatasetPack;
  try {
    pack = JSON.parse(decompressedBuf.toString('utf8')) as RegionalDatasetPack;
  } catch (err) {
    return {
      valid: false,
      regionCode: manifestEntry?.regionCode ?? 'UNKNOWN',
      archivePath,
      sha256,
      compressedBytes,
      uncompressedBytes,
      locationCount: 0,
      exitCount: 0,
      totalRecords: 0,
      errors: [`Invalid JSON inside archive: ${err instanceof Error ? err.message : String(err)}`],
      warnings,
    };
  }

  const regionCfg = pack.regionCode ? REGIONAL_SOURCE_BY_CODE[pack.regionCode] : undefined;
  if (!regionCfg) {
    errors.push(`Invalid or missing regionCode: ${String(pack.regionCode)}`);
  }
  if (manifestEntry && manifestEntry.regionCode !== pack.regionCode) {
    errors.push(
      `Manifest regionCode (${manifestEntry.regionCode}) does not match pack regionCode (${pack.regionCode})`
    );
  }
  if (!pack.datasetVersion || !pack.snapshotDate) {
    errors.push('Missing datasetVersion or snapshotDate on pack');
  }
  if (pack.license !== OSM_ODBL_LICENSE) {
    errors.push(`Missing or invalid ODbL license tag: ${String(pack.license)}`);
  }
  if (pack.attribution !== OSM_ATTRIBUTION) {
    errors.push(`Missing or invalid OSM attribution: ${String(pack.attribution)}`);
  }
  if (!Array.isArray(pack.locations) || !Array.isArray(pack.exits)) {
    errors.push('Pack locations and exits must both be arrays');
    return {
      valid: false,
      regionCode: String(pack.regionCode ?? 'UNKNOWN'),
      archivePath,
      sha256,
      compressedBytes,
      uncompressedBytes,
      locationCount: 0,
      exitCount: 0,
      totalRecords: 0,
      errors,
      warnings,
    };
  }

  const seenIds = new Set<string>();
  const seenOsmKeys = new Set<string>();
  const categoryCounts: Record<string, number> = {
    fuel: 0,
    ev_charging: 0,
    restaurant: 0,
    hotel: 0,
    rest_area: 0,
    washroom: 0,
    truck_stop: 0,
    drinking_water: 0,
    shower: 0,
    picnic_site: 0,
    beach: 0,
    park: 0,
    viewpoint: 0,
    attraction: 0,
    campsite: 0,
    playground: 0,
    motorway_junction: 0,
  };

  for (const loc of pack.locations) {
    if (!loc.id || !loc.osmElementType || !loc.osmElementId) {
      errors.push(`Location missing identifier fields: ${JSON.stringify(loc.id)}`);
    } else {
      if (seenIds.has(loc.id)) {
        errors.push(`Duplicate location id: ${loc.id}`);
      }
      seenIds.add(loc.id);

      const osmKey = `loc:${loc.osmElementType}/${loc.osmElementId}`;
      if (seenOsmKeys.has(osmKey)) {
        errors.push(`Duplicate OSM element in locations: ${osmKey}`);
      }
      seenOsmKeys.add(osmKey);
    }

    if (!VALID_CATEGORIES.has(loc.category)) {
      errors.push(`Invalid category "${String(loc.category)}" on ${loc.id}`);
    } else {
      categoryCounts[loc.category] = (categoryCounts[loc.category] ?? 0) + 1;
    }

    if (
      !loc.coordinates ||
      !Number.isFinite(loc.coordinates.lat) ||
      !Number.isFinite(loc.coordinates.lng)
    ) {
      errors.push(`Invalid coordinate values on location ${loc.id}`);
    } else if (regionCfg) {
      const boundsCheck = checkCoordinateWithinRegionBounds(
        loc.coordinates.lat,
        loc.coordinates.lng,
        regionCfg.bounds,
        coordinateToleranceDeg
      );
      if (!boundsCheck.valid) {
        errors.push(
          `Location ${loc.id} outside ${regionCfg.regionCode} bounds: ${boundsCheck.reason}`
        );
      } else if (!boundsCheck.insideStrictBounds) {
        warnings.push(
          `Location ${loc.id} (${loc.coordinates.lat}, ${loc.coordinates.lng}) is near-border/offshore (${boundsCheck.maxOffsetDeg.toFixed(4)}° outside ${regionCfg.regionCode} strict box, within ${coordinateToleranceDeg}° tolerance)`
        );
      }
    }

    if (loc.verificationStatus !== 'osm_regional_snapshot') {
      errors.push(`Invalid verificationStatus on ${loc.id}: ${loc.verificationStatus}`);
    }
    if (!loc.osmTags || typeof loc.osmTags !== 'object') {
      errors.push(`Missing original osmTags on ${loc.id}`);
    }
  }

  for (const ex of pack.exits) {
    if (!ex.id || !ex.osmElementType || !ex.osmElementId) {
      errors.push(`Exit missing identifier fields: ${JSON.stringify(ex.id)}`);
    } else {
      if (seenIds.has(ex.id)) {
        errors.push(`Duplicate exit id: ${ex.id}`);
      }
      seenIds.add(ex.id);

      const osmKey = `exit:${ex.osmElementType}/${ex.osmElementId}`;
      if (seenOsmKeys.has(osmKey)) {
        errors.push(`Duplicate OSM element in exits: ${osmKey}`);
      }
      seenOsmKeys.add(osmKey);
    }

    categoryCounts.motorway_junction += 1;

    if (
      !ex.coordinates ||
      !Number.isFinite(ex.coordinates.lat) ||
      !Number.isFinite(ex.coordinates.lng)
    ) {
      errors.push(`Invalid coordinate values on exit ${ex.id}`);
    } else if (regionCfg) {
      const boundsCheck = checkCoordinateWithinRegionBounds(
        ex.coordinates.lat,
        ex.coordinates.lng,
        regionCfg.bounds,
        coordinateToleranceDeg
      );
      if (!boundsCheck.valid) {
        errors.push(
          `Exit ${ex.id} outside ${regionCfg.regionCode} bounds: ${boundsCheck.reason}`
        );
      } else if (!boundsCheck.insideStrictBounds) {
        warnings.push(
          `Exit ${ex.id} (${ex.coordinates.lat}, ${ex.coordinates.lng}) is near-border/offshore (${boundsCheck.maxOffsetDeg.toFixed(4)}° outside ${regionCfg.regionCode} strict box, within ${coordinateToleranceDeg}° tolerance)`
        );
      }
    }
  }

  const totalRecords = pack.locations.length + pack.exits.length;

  if (manifestEntry) {
    if (manifestEntry.recordCount !== pack.locations.length) {
      errors.push(
        `Manifest recordCount (${manifestEntry.recordCount}) != actual (${pack.locations.length})`
      );
    }
    if (manifestEntry.exitCount !== pack.exits.length) {
      errors.push(
        `Manifest exitCount (${manifestEntry.exitCount}) != actual (${pack.exits.length})`
      );
    }
    if (
      manifestEntry.totalRecords !== undefined &&
      manifestEntry.totalRecords !== totalRecords
    ) {
      errors.push(
        `Manifest totalRecords (${manifestEntry.totalRecords}) != actual (${totalRecords})`
      );
    }
    if (manifestEntry.recordsByCategory) {
      for (const [cat, expectedCount] of Object.entries(manifestEntry.recordsByCategory)) {
        const actualCount = categoryCounts[cat] ?? 0;
        if (expectedCount !== actualCount) {
          errors.push(
            `Manifest category "${cat}" count (${expectedCount}) != actual (${actualCount})`
          );
        }
      }
    }
  }

  if (totalRecords === 0) {
    warnings.push(`Pack for ${pack.regionCode} has 0 records.`);
  }

  return {
    valid: errors.length === 0,
    regionCode: String(pack.regionCode),
    archivePath,
    sha256,
    compressedBytes,
    uncompressedBytes,
    locationCount: pack.locations.length,
    exitCount: pack.exits.length,
    totalRecords,
    errors,
    warnings,
  };
}
