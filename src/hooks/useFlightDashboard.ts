import { useEffect, useMemo, useState } from 'react';
import {
  computeVerdict,
  findFlyableWindows,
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
import { useLocalStation } from './useLocalStation';
import { useMetar } from './useMetar';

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
  const metarQuery = useMetar(location);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const targetMs = selectedEpochMs ?? nowMs;

  const liveNowHour = useMemo(() => {
    const hourly = forecastQuery.data?.hourly ?? [];
    const idx = findClosestHourIndex(hourly, nowMs);
    return idx >= 0 ? hourly[idx] : null;
  }, [forecastQuery.data?.hourly, nowMs]);

  const currentHour = useMemo(() => {
    const hourly = forecastQuery.data?.hourly ?? [];
    const idx = findClosestHourIndex(hourly, targetMs);
    return idx >= 0 ? hourly[idx] : null;
  }, [forecastQuery.data?.hourly, targetMs]);

  const localStationQuery = useLocalStation(
    location,
    currentHour?.wind[10]?.speedKmh ?? null
  );

  const currentKp = useMemo(() => {
    const samples = kpQuery.data?.samples ?? [];
    if (samples.length === 0) return kpQuery.data?.current?.kp ?? null;
    // Find nearest 3-hour Kp sample for targetMs
    let best = samples[0];
    let bestDiff = Math.abs(best.epochMs - targetMs);
    for (let i = 1; i < samples.length; i++) {
      const diff = Math.abs(samples[i].epochMs - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = samples[i];
      }
    }
    return best.kp;
  }, [kpQuery.data, targetMs]);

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

  const isCurrentLiveHour =
    selectedEpochMs == null || Math.abs(selectedEpochMs - nowMs) <= 45 * 60 * 1000;

  const verdict: FlightVerdict | null = useMemo(() => {
    if (!currentHour) return null;
    return computeVerdict({
      hour: currentHour,
      altitude,
      limits,
      elevationM: forecastQuery.data?.elevationM ?? location.elevationM ?? 0,
      kp: currentKp,
      gnss,
      sun: currentSun,
      liveObservation: isCurrentLiveHour ? localStationQuery.data ?? null : null,
    });
  }, [
    currentHour,
    altitude,
    limits,
    forecastQuery.data?.elevationM,
    location.elevationM,
    currentKp,
    gnss,
    currentSun,
    isCurrentLiveHour,
    localStationQuery.data,
  ]);

  const hourlyVerdicts: FlightVerdict[] = useMemo(() => {
    const hourly = forecastQuery.data?.hourly ?? [];
    const daily = forecastQuery.data?.daily ?? [];
    const elev = forecastQuery.data?.elevationM ?? location.elevationM ?? 0;

    return hourly.map((hour) =>
      computeVerdict({
        hour,
        altitude,
        limits,
        elevationM: elev,
        kp: currentKp,
        gnss,
        sun: findSunForHour(daily, hour),
      })
    );
  }, [
    forecastQuery.data?.hourly,
    forecastQuery.data?.daily,
    forecastQuery.data?.elevationM,
    location.elevationM,
    altitude,
    limits,
    currentKp,
    gnss,
  ]);

  const flyableWindows: FlyableWindow[] = useMemo(() => {
    const anchorMs = currentHour?.epochMs ?? nowMs;
    const upcoming = hourlyVerdicts.filter((v) => v.epochMs >= anchorMs);
    return findFlyableWindows(upcoming, 3_600_000, forecastQuery.data?.hourly);
  }, [hourlyVerdicts, currentHour?.epochMs, nowMs, forecastQuery.data?.hourly]);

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
    metar: metarQuery.data ?? null,
    localStation: localStationQuery.data ?? null,
    gnss,
    currentHour,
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
