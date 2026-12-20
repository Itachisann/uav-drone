import { destinationPoint } from './geo';
import type { GeoPoint } from './types';

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface RfGridSpec {
  center: GeoPoint;
  azimuthsDeg: number[];
  ringsM: number[];
  /** Flat list of coordinates: [center, ...ray0_rings, ...ray1_rings, ...] */
  samplePoints: LatLng[];
}

export interface RfCoveragePolygon {
  polygon: LatLng[];
  minRangeM: number;
  maxRangeM: number;
  avgRangeM: number;
  centerElevationM: number;
  blockedDirectionsCount: number;
}

export const RF_AZIMUTH_COUNT = 24; // every 15 degrees
export const RF_RINGS_M = [450, 950, 1650, 2500] as const;

/**
 * Builds the 97-point radial DEM sampling grid (1 center + 24 rays x 4 rings)
 * so the entire 360° terrain viewshed fits in a SINGLE Open-Meteo Elevation request.
 */
export function buildRfSamplingGrid(
  center: GeoPoint,
  maxRangeM = 2500
): RfGridSpec {
  const scale = Math.max(0.4, Math.min(2.0, maxRangeM / 2500));
  const ringsM = RF_RINGS_M.map((r) => Math.round(r * scale));
  const azimuthsDeg = Array.from(
    { length: RF_AZIMUTH_COUNT },
    (_, i) => i * (360 / RF_AZIMUTH_COUNT)
  );

  const samplePoints: LatLng[] = [
    { latitude: center.latitude, longitude: center.longitude },
  ];

  for (const az of azimuthsDeg) {
    for (const distM of ringsM) {
      const pt = destinationPoint(center, az, distM);
      samplePoints.push({ latitude: pt.latitude, longitude: pt.longitude });
    }
  }

  return { center, azimuthsDeg, ringsM, samplePoints };
}

/**
 * Computes a terrain-aware 3D Line-of-Sight (LOS) radio coverage polygon from
 * sampled DEM elevations (meters MSL) along each azimuth ray.
 *
 * Accounts for:
 * - Pilot controller height (+1.6 m above takeoff terrain)
 * - Drone flight altitude AGL above takeoff point
 * - Intermediate hill/ridge occlusion + 1st Fresnel zone clearance margin (~8 m at 2.4/5.8 GHz)
 * - Rising mountains exceeding the drone's flight altitude
 */
export function computeTerrainRfPolygon(
  grid: RfGridSpec,
  elevationsM: readonly number[],
  flightAltitudeAglM: number
): RfCoveragePolygon {
  const centerElevM = elevationsM[0] ?? grid.center.elevationM ?? 0;
  const pilotMsl = centerElevM + 1.6;
  const droneMsl = centerElevM + Math.max(20, flightAltitudeAglM);
  const fresnelMarginM = 8;
  const ringCount = grid.ringsM.length;

  const polygon: LatLng[] = [];
  let minRangeM = Infinity;
  let maxRangeM = 0;
  let sumRangeM = 0;
  let blockedDirectionsCount = 0;

  for (let r = 0; r < grid.azimuthsDeg.length; r++) {
    const az = grid.azimuthsDeg[r];
    const baseIdx = 1 + r * ringCount;
    const rayElevs = grid.ringsM.map(
      (_, k) => elevationsM[baseIdx + k] ?? centerElevM
    );

    let maxReachM = grid.ringsM[ringCount - 1];
    let blocked = false;

    for (let k = 0; k < ringCount; k++) {
      const distK = grid.ringsM[k];
      const elevK = rayElevs[k];

      // 1. Mountain / hill itself rises above the drone's flight altitude
      if (elevK + fresnelMarginM > droneMsl) {
        const prevDist = k === 0 ? 120 : grid.ringsM[k - 1];
        const prevElev = k === 0 ? centerElevM : rayElevs[k - 1];
        const denom = Math.max(1, elevK - prevElev);
        const frac = Math.max(
          0,
          Math.min(1, (droneMsl - fresnelMarginM - prevElev) / denom)
        );
        maxReachM = Math.max(180, prevDist + (distK - prevDist) * frac);
        blocked = true;
        break;
      }

      // 2. Check intermediate ridge occlusion along straight RF line from pilot to drone at distK
      let occluded = false;
      for (let j = 0; j < k; j++) {
        const distJ = grid.ringsM[j];
        const elevJ = rayElevs[j];
        const rayHeightAtJ =
          pilotMsl + (droneMsl - pilotMsl) * (distJ / distK);
        if (elevJ + fresnelMarginM > rayHeightAtJ) {
          // Signal blocked behind ridge j
          maxReachM = Math.max(200, distJ * 1.08);
          occluded = true;
          blocked = true;
          break;
        }
      }
      if (occluded) break;
    }

    if (blocked) blockedDirectionsCount++;
    if (maxReachM < minRangeM) minRangeM = maxReachM;
    if (maxReachM > maxRangeM) maxRangeM = maxReachM;
    sumRangeM += maxReachM;

    const pt = destinationPoint(grid.center, az, maxReachM);
    polygon.push({ latitude: pt.latitude, longitude: pt.longitude });
  }

  return {
    polygon,
    minRangeM: Math.round(minRangeM === Infinity ? 0 : minRangeM),
    maxRangeM: Math.round(maxRangeM),
    avgRangeM: Math.round(sumRangeM / Math.max(1, grid.azimuthsDeg.length)),
    centerElevationM: Math.round(centerElevM),
    blockedDirectionsCount,
  };
}

export interface WindStreamline {
  id: string;
  shaft: [LatLng, LatLng];
  headLeft: [LatLng, LatLng];
  headRight: [LatLng, LatLng];
}

/**
 * Generates 5 parallel directional wind streamlines across the flight area
 * pointing downwind (windFromDeg + 180°), scaled visually by wind speed.
 */
export function buildWindStreamlines(
  center: GeoPoint,
  windFromDeg: number,
  windSpeedKmh: number,
  radiusM = 650
): WindStreamline[] {
  const flowBearing = (((windFromDeg + 180) % 360) + 360) % 360;
  const perpBearing = (flowBearing + 90) % 360;
  const backBearing = (flowBearing + 180) % 360;

  // Streamline length scales gently with wind speed
  const halfLenM = Math.max(
    180,
    Math.min(radiusM * 0.82, radiusM * (0.38 + Math.min(windSpeedKmh, 45) / 80))
  );
  const headLenM = Math.max(55, halfLenM * 0.24);
  const offsets = [-0.62, -0.31, 0, 0.31, 0.62];

  return offsets.map((frac, idx) => {
    const lateralDist = Math.abs(frac) * radiusM;
    const mid =
      lateralDist < 1
        ? center
        : destinationPoint(
            center,
            frac >= 0 ? perpBearing : (perpBearing + 180) % 360,
            lateralDist
          );

    // Outer lines slightly shorter to fit cleanly inside the circular zone
    const scale = idx === 2 ? 1.0 : idx === 1 || idx === 3 ? 0.85 : 0.65;
    const len = halfLenM * scale;

    const start = destinationPoint(mid, backBearing, len);
    const end = destinationPoint(mid, flowBearing, len);
    const wingLeft = destinationPoint(end, (flowBearing + 148) % 360, headLenM);
    const wingRight = destinationPoint(end, (flowBearing + 212) % 360, headLenM);

    return {
      id: `ws-${idx}`,
      shaft: [
        { latitude: start.latitude, longitude: start.longitude },
        { latitude: end.latitude, longitude: end.longitude },
      ],
      headLeft: [
        { latitude: end.latitude, longitude: end.longitude },
        { latitude: wingLeft.latitude, longitude: wingLeft.longitude },
      ],
      headRight: [
        { latitude: end.latitude, longitude: end.longitude },
        { latitude: wingRight.latitude, longitude: wingRight.longitude },
      ],
    };
  });
}
