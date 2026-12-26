import { useEffect, useMemo, useState } from 'react';
import {
  calibrateWindWithLiveStation,
  computeVerdict,
  findBestFlyableWindows,
  formatLocalIsoMinute,
  interpolateAtEpoch,
  type AltitudeAGL,
  type DailySun,
  type FlightVerdict,
  type FlyableWindow,
  type HourlyPoint,
} from '@/domain';
import { useSpotsStore } from '@/store/spots';
import { useActiveDrone } from './useDroneCatalog';
import { useForecast } from './useForecast';
import { useGnss } from './useGnss';
import { useKp } from './useKp';
import { useNearbyLocalStations } from './useLocalStation';
import { useNearbyMetars } from './useMetar';

function findClosestHourIndex(hourly: readonly HourlyPoint[], targetMs: number): number {
  if (hourly.length === 0) return -1;
  let bestIdx = 0;
  let bestDiff = Math.abs(hourly[0].epochMs - targetMs);
  for (let i = 1; i < hourly.length; i++) {
    const diff = Math.abs(hourly[i].epochMs - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function findSunForHour(
  daily: readonly DailySun[],
  hour: HourlyPoint | null
): DailySun | null {
  if (!hour) return null;
  const dateKey = hour.time.slice(0, 10);
  return daily.find((d) => d.date === dateKey) ?? null;
}

export function useFlightDashboard(altitude: AltitudeAGL, selectedEpochMs?: number) {
  const location = useSpotsStore((s) => s.activeLocation);
  const { spec, limits, displayName: droneName } = useActiveDrone();
  const forecastQuery = useForecast(location, 7);
  const kpQuery = useKp();
  const metarQuery = useNearbyMetars(location, 25);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => {
      const next = Date.now();
      setNowMs((prev) =>
        Math.floor(next / 60_000) !== Math.floor(prev / 60_000) ? next : prev
      );
    }, 5_000);
    return () => clearInterval(id);
  }, []);
  const targetMs = selectedEpochMs ?? nowMs;

  const liveNowHour = useMemo(() => {
    const hourly = forecastQuery.data?.hourly ?? [];
    const idx = findClosestHourIndex(hourly, nowMs);
    return idx >= 0 ? hourly[idx] : null;
  }, [forecastQuery.data?.hourly, nowMs]);

  const targetSun = useMemo(() => {
    const daily = forecastQuery.data?.daily ?? [];
    const dateKey = formatLocalIsoMinute(targetMs).slice(0, 10);
    return daily.find((d) => d.date === dateKey) ?? null;
  }, [forecastQuery.data?.daily, targetMs]);

  const currentHour = useMemo(() => {
    const hourly = forecastQuery.data?.hourly ?? [];
    if (hourly.length === 0) return null;
    const minutely15 = forecastQuery.data?.minutely15 ?? [];
    const interpolated = interpolateAtEpoch(targetMs, hourly, minutely15, targetSun);
    if (interpolated) return interpolated.point;
    const idx = findClosestHourIndex(hourly, targetMs);
    return idx >= 0 ? hourly[idx] : null;
  }, [forecastQuery.data?.hourly, forecastQuery.data?.minutely15, targetMs, targetSun]);

  const localStationQuery = useNearbyLocalStations(
    location,
    currentHour?.wind[10]?.speedKmh ?? null,
    6
  );

  const nearbyMetars = useMemo(
    () => metarQuery.data ?? [],
    [metarQuery.data]
  );
  const nearbyLocalStations = useMemo(
    () => localStationQuery.data ?? [],
    [localStationQuery.data]
  );
  const primaryMetar = nearbyMetars[0] ?? null;
  const primaryLocalStation = nearbyLocalStations[0] ?? null;

  const kpSamples = useMemo(
    () => kpQuery.data?.samples ?? [],
    [kpQuery.data?.samples]
  );

  const kpForEpoch = (epochMs: number): number | null => {
    if (kpSamples.length === 0) return null;
    let best = kpSamples[0];
    let bestDiff = Math.abs(best.epochMs - epochMs);
    for (let i = 1; i < kpSamples.length; i++) {
      const diff = Math.abs(kpSamples[i].epochMs - epochMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = kpSamples[i];
      }
    }
    // Only apply Kp if the NOAA sample is within 4.5 hours of that forecast hour
    return bestDiff <= 4.5 * 3_600_000 ? best.kp : null;
  };

  const currentKp = useMemo(() => {
    return kpForEpoch(targetMs) ?? kpQuery.data?.current?.kp ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kpSamples, kpQuery.data?.current?.kp, targetMs]);

  const gnss = useGnss(
    location,
    currentHour?.epochMs ?? targetMs,
    limits.constellations,
    currentKp
  );

  const currentSun = useMemo(
    () => findSunForHour(forecastQuery.data?.daily ?? [], currentHour),
    [forecastQuery.data?.daily, currentHour]
  );

  const deltaMinFromNow =
    selectedEpochMs == null ? 0 : (selectedEpochMs - nowMs) / 60_000;
  const isCurrentLiveHour =
    selectedEpochMs == null || Math.abs(deltaMinFromNow) <= 45;

  // Decaying nowcast weight: full live weight around now (<=10 min), smooth decay to 0 at +90 min
  const nowcastWeight =
    deltaMinFromNow < -45 || deltaMinFromNow >= 90
      ? 0
      : deltaMinFromNow <= 10
        ? 1
        : Math.max(0, Math.pow(1 - (deltaMinFromNow - 10) / 80, 1.15));

  // Propagate IDW-blended live ground stations & nearby METARs upward & forward (0..90 min nowcast)
  const calibratedCurrentHour = useMemo(() => {
    if (!currentHour || nowcastWeight <= 0.02) return currentHour;

    let windW = 0;
    let windSum = 0;
    let gustW = 0;
    let gustSum = 0;

    for (const st of nearbyLocalStations) {
      if (st.distanceKm > 20) continue;
      const trust = st.network === 'SYNOPTIC' ? 1.2 : 1.0;
      const w = trust / Math.pow(st.distanceKm + 2, 2);
      if (st.windKmh != null) {
        windW += w;
        windSum += w * st.windKmh;
      }
      if (st.gustKmh != null) {
        gustW += w;
        gustSum += w * st.gustKmh;
      }
    }

    for (const m of nearbyMetars) {
      if (m.distanceKm > 20) continue;
      const w = 1.25 / Math.pow(m.distanceKm + 2, 2);
      if (m.windKt != null) {
        windW += w;
        windSum += w * (m.windKt * 1.852);
      }
      if (m.gustKt != null) {
        gustW += w;
        gustSum += w * (m.gustKt * 1.852);
      }
    }

    const obsWind = windW > 0 ? windSum / windW : null;
    const obsGust = gustW > 0 ? gustSum / gustW : null;

    if (obsWind == null && obsGust == null) return currentHour;
    const wind = calibrateWindWithLiveStation(
      currentHour.wind,
      obsWind,
      obsGust,
      nowcastWeight
    );
    if (wind === currentHour.wind) return currentHour;
    return { ...currentHour, wind };
  }, [currentHour, nowcastWeight, nearbyLocalStations, nearbyMetars]);

  const verdict: FlightVerdict | null = useMemo(() => {
    if (!calibratedCurrentHour) return null;
    return computeVerdict({
      hour: calibratedCurrentHour,
      altitude,
      limits,
      elevationM: forecastQuery.data?.elevationM ?? location.elevationM ?? 0,
      kp: currentKp,
      gnss,
      sun: currentSun,
      liveObservation: isCurrentLiveHour ? primaryLocalStation : null,
    });
  }, [
    calibratedCurrentHour,
    altitude,
    limits,
    forecastQuery.data?.elevationM,
    location.elevationM,
    currentKp,
    gnss,
    currentSun,
    isCurrentLiveHour,
    primaryLocalStation,
  ]);

  // Independent of selectedEpochMs so tapping any day/hour never alters 7-day colors!
  const hourlyVerdicts: FlightVerdict[] = useMemo(() => {
    const hourly = forecastQuery.data?.hourly ?? [];
    const daily = forecastQuery.data?.daily ?? [];
    const elev = forecastQuery.data?.elevationM ?? location.elevationM ?? 0;

    return hourly.map((hour) => {
      let hourKp: number | null = null;
      if (kpSamples.length > 0) {
        let best = kpSamples[0];
        let bestDiff = Math.abs(best.epochMs - hour.epochMs);
        for (let i = 1; i < kpSamples.length; i++) {
          const diff = Math.abs(kpSamples[i].epochMs - hour.epochMs);
          if (diff < bestDiff) {
            bestDiff = diff;
            best = kpSamples[i];
          }
        }
        if (bestDiff <= 4.5 * 3_600_000) {
          hourKp = best.kp;
        }
      }

      return computeVerdict({
        hour,
        altitude,
        limits,
        elevationM: elev,
        kp: hourKp,
        gnss: null,
        sun: findSunForHour(daily, hour),
      });
    });
  }, [
    forecastQuery.data?.hourly,
    forecastQuery.data?.daily,
    forecastQuery.data?.elevationM,
    location.elevationM,
    altitude,
    limits,
    kpSamples,
  ]);

  const flyableWindows: FlyableWindow[] = useMemo(() => {
    const anchorMs = currentHour?.epochMs ?? nowMs;
    const upcoming = hourlyVerdicts.filter((v) => v.epochMs >= anchorMs);
    return findBestFlyableWindows(
      upcoming,
      3_600_000,
      forecastQuery.data?.hourly,
      limits
    );
  }, [hourlyVerdicts, currentHour?.epochMs, nowMs, forecastQuery.data?.hourly, limits]);

  const refetchAll = async () => {
    await Promise.allSettled([
      forecastQuery.refetch(),
      kpQuery.refetch(),
      metarQuery.refetch(),
      localStationQuery.refetch(),
    ]);
  };

  return {
    nowMs,
    liveNowEpochMs: liveNowHour?.epochMs ?? nowMs,
    location,
    spec,
    limits,
    droneName,
    forecast: forecastQuery.data ?? null,
    kp: kpQuery.data ?? null,
    currentKp,
    metar: primaryMetar,
    nearbyMetars,
    localStation: primaryLocalStation,
    nearbyLocalStations,
    gnss,
    currentHour: calibratedCurrentHour,
    currentSun,
    verdict,
    hourlyVerdicts,
    flyableWindows,
    isLoading: forecastQuery.isLoading,
    isRefetching:
      forecastQuery.isRefetching || kpQuery.isRefetching || metarQuery.isRefetching,
    error: forecastQuery.error,
    refetchAll,
  };
}
