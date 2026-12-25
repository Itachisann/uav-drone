import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchJson } from '@/api/http';
import {
  destinationPoint,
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

export interface SpatialWindSector {
  id: SectorId;
  label: string;
  /** Exact geographic coordinate sampled for this sector */
  coordinate: GeoPoint;
  /** True for the 4 primary cardinal perimeter sectors (N, E, S, W) */
  isCardinal: boolean;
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

/**
 * Fetches a 9-sector spatial wind field (Center + 8 compass points around the perimeter)
 * covering the entire green RF circle in a SINGLE Open-Meteo batch request, then scales
 * each sector to the selected flight altitude AGL using the center's vertical wind-shear ratio.
 */
export function useSpatialWindField(
  center: GeoPoint,
  radiusM: number,
  altitude: AltitudeAGL,
  centerWind10m: WindAtLevel | undefined,
  centerWindAtAlt: WindAtLevel | undefined,
  enabled = true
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
    }[]
  >({
    queryKey: ['spatial-wind-v2', latKey, lonKey, distKey],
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
        `&wind_speed_unit=kmh&timezone=auto`;

      const raw = await fetchJson<OpenMeteoBatchItem | OpenMeteoBatchItem[]>(
        url,
        { signal, timeoutMs: 8000 }
      );
      const list = Array.isArray(raw) ? raw : [raw];

      return SECTOR_SPECS.map((spec, idx) => {
        const cur = list[idx]?.current;
        const speed10m = Math.max(0, cur?.wind_speed_10m ?? 0);
        const gust10m = Math.max(speed10m, cur?.wind_gusts_10m ?? speed10m);
        const dir10m = ((cur?.wind_direction_10m ?? 0) % 360 + 360) % 360;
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

    // Vertical shear ratio from the center's multi-altitude wind model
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

    // Veering angle between 10m and selected altitude at center
    const dirShiftDeg =
      centerWind10m?.directionDeg != null && centerWindAtAlt?.directionDeg != null
        ? ((((centerWindAtAlt.directionDeg - centerWind10m.directionDeg) % 360) + 540) %
            360) -
          180
        : 0;

    const sectors: SpatialWindSector[] = rawSectors.map((s) => {
      if (s.id === 'center' && centerWindAtAlt?.speedKmh != null) {
        const speedKmh = Math.round(centerWindAtAlt.speedKmh * 10) / 10;
        const gustKmh = Math.max(
          speedKmh,
          Math.round((centerWindAtAlt.gustKmh ?? speedKmh) * 10) / 10
        );
        const directionDeg =
          centerWindAtAlt.directionDeg != null
            ? ((centerWindAtAlt.directionDeg % 360) + 360) % 360
            : (((s.dir10m + dirShiftDeg) % 360) + 360) % 360;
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
      const speedKmh = Math.round(s.speed10m * speedShearRatio * 10) / 10;
      const gustKmh = Math.max(
        speedKmh,
        Math.round(s.gust10m * gustShearRatio * 10) / 10
      );
      const directionDeg = (((s.dir10m + dirShiftDeg) % 360) + 360) % 360;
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

    let maxSpeedKmh = sectors[0].speedKmh;
    let minSpeedKmh = sectors[0].speedKmh;
    let maxGustKmh = sectors[0].gustKmh;
    let worstSector = sectors[0];

    const outerSectors = sectors.filter((s) => s.id !== 'center');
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
      if (s.id !== 'center') {
        if (
          fastestOuter &&
          (s.speedKmh > fastestOuter.speedKmh ||
            (s.speedKmh === fastestOuter.speedKmh && s.gustKmh > fastestOuter.gustKmh))
        ) {
          fastestOuter = s;
        }
        if (
          calmestOuter &&
          (s.speedKmh < calmestOuter.speedKmh ||
            (s.speedKmh === calmestOuter.speedKmh && s.gustKmh < calmestOuter.gustKmh))
        ) {
          calmestOuter = s;
        }
      }
    }

    const outerSpread =
      fastestOuter && calmestOuter
        ? fastestOuter.speedKmh - calmestOuter.speedKmh
        : 0;
    const hasDistinctExtremes =
      fastestOuter != null &&
      calmestOuter != null &&
      fastestOuter.id !== calmestOuter.id &&
      outerSpread >= 2;
    const fastestOuterId = hasDistinctExtremes ? fastestOuter.id : null;
    const calmestOuterId = hasDistinctExtremes ? calmestOuter.id : null;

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
  }, [query.data, radiusM, altitude, centerWind10m, centerWindAtAlt]);

  return {
    ...query,
    data,
  };
}
