import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchJson } from '@/api/http';
import {
  destinationPoint,
  estimateGustAtHeight,
  type AltitudeAGL,
  type GeoPoint,
  type HourlyPoint,
} from '@/domain';

type WindAtLevel = HourlyPoint['wind'][AltitudeAGL];

export type SectorId =
  | 'center'
  | 'north'
  | 'northeast'
  | 'east'
  | 'southeast'
  | 'south'
  | 'southwest'
  | 'west'
  | 'northwest';

export interface LiveStationWindInput {
  latitude: number;
  longitude: number;
  speedKmh: number;
  gustKmh?: number | null;
  directionDeg?: number | null;
  label?: string;
}

export interface SpatialWindSector {
  id: SectorId | `live-station-${number}`;
  label: string;
  /** Exact geographic coordinate sampled for this sector */
  coordinate: GeoPoint;
  /** True for the 4 primary cardinal perimeter sectors (N, E, S, W) */
  isCardinal: boolean;
  /** True for assimilated live anemometer/METAR station (affects streamlines, no duplicate mini-pin) */
  isVirtualStation?: boolean;
  /** Normalized X offset inside the green circle [-1..1] */
  offsetX: number;
  /** Normalized Y offset inside the green circle [-1..1] */
  offsetY: number;
  speedKmh: number;
  gustKmh: number;
  directionDeg: number;
}

export interface SpatialWindField {
  radiusM: number;
  sectors: readonly SpatialWindSector[];
  maxSpeedKmh: number;
  minSpeedKmh: number;
  maxGustKmh: number;
  worstSectorLabel: string;
  fastestOuterId: SectorId | null;
  calmestOuterId: SectorId | null;
  directionSpreadDeg: number;
  speedSpreadKmh: number;
  hasAnomaly: boolean;
  summary: string;
}

interface OpenMeteoBatchItem {
  current?: {
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    wind_gusts_10m?: number;
  };
  minutely_15?: {
    time?: string[];
    wind_speed_10m?: (number | null)[];
    wind_direction_10m?: (number | null)[];
    wind_gusts_10m?: (number | null)[];
  };
  hourly?: {
    time?: string[];
    wind_speed_80m?: (number | null)[];
    wind_direction_80m?: (number | null)[];
    wind_speed_120m?: (number | null)[];
    wind_direction_120m?: (number | null)[];
    wind_speed_180m?: (number | null)[];
    wind_direction_180m?: (number | null)[];
  };
}

interface SectorMinutelySample {
  epochMs: number;
  speed10m: number;
  gust10m: number;
  dir10m: number;
}

interface SectorHourlyAloftSample {
  epochMs: number;
  speed80m: number | null;
  dir80m: number | null;
  speed120m: number | null;
  dir120m: number | null;
  speed180m: number | null;
  dir180m: number | null;
}

const DIAG = 0.56 * Math.SQRT1_2;

const SECTOR_SPECS: readonly {
  id: SectorId;
  label: string;
  bearingDeg: number | null;
  isCardinal: boolean;
  offsetX: number;
  offsetY: number;
}[] = [
  { id: 'center', label: 'Centro', bearingDeg: null, isCardinal: false, offsetX: 0, offsetY: 0 },
  { id: 'north', label: 'Nord', bearingDeg: 0, isCardinal: true, offsetX: 0, offsetY: -0.56 },
  { id: 'northeast', label: 'Nord-Est', bearingDeg: 45, isCardinal: false, offsetX: DIAG, offsetY: -DIAG },
  { id: 'east', label: 'Est', bearingDeg: 90, isCardinal: true, offsetX: 0.56, offsetY: 0 },
  { id: 'southeast', label: 'Sud-Est', bearingDeg: 135, isCardinal: false, offsetX: DIAG, offsetY: DIAG },
  { id: 'south', label: 'Sud', bearingDeg: 180, isCardinal: true, offsetX: 0, offsetY: 0.56 },
  { id: 'southwest', label: 'Sud-Ovest', bearingDeg: 225, isCardinal: false, offsetX: -DIAG, offsetY: DIAG },
  { id: 'west', label: 'Ovest', bearingDeg: 270, isCardinal: true, offsetX: -0.56, offsetY: 0 },
  { id: 'northwest', label: 'Nord-Ovest', bearingDeg: 315, isCardinal: false, offsetX: -DIAG, offsetY: -DIAG },
];

function angularDiffDeg(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return diff;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  const delta = ((((b - a) % 360) + 540) % 360) - 180;
  return (((a + delta * t) % 360) + 360) % 360;
}

function sampleSectorAtOffset(
  base: { speed10m: number; gust10m: number; dir10m: number },
  timeline: readonly SectorMinutelySample[],
  offsetMin: number
): { speed10m: number; gust10m: number; dir10m: number } {
  if (offsetMin <= 0 || timeline.length === 0) return base;
  const targetMs = Date.now() + offsetMin * 60_000;
  if (targetMs <= timeline[0].epochMs) return timeline[0];
  const last = timeline[timeline.length - 1];
  if (targetMs >= last.epochMs) return last;

  for (let i = 0; i < timeline.length - 1; i++) {
    const a = timeline[i];
    const b = timeline[i + 1];
    if (targetMs >= a.epochMs && targetMs <= b.epochMs) {
      const span = Math.max(1, b.epochMs - a.epochMs);
      const t = (targetMs - a.epochMs) / span;
      const speed10m = a.speed10m + (b.speed10m - a.speed10m) * t;
      const gust10m = Math.max(
        speed10m,
        a.gust10m + (b.gust10m - a.gust10m) * t
      );
      const dir10m = lerpAngleDeg(a.dir10m, b.dir10m, t);
      return { speed10m, gust10m, dir10m };
    }
  }
  return base;
}

function pickAloftPair(
  sample: SectorHourlyAloftSample,
  altitude: Exclude<AltitudeAGL, 10>
): { speed: number | null; dir: number | null } {
  if (altitude === 80) return { speed: sample.speed80m, dir: sample.dir80m };
  if (altitude === 120) return { speed: sample.speed120m, dir: sample.dir120m };
  return { speed: sample.speed180m, dir: sample.dir180m };
}

function sampleAloftAtOffset(
  timeline: readonly SectorHourlyAloftSample[],
  altitude: AltitudeAGL,
  offsetMin: number
): { speed: number | null; dir: number | null } {
  if (altitude === 10 || timeline.length === 0) {
    return { speed: null, dir: null };
  }
  const targetMs = Date.now() + Math.max(0, offsetMin) * 60_000;
  if (targetMs <= timeline[0].epochMs) {
    return pickAloftPair(timeline[0], altitude);
  }
  const last = timeline[timeline.length - 1];
  if (targetMs >= last.epochMs) {
    return pickAloftPair(last, altitude);
  }

  for (let i = 0; i < timeline.length - 1; i++) {
    const a = timeline[i];
    const b = timeline[i + 1];
    if (targetMs >= a.epochMs && targetMs <= b.epochMs) {
      const pa = pickAloftPair(a, altitude);
      const pb = pickAloftPair(b, altitude);
      const span = Math.max(1, b.epochMs - a.epochMs);
      const t = (targetMs - a.epochMs) / span;
      const speed =
        pa.speed != null && pb.speed != null
          ? pa.speed + (pb.speed - pa.speed) * t
          : (pa.speed ?? pb.speed);
      const dir =
        pa.dir != null && pb.dir != null
          ? lerpAngleDeg(pa.dir, pb.dir, t)
          : (pa.dir ?? pb.dir);
      return { speed, dir };
    }
  }
  return pickAloftPair(timeline[0], altitude);
}

/**
 * Fetches a 9-sector spatial wind field (Center + 8 compass points around the perimeter)
 * with current + next 2 hours of 15-minute forecast in a SINGLE Open-Meteo batch request,
 * then interpolates to forecastOffsetMin (0..60) and scales to flight altitude AGL.
 */
export function useSpatialWindField(
  center: GeoPoint,
  radiusM: number,
  altitude: AltitudeAGL,
  centerWind10m: WindAtLevel | undefined,
  centerWindAtAlt: WindAtLevel | undefined,
  enabled = true,
  forecastOffsetMin = 0,
  liveStations?: readonly LiveStationWindInput[]
) {
  const latKey = center.latitude.toFixed(3);
  const lonKey = center.longitude.toFixed(3);
  const sampleDistM = Math.max(800, Math.round(radiusM * 0.62));
  const distKey = Math.round(sampleDistM / 500) * 500;

  const query = useQuery<
    readonly {
      id: SectorId;
      label: string;
      coordinate: GeoPoint;
      isCardinal: boolean;
      offsetX: number;
      offsetY: number;
      speed10m: number;
      gust10m: number;
      dir10m: number;
      minutely15: readonly SectorMinutelySample[];
      hourlyAloft: readonly SectorHourlyAloftSample[];
    }[]
  >({
    queryKey: ['spatial-wind-v4', latKey, lonKey, distKey],
    queryFn: async ({ signal }) => {
      const points = SECTOR_SPECS.map((s) =>
        s.bearingDeg == null
          ? center
          : destinationPoint(center, s.bearingDeg, sampleDistM)
      );

      const lats = points.map((p) => p.latitude.toFixed(4)).join(',');
      const lons = points.map((p) => p.longitude.toFixed(4)).join(',');

      const url =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${lats}&longitude=${lons}` +
        `&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
        `&minutely_15=wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
        `&forecast_minutely_15=8` +
        `&hourly=wind_speed_80m,wind_direction_80m,wind_speed_120m,wind_direction_120m,wind_speed_180m,wind_direction_180m` +
        `&forecast_hours=3` +
        `&wind_speed_unit=kmh&timezone=auto`;

      const raw = await fetchJson<OpenMeteoBatchItem | OpenMeteoBatchItem[]>(
        url,
        { signal, timeoutMs: 8000 }
      );
      const list = Array.isArray(raw) ? raw : [raw];

      return SECTOR_SPECS.map((spec, idx) => {
        const item = list[idx];
        const cur = item?.current;
        const speed10m = Math.max(0, cur?.wind_speed_10m ?? 0);
        const gust10m = Math.max(speed10m, cur?.wind_gusts_10m ?? speed10m);
        const dir10m = ((cur?.wind_direction_10m ?? 0) % 360 + 360) % 360;

        const m15 = item?.minutely_15;
        const times = m15?.time ?? [];
        const minutely15: SectorMinutelySample[] = [];
        for (let k = 0; k < times.length; k++) {
          const epochMs = Date.parse(times[k]);
          if (!Number.isFinite(epochMs)) continue;
          const s = Math.max(0, m15?.wind_speed_10m?.[k] ?? speed10m);
          const g = Math.max(s, m15?.wind_gusts_10m?.[k] ?? s);
          const d = (((m15?.wind_direction_10m?.[k] ?? dir10m) % 360) + 360) % 360;
          minutely15.push({ epochMs, speed10m: s, gust10m: g, dir10m: d });
        }

        const hr = item?.hourly;
        const hTimes = hr?.time ?? [];
        const hourlyAloft: SectorHourlyAloftSample[] = [];
        const normAngle = (v: number | null | undefined): number | null =>
          v != null && Number.isFinite(v) ? ((v % 360) + 360) % 360 : null;
        const normSpd = (v: number | null | undefined): number | null =>
          v != null && Number.isFinite(v) ? Math.max(0, v) : null;

        for (let k = 0; k < hTimes.length; k++) {
          const epochMs = Date.parse(hTimes[k]);
          if (!Number.isFinite(epochMs)) continue;
          hourlyAloft.push({
            epochMs,
            speed80m: normSpd(hr?.wind_speed_80m?.[k]),
            dir80m: normAngle(hr?.wind_direction_80m?.[k]),
            speed120m: normSpd(hr?.wind_speed_120m?.[k]),
            dir120m: normAngle(hr?.wind_direction_120m?.[k]),
            speed180m: normSpd(hr?.wind_speed_180m?.[k]),
            dir180m: normAngle(hr?.wind_direction_180m?.[k]),
          });
        }

        return {
          id: spec.id,
          label: spec.label,
          coordinate: points[idx],
          isCardinal: spec.isCardinal,
          offsetX: spec.offsetX,
          offsetY: spec.offsetY,
          speed10m,
          gust10m,
          dir10m,
          minutely15,
          hourlyAloft,
        };
      });
    },
    enabled,
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    retry: 1,
  });

  const data = useMemo<SpatialWindField | undefined>(() => {
    const rawSectors = query.data;
    if (!rawSectors || rawSectors.length === 0) return undefined;

    // Fallback vertical shear ratio from center's multi-altitude wind model
    const base10 = Math.max(1, centerWind10m?.speedKmh ?? rawSectors[0].speed10m ?? 1);
    const speedShearRatio =
      centerWindAtAlt?.speedKmh != null
        ? Math.max(0.7, Math.min(2.6, centerWindAtAlt.speedKmh / base10))
        : 1;

    const baseGust10 = Math.max(
      1,
      centerWind10m?.gustKmh ?? rawSectors[0].gust10m ?? 1
    );
    const gustShearRatio =
      centerWindAtAlt?.gustKmh != null
        ? Math.max(0.7, Math.min(2.2, centerWindAtAlt.gustKmh / baseGust10))
        : speedShearRatio;

    // Fallback veering angle between 10m and selected altitude at center
    const dirShiftDeg =
      centerWind10m?.directionDeg != null && centerWindAtAlt?.directionDeg != null
        ? ((((centerWindAtAlt.directionDeg - centerWind10m.directionDeg) % 360) + 540) %
            360) -
          180
        : 0;

    const sectors: SpatialWindSector[] = rawSectors.map((s) => {
      const sampled = sampleSectorAtOffset(s, s.minutely15, forecastOffsetMin);
      if (s.id === 'center' && centerWindAtAlt?.speedKmh != null) {
        const speedKmh = Math.round(centerWindAtAlt.speedKmh * 10) / 10;
        const gustKmh = Math.max(
          speedKmh,
          Math.round((centerWindAtAlt.gustKmh ?? speedKmh) * 10) / 10
        );
        const directionDeg =
          centerWindAtAlt.directionDeg != null
            ? ((centerWindAtAlt.directionDeg % 360) + 360) % 360
            : (((sampled.dir10m + dirShiftDeg) % 360) + 360) % 360;
        return {
          id: s.id,
          label: s.label,
          coordinate: s.coordinate,
          isCardinal: s.isCardinal,
          offsetX: s.offsetX,
          offsetY: s.offsetY,
          speedKmh,
          gustKmh,
          directionDeg,
        };
      }

      if (altitude === 10) {
        const speedKmh = Math.round(sampled.speed10m * 10) / 10;
        const gustKmh = Math.max(speedKmh, Math.round(sampled.gust10m * 10) / 10);
        return {
          id: s.id,
          label: s.label,
          coordinate: s.coordinate,
          isCardinal: s.isCardinal,
          offsetX: s.offsetX,
          offsetY: s.offsetY,
          speedKmh,
          gustKmh,
          directionDeg: Math.round(sampled.dir10m),
        };
      }

      // Use this sector's OWN real model aloft wind & direction at 80m / 120m / 180m AGL
      const aloft = sampleAloftAtOffset(s.hourlyAloft, altitude, forecastOffsetMin);
      const rawSpeedAtAlt =
        aloft.speed != null ? aloft.speed : sampled.speed10m * speedShearRatio;
      const gustEst = estimateGustAtHeight({
        wind10: sampled.speed10m,
        gust10: sampled.gust10m,
        windZ: rawSpeedAtAlt,
        z: altitude,
        z0: 0.1,
      });
      const speedKmh = Math.round(gustEst.windZ * 10) / 10;
      const gustKmh = Math.max(speedKmh, Math.round(gustEst.gustZ * 10) / 10);
      const directionDeg =
        aloft.dir != null
          ? Math.round(aloft.dir)
          : Math.round((((sampled.dir10m + dirShiftDeg) % 360) + 360) % 360);
      return {
        id: s.id,
        label: s.label,
        coordinate: s.coordinate,
        isCardinal: s.isCardinal,
        offsetX: s.offsetX,
        offsetY: s.offsetY,
        speedKmh,
        gustKmh,
        directionDeg,
      };
    });

    // Assimilate all nearby live anemometers & METARs directly into the 2D wind field
    // so streamlines accelerate/decelerate and curve around every real station reading
    // (with smooth decaying nowcast weight over 0..90 min).
    const stationNowcastWeight =
      forecastOffsetMin <= 5
        ? 1
        : forecastOffsetMin >= 90
          ? 0
          : Math.max(0, Math.pow(1 - (forecastOffsetMin - 5) / 85, 1.15));

    if (
      liveStations &&
      liveStations.length > 0 &&
      radiusM > 0 &&
      stationNowcastWeight > 0.05
    ) {
      const cosLat = Math.max(
        0.1,
        Math.cos((center.latitude * Math.PI) / 180)
      );
      const modelSectors = sectors.slice();

      for (let i = 0; i < liveStations.length; i++) {
        const liveStation = liveStations[i];
        if (!Number.isFinite(liveStation.speedKmh)) continue;

        const dxM = (liveStation.longitude - center.longitude) * 111_320 * cosLat;
        const dyM = -(liveStation.latitude - center.latitude) * 111_320;
        const offsetX = dxM / radiusM;
        const offsetY = dyM / radiusM;
        const normDist = Math.hypot(offsetX, offsetY);

        if (normDist > 1.35) continue;

        // Find closest Open-Meteo model sector to blend smoothly as forecastOffsetMin increases
        let nearest = modelSectors[0];
        let bestD2 = Infinity;
        for (const s of modelSectors) {
          const d2 = (s.offsetX - offsetX) ** 2 + (s.offsetY - offsetY) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            nearest = s;
          }
        }

        const liveSpeedAtAlt = Math.max(0, liveStation.speedKmh * speedShearRatio);
        const liveGustBase = Math.max(
          liveStation.speedKmh,
          liveStation.gustKmh ?? liveStation.speedKmh
        );
        const liveGustAtAlt = Math.max(
          liveSpeedAtAlt,
          liveGustBase * gustShearRatio
        );

        const blendedSpeed =
          nearest.speedKmh +
          (liveSpeedAtAlt - nearest.speedKmh) * stationNowcastWeight;
        const blendedGust = Math.max(
          blendedSpeed,
          nearest.gustKmh +
            (liveGustAtAlt - nearest.gustKmh) * stationNowcastWeight
        );

        let blendedDir = nearest.directionDeg;
        if (liveStation.directionDeg != null) {
          const liveDirAtAlt =
            (((liveStation.directionDeg + dirShiftDeg) % 360) + 360) % 360;
          const dDeg =
            ((((liveDirAtAlt - nearest.directionDeg) % 360) + 540) % 360) - 180;
          blendedDir =
            (((nearest.directionDeg + dDeg * stationNowcastWeight) % 360) +
              360) %
            360;
        }

        sectors.push({
          id: `live-station-${i}`,
          label: liveStation.label ?? 'Stazione live',
          coordinate: {
            latitude: liveStation.latitude,
            longitude: liveStation.longitude,
          },
          isCardinal: false,
          isVirtualStation: true,
          offsetX,
          offsetY,
          speedKmh: Math.round(blendedSpeed * 10) / 10,
          gustKmh: Math.round(blendedGust * 10) / 10,
          directionDeg: Math.round(blendedDir),
        });
      }
    }

    let maxSpeedKmh = sectors[0].speedKmh;
    let minSpeedKmh = sectors[0].speedKmh;
    let maxGustKmh = sectors[0].gustKmh;
    let worstSector = sectors[0];

    const outerSectors = sectors.filter(
      (s): s is SpatialWindSector & { id: SectorId } =>
        s.id !== 'center' && !s.isVirtualStation
    );
    let fastestOuter = outerSectors[0] ?? null;
    let calmestOuter = outerSectors[0] ?? null;

    for (const s of sectors) {
      if (s.speedKmh > maxSpeedKmh) maxSpeedKmh = s.speedKmh;
      if (s.speedKmh < minSpeedKmh) minSpeedKmh = s.speedKmh;
      if (s.gustKmh > maxGustKmh) {
        maxGustKmh = s.gustKmh;
        worstSector = s;
      } else if (s.gustKmh === maxGustKmh && s.speedKmh > worstSector.speedKmh) {
        worstSector = s;
      }
      if (s.id !== 'center' && !s.isVirtualStation) {
        if (
          fastestOuter &&
          (s.speedKmh > fastestOuter.speedKmh ||
            (s.speedKmh === fastestOuter.speedKmh && s.gustKmh > fastestOuter.gustKmh))
        ) {
          fastestOuter = s as SpatialWindSector & { id: SectorId };
        }
        if (
          calmestOuter &&
          (s.speedKmh < calmestOuter.speedKmh ||
            (s.speedKmh === calmestOuter.speedKmh && s.gustKmh < calmestOuter.gustKmh))
        ) {
          calmestOuter = s as SpatialWindSector & { id: SectorId };
        }
      }
    }

    const centerSpeed = sectors[0].speedKmh;
    const globalSpread = maxSpeedKmh - minSpeedKmh;
    const fastestOuterId =
      fastestOuter != null &&
      globalSpread >= 2 &&
      Math.round(fastestOuter.speedKmh) > Math.round(centerSpeed)
        ? fastestOuter.id
        : null;
    const calmestOuterId =
      calmestOuter != null &&
      globalSpread >= 2 &&
      Math.round(calmestOuter.speedKmh) < Math.round(centerSpeed) &&
      calmestOuter.id !== fastestOuterId
        ? calmestOuter.id
        : null;

    let directionSpreadDeg = 0;
    for (let i = 0; i < sectors.length; i++) {
      for (let j = i + 1; j < sectors.length; j++) {
        const diff = angularDiffDeg(
          sectors[i].directionDeg,
          sectors[j].directionDeg
        );
        if (diff > directionSpreadDeg) directionSpreadDeg = diff;
      }
    }
    directionSpreadDeg = Math.round(directionSpreadDeg);
    const speedSpreadKmh = Math.round((maxSpeedKmh - minSpeedKmh) * 10) / 10;

    const hasAnomaly =
      speedSpreadKmh >= 7 || directionSpreadDeg >= 45 || maxGustKmh >= 28;

    let summary: string;
    if (speedSpreadKmh >= 7) {
      summary = `Più forte a ${worstSector.label} (Δ ${Math.round(speedSpreadKmh)} km/h)`;
    } else if (directionSpreadDeg >= 45 && maxSpeedKmh >= 8) {
      summary = `Vento variabile (${directionSpreadDeg}° sul cerchio)`;
    } else {
      summary = `Uniforme su 360° (${altitude} m)`;
    }

    return {
      radiusM,
      sectors,
      maxSpeedKmh,
      minSpeedKmh,
      maxGustKmh,
      worstSectorLabel: worstSector.label,
      fastestOuterId,
      calmestOuterId,
      directionSpreadDeg,
      speedSpreadKmh,
      hasAnomaly,
      summary,
    };
  }, [
    query.data,
    center.latitude,
    center.longitude,
    radiusM,
    altitude,
    centerWind10m,
    centerWindAtAlt,
    forecastOffsetMin,
    liveStations,
  ]);

  return {
    ...query,
    data,
  };
}
