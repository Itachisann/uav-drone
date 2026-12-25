import { destinationPoint } from './geo';
import type { DroneSpec, GeoPoint } from './types';

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface DroneRfSpec {
  /** Realistic maximum CE Line-of-Sight radio range in meters */
  maxRangeM: number;
  /** Short transmission link label (e.g. "O4 CE") */
  linkLabel: string;
}

/**
 * Estimates realistic European CE Line-of-Sight radio transmission range
 * for the selected DJI drone model.
 */
export function estimateDroneRfRangeM(spec: DroneSpec | null | undefined): DroneRfSpec {
  if (!spec) return { maxRangeM: 6000, linkLabel: 'O3 CE' };
  const id = spec.id.toLowerCase();
  const name = spec.name.toLowerCase();

  // DJI O4 (10 km CE)
  if (
    id.includes('mini-4-pro') ||
    id.includes('lito-1') ||
    id.includes('air-3') ||
    id.includes('avata-2') ||
    name.includes('mini 4 pro') ||
    name.includes('lito 1') ||
    name.includes('air 3') ||
    name.includes('avata 2')
  ) {
    return { maxRangeM: 10000, linkLabel: 'O4 CE' };
  }

  // DJI O3+ / O4 Enterprise / Flip (8 km CE)
  if (
    id.includes('mavic-3') ||
    id.includes('matrice-350') ||
    id.includes('flip') ||
    spec.series === 'MAVIC' ||
    spec.series === 'MATRICE' ||
    spec.series === 'FLIP'
  ) {
    return { maxRangeM: 8000, linkLabel: 'O3+ CE' };
  }

  // DJI O3 / O4 Lite / O2 (6 km CE)
  if (
    id.includes('mini-3') ||
    id.includes('mini-4k') ||
    id.includes('neo') ||
    spec.series === 'MINI' ||
    spec.series === 'NEO'
  ) {
    return { maxRangeM: 6000, linkLabel: id.includes('neo') ? 'O4 CE' : 'O2/O3 CE' };
  }

  return { maxRangeM: 6000, linkLabel: 'O3 CE' };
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
export const RF_RINGS_M = [300, 750, 1450, 2500] as const;

// 2.4 GHz wavelength (m) and effective Earth radius (k = 4/3 RF refractivity)
const RF_WAVELENGTH_M = 0.125;
const EFFECTIVE_EARTH_RADIUS_M = (4 / 3) * 6_371_000;
const OBSTACLE_BUFFER_M = 2.5;

/**
 * 60% 1st Fresnel zone clearance + Earth curvature bulge + low-obstacle buffer
 * at intermediate distance `d1` along a link of total length `totalD`.
 */
function rfClearanceMarginM(d1: number, totalD: number): number {
  const d2 = Math.max(0, totalD - d1);
  if (totalD <= 0 || d1 <= 0 || d2 <= 0) return OBSTACLE_BUFFER_M;
  const fresnel1 = Math.sqrt((RF_WAVELENGTH_M * d1 * d2) / totalD);
  const earthBulge = (d1 * d2) / (2 * EFFECTIVE_EARTH_RADIUS_M);
  return 0.6 * fresnel1 + earthBulge + OBSTACLE_BUFFER_M;
}

/**
 * Builds the 97-point radial DEM sampling grid (1 center + 24 rays x 4 rings)
 * so the entire 360° terrain viewshed fits in a SINGLE instant Open-Meteo request.
 */
export function buildRfSamplingGrid(
  center: GeoPoint,
  maxRangeM = 6000
): RfGridSpec {
  const scale = Math.max(0.4, Math.min(4.8, maxRangeM / 2500));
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
 * Computes a high-resolution terrain-aware 3D Line-of-Sight (LOS) radio coverage
 * polygon from sampled DEM elevations (meters MSL) along 72 azimuth rays.
 *
 * Accounts for:
 * - Pilot controller height (+1.6 m above takeoff terrain)
 * - True drone flight altitude AGL above takeoff point (down to 5 m)
 * - 60% 1st Fresnel zone clearance at 2.4 GHz + Earth curvature (k = 4/3)
 * - Exact linear interpolation where terrain or ridge shadow clips the RF ray
 */
export function computeTerrainRfPolygon(
  grid: RfGridSpec,
  elevationsM: readonly number[],
  flightAltitudeAglM: number
): RfCoveragePolygon {
  const centerElevM = elevationsM[0] ?? grid.center.elevationM ?? 0;
  const pilotMsl = centerElevM + 1.6;
  const droneMsl = centerElevM + Math.max(5, flightAltitudeAglM);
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
      const prevDist = k === 0 ? 50 : grid.ringsM[k - 1];
      const prevElev = k === 0 ? centerElevM : rayElevs[k - 1];

      // 1. Mountain / hill itself rises above the drone's flight altitude
      const terrainClearance = OBSTACLE_BUFFER_M + 2;
      if (elevK + terrainClearance > droneMsl) {
        const denom = Math.max(1, elevK - prevElev);
        const frac = Math.max(
          0,
          Math.min(1, (droneMsl - terrainClearance - prevElev) / denom)
        );
        maxReachM = Math.max(80, prevDist + (distK - prevDist) * frac);
        blocked = true;
        break;
      }

      // 2. Check intermediate ridge occlusion along straight RF line from pilot to drone at distK
      let worstClearanceM = Infinity;
      let blockingRidgeDist = prevDist;
      let blockingRidgeElev = prevElev;
      for (let j = 0; j < k; j++) {
        const distJ = grid.ringsM[j];
        const elevJ = rayElevs[j];
        const rayHeightAtJ =
          pilotMsl + (droneMsl - pilotMsl) * (distJ / distK);
        const margin = rfClearanceMarginM(distJ, distK);
        const clearance = rayHeightAtJ - (elevJ + margin);
        if (clearance < worstClearanceM) {
          worstClearanceM = clearance;
          blockingRidgeDist = distJ;
          blockingRidgeElev = elevJ + margin;
        }
      }

      if (worstClearanceM < 0) {
        // Solve exact distance where the ray skimming over the blocking ridge reaches droneMsl:
        // pilotMsl + (droneMsl - pilotMsl) * (dJ / d) = blockingRidgeElev
        const ridgeRise = blockingRidgeElev - pilotMsl;
        const droneRise = droneMsl - pilotMsl;
        if (ridgeRise > 0.1 && droneRise > 0.1) {
          const exactDist = (blockingRidgeDist * droneRise) / ridgeRise;
          maxReachM = Math.max(
            80,
            Math.min(distK, Math.max(prevDist, exactDist))
          );
        } else {
          maxReachM = Math.max(80, blockingRidgeDist);
        }
        blocked = true;
        break;
      }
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
  radiusM = 340
): WindStreamline[] {
  const flowBearing = (((windFromDeg + 180) % 360) + 360) % 360;
  const perpBearing = (flowBearing + 90) % 360;
  const backBearing = (flowBearing + 180) % 360;

  // Compact, crisp aviation-scale arrows (~150..240 m total length)
  const halfLenM = Math.max(
    75,
    Math.min(130, 75 + Math.min(windSpeedKmh, 45) * 1.2)
  );
  const headLenM = Math.max(24, halfLenM * 0.28);
  const offsets = [-0.68, -0.34, 0, 0.34, 0.68];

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

    const scale = idx === 2 ? 1.0 : idx === 1 || idx === 3 ? 0.88 : 0.72;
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

export interface RthEnvelope {
  polygon: LatLng[];
  upwindRangeM: number;
  downwindRangeM: number;
}

/**
 * Computes an asymmetrical safe Return-to-Home (RTH) range polygon based on
 * the drone's cruise speed, battery flight time, and wind vector.
 * Flying downwind requires extra headwind reserve on return, so the safe envelope
 * is naturally longer upwind and tighter downwind.
 */
export function computeRthPolygon(
  center: GeoPoint,
  windFromDeg: number,
  windSpeedKmh: number,
  maxHorizontalSpeedKmh = 55,
  maxFlightTimeMin = 30
): RthEnvelope {
  const flowBearing = (((windFromDeg + 180) % 360) + 360) % 360;
  // Realistic cruise speed (~68% of max sport speed) and 60% round-trip battery budget
  // (leaving 20% RTH safety reserve + 20% hovering/maneuvering margin)
  const vCruiseKmh = Math.max(20, maxHorizontalSpeedKmh * 0.68);
  const usableHours = (Math.max(10, maxFlightTimeMin) * 0.6) / 60;
  const maxVisualCapM = 15000;

  const polygon: LatLng[] = [];
  let upwindRangeM = 0;
  let downwindRangeM = 0;

  const steps = 36;
  for (let i = 0; i < steps; i++) {
    const bearing = i * (360 / steps);
    const relRad = ((bearing - flowBearing) * Math.PI) / 180;
    const windComponent = windSpeedKmh * Math.cos(relRad); // > 0 when flying downwind

    const vOut = Math.max(5, vCruiseKmh + windComponent);
    const vRet = Math.max(4, vCruiseKmh - windComponent);

    // Extra conservative safety penalty on return leg when flying downwind (gust margin)
    const retPenalty = windComponent > 0 ? 1.28 : 1.0;
    const oneWayKm = usableHours / (1 / vOut + retPenalty / vRet);
    const rangeM = Math.max(150, Math.min(maxVisualCapM, Math.round(oneWayKm * 1000)));

    const pt = destinationPoint(center, bearing, rangeM);
    polygon.push({ latitude: pt.latitude, longitude: pt.longitude });
  }

  // Exact upwind (into wind = windFromDeg) and downwind (= flowBearing) radii
  const vOutUp = Math.max(5, vCruiseKmh - windSpeedKmh);
  const vRetUp = Math.max(4, vCruiseKmh + windSpeedKmh);
  upwindRangeM = Math.max(
    150,
    Math.min(maxVisualCapM, Math.round((usableHours / (1 / vOutUp + 1 / vRetUp)) * 1000))
  );

  const vOutDown = Math.max(5, vCruiseKmh + windSpeedKmh);
  const vRetDown = Math.max(4, vCruiseKmh - windSpeedKmh);
  downwindRangeM = Math.max(
    150,
    Math.min(
      maxVisualCapM,
      Math.round((usableHours / (1 / vOutDown + 1.28 / vRetDown)) * 1000)
    )
  );

  return { polygon, upwindRangeM, downwindRangeM };
}
