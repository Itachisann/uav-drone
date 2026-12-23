import { assessIcingAndCondensation } from './icing';
import { dewPointSpreadC, isSevereWeatherCode, wmoDescriptionIt } from './meteo';
import type {
  AltitudeAGL,
  CheckResult,
  DailySun,
  FlightLimits,
  FlightStatus,
  FlightVerdict,
  FlyableWindow,
  GnssEstimate,
  HourlyPoint,
  LocalStationObservation,
} from './types';

const STATUS_RANK: Record<FlightStatus, number> = {
  GO: 0,
  CAUTION: 1,
  NO_GO: 2,
};

function gradeMax(value: number, limit: number, ratio: number): FlightStatus {
  if (value >= limit) return 'NO_GO';
  if (value >= limit * ratio) return 'CAUTION';
  return 'GO';
}

function gradeMin(value: number, limit: number, ratio: number): FlightStatus {
  if (value <= limit) return 'NO_GO';
  if (value <= limit / ratio) return 'CAUTION';
  return 'GO';
}

function maxHeadroom(value: number, limit: number): number {
  if (limit <= 0) return value <= 0 ? 1 : -1;
  return (limit - value) / limit;
}

function minHeadroom(value: number, limit: number): number {
  if (limit <= 0) return value >= 0 ? 1 : -1;
  return (value - limit) / limit;
}

export interface VerdictContext {
  hour: HourlyPoint;
  altitude: AltitudeAGL;
  limits: FlightLimits;
  elevationM?: number;
  kp?: number | null;
  gnss?: GnssEstimate | null;
  sun?: DailySun | null;
  liveObservation?: LocalStationObservation | null;
}

export function computeVerdict(ctx: VerdictContext): FlightVerdict {
  const {
    hour,
    altitude,
    limits,
    elevationM = 0,
    kp = null,
    gnss = null,
    sun = null,
    liveObservation = null,
  } = ctx;
  const ratio = limits.cautionRatio;
  const checks: CheckResult[] = [];
  const windLevel = hour.wind[altitude];

  // 1. Mean wind at selected altitude
  if (windLevel?.speedKmh != null) {
    const v = windLevel.speedKmh;
    const status = gradeMax(v, limits.maxWindKmh, ratio);
    checks.push({
      key: 'wind',
      status,
      value: v,
      limit: limits.maxWindKmh,
      headroom: maxHeadroom(v, limits.maxWindKmh),
      message: `Vento ${Math.round(v)} km/h a ${altitude} m (limite ${limits.maxWindKmh} km/h)`,
    });
  }

  // 2. Gust at selected altitude
  if (windLevel?.gustKmh != null) {
    const v = windLevel.gustKmh;
    const status = gradeMax(v, limits.maxGustKmh, ratio);
    checks.push({
      key: 'gust',
      status,
      value: v,
      limit: limits.maxGustKmh,
      headroom: maxHeadroom(v, limits.maxGustKmh),
      message: `Raffiche ${Math.round(v)} km/h a ${altitude} m (limite ${limits.maxGustKmh} km/h)`,
    });
  }

  // 3. Severe weather (storm, snow, freezing rain)
  if (isSevereWeatherCode(hour.weatherCode)) {
    checks.push({
      key: 'storm',
      status: 'NO_GO',
      value: hour.weatherCode,
      limit: null,
      headroom: -1,
      message: `Condizioni avverse: ${wmoDescriptionIt(hour.weatherCode)}`,
    });
  }

  // 4. Precipitation probability
  if (hour.precipitationProbabilityPct != null) {
    const v = hour.precipitationProbabilityPct;
    const status = gradeMax(v, limits.maxPrecipProbabilityPct, ratio);
    checks.push({
      key: 'precipProb',
      status,
      value: v,
      limit: limits.maxPrecipProbabilityPct,
      headroom: maxHeadroom(v, limits.maxPrecipProbabilityPct),
      message: `Probabilità pioggia ${Math.round(v)}% (limite ${limits.maxPrecipProbabilityPct}%)`,
    });
  }

  // 5. Precipitation volume (mm)
  if (hour.precipitationMm != null) {
    const v = hour.precipitationMm;
    const status =
      v >= limits.maxPrecipMm
        ? 'NO_GO'
        : v > 0
          ? 'CAUTION'
          : 'GO';
    checks.push({
      key: 'precipMm',
      status,
      value: v,
      limit: limits.maxPrecipMm,
      headroom: maxHeadroom(v, limits.maxPrecipMm),
      message: `Precipitazioni ${v.toFixed(1)} mm/h (limite ${limits.maxPrecipMm} mm/h)`,
    });
  }

  // 6. Geomagnetic Kp index
  if (kp != null) {
    const status: FlightStatus =
      kp >= limits.maxKp
        ? 'NO_GO'
        : kp >= Math.max(0, limits.maxKp - 1)
          ? 'CAUTION'
          : 'GO';
    checks.push({
      key: 'kp',
      status,
      value: kp,
      limit: limits.maxKp,
      headroom: maxHeadroom(kp, limits.maxKp),
      message: `Indice Kp ${kp.toFixed(1)} (limite ${limits.maxKp})`,
    });
  }

  // 7. Visibility (VLOS)
  if (hour.visibilityM != null) {
    const v = hour.visibilityM;
    const status = gradeMin(v, limits.minVisibilityM, ratio);
    checks.push({
      key: 'visibility',
      status,
      value: v,
      limit: limits.minVisibilityM,
      headroom: minHeadroom(v, limits.minVisibilityM),
      message: `Visibilità ${(v / 1000).toFixed(1)} km (min ${(limits.minVisibilityM / 1000).toFixed(1)} km)`,
    });
  }

  // 8. Cloud base vs flight altitude + safety margin (e.g. 80m -> 250m min)
  if (hour.cloudBaseM != null) {
    const requiredBase = altitude + limits.minCloudBaseMarginM;
    const v = Math.round(hour.cloudBaseM);
    const status = gradeMin(v, requiredBase, ratio);
    checks.push({
      key: 'cloudBase',
      status,
      value: v,
      limit: requiredBase,
      headroom: minHeadroom(v, requiredBase),
      message: `Base nubi stimata ${v} m (min ${requiredBase} m per quota ${altitude} m)`,
    });
  }

  // 9. Dew point spread (fog / lens condensation)
  const spread = dewPointSpreadC(hour.temperatureC, hour.dewPointC);
  if (spread != null) {
    const status: FlightStatus =
      spread < limits.minDewSpreadC ? 'CAUTION' : 'GO';
    checks.push({
      key: 'dewSpread',
      status,
      value: spread,
      limit: limits.minDewSpreadC,
      headroom: minHeadroom(spread, limits.minDewSpreadC),
      message: `Spread T−Td ${spread.toFixed(1)}°C (rischio nebbia/condensa sotto ${limits.minDewSpreadC}°C)`,
    });
  }

  // 10. Propeller icing risk (altitude-adjusted lapse rate + visible moisture)
  const icingAssessment = assessIcingAndCondensation({
    tempSurfaceC: hour.temperatureC,
    dewPointSurfaceC: hour.dewPointC,
    relativeHumidityPct: hour.relativeHumidityPct,
    altitudeAglM: altitude,
    precipitationMm: hour.precipitationMm,
    cloudBaseM: hour.cloudBaseM,
    weatherCode: hour.weatherCode,
  });
  if (icingAssessment.icingStatus === 'NO_GO') {
    checks.push({
      key: 'icing',
      status: 'NO_GO',
      value: icingAssessment.tempAtAltC ?? hour.temperatureC ?? 0,
      limit: 0,
      headroom: -1,
      message: icingAssessment.advice,
    });
  } else if (icingAssessment.icingStatus === 'CAUTION') {
    checks.push({
      key: 'icing',
      status: 'CAUTION',
      value: icingAssessment.tempAtAltC ?? hour.temperatureC ?? 2,
      limit: 3,
      headroom: 0.1,
      message: icingAssessment.advice,
    });
  }

  // 11. Battery operating temperature range
  if (hour.temperatureC != null) {
    const t = hour.temperatureC;
    if (t <= limits.minTempC) {
      checks.push({
        key: 'tempLow',
        status: 'NO_GO',
        value: t,
        limit: limits.minTempC,
        headroom: -1,
        message: `Temperatura ${Math.round(t)}°C sotto il limite batteria (${limits.minTempC}°C)`,
      });
    } else if (t <= limits.minTempC + 3) {
      checks.push({
        key: 'tempLow',
        status: 'CAUTION',
        value: t,
        limit: limits.minTempC,
        headroom: 0.15,
        message: `Temperatura fredda (${Math.round(t)}°C): preriscalda la batteria LiPo`,
      });
    }

    if (t >= limits.maxTempC) {
      checks.push({
        key: 'tempHigh',
        status: 'NO_GO',
        value: t,
        limit: limits.maxTempC,
        headroom: -1,
        message: `Temperatura ${Math.round(t)}°C oltre il limite operativo (${limits.maxTempC}°C)`,
      });
    } else if (t >= limits.maxTempC - 3) {
      checks.push({
        key: 'tempHigh',
        status: 'CAUTION',
        value: t,
        limit: limits.maxTempC,
        headroom: 0.15,
        message: `Temperatura elevata (${Math.round(t)}°C): monitora surriscaldamento`,
      });
    }
  }

  // 12. GNSS satellites
  if (gnss != null) {
    const status = gradeMin(gnss.total, limits.minSatellites, ratio);
    checks.push({
      key: 'satellites',
      status,
      value: gnss.total,
      limit: limits.minSatellites,
      headroom: minHeadroom(gnss.total, limits.minSatellites),
      message: `${gnss.total} satelliti GNSS visibili (min ${limits.minSatellites})`,
    });
  }

  // 13. Daylight / civil twilight (EU Reg 2019/947 night flight advisory — does not downgrade GO to CAUTION)
  const isNight =
    sun != null
      ? hour.epochMs < sun.civilDawn || hour.epochMs > sun.civilDusk
      : !hour.isDay;
  if (isNight) {
    checks.push({
      key: 'daylight',
      status: 'GO',
      value: 0,
      limit: 1,
      headroom: 1,
      message: 'Volo notturno: obbligatoria luce verde lampeggiante (Reg. UE 2019/947)',
    });
  }

  // 14. Legal Open Category altitude limit (120 m AGL)
  if (altitude > 120) {
    checks.push({
      key: 'altitudeLegal',
      status: 'CAUTION',
      value: altitude,
      limit: 120,
      headroom: 0,
      message: 'Quota oltre 120 m AGL (limite categoria Open): valore solo informativo',
    });
  }

  // 15. Service ceiling (terrain elevation + AGL vs drone max takeoff altitude)
  if (limits.maxServiceCeilingM != null && limits.maxServiceCeilingM > 0) {
    const totalMsl = elevationM + altitude;
    const status =
      totalMsl >= limits.maxServiceCeilingM
        ? 'NO_GO'
        : totalMsl >= limits.maxServiceCeilingM * 0.9
          ? 'CAUTION'
          : 'GO';
    if (status !== 'GO') {
      checks.push({
        key: 'ceiling',
        status,
        value: totalMsl,
        limit: limits.maxServiceCeilingM,
        headroom: maxHeadroom(totalMsl, limits.maxServiceCeilingM),
        message: `Quota MSL ${Math.round(totalMsl)} m vicina/oltre tangenza massima (${limits.maxServiceCeilingM} m)`,
      });
    }
  }

  // 16. RTH headwind margin (wind >= 50% of drone max horizontal speed)
  if (
    limits.maxHorizontalSpeedKmh != null &&
    limits.maxHorizontalSpeedKmh > 0 &&
    windLevel?.speedKmh != null
  ) {
    const windRatio = windLevel.speedKmh / limits.maxHorizontalSpeedKmh;
    if (windRatio >= 0.5) {
      checks.push({
        key: 'rthMargin',
        status: 'CAUTION',
        value: windLevel.speedKmh,
        limit: limits.maxHorizontalSpeedKmh * 0.5,
        headroom: 1 - windRatio,
        message: `Vento pari al ${Math.round(windRatio * 100)}% della velocità max: rientro controvento lento`,
      });
    }
  }

  // 17. Convective instability (CAPE -> sudden downdrafts / thunderstorm gusts)
  if (hour.capeJkg != null && hour.capeJkg >= 800) {
    checks.push({
      key: 'convection',
      status: 'CAUTION',
      value: hour.capeJkg,
      limit: 800,
      headroom: Math.max(0, (1500 - hour.capeJkg) / 1500),
      message:
        hour.capeJkg >= 1500
          ? `Forte instabilità convettiva (CAPE ${Math.round(hour.capeJkg)} J/kg): possibili raffiche improvvise`
          : `Instabilità convettiva moderata (CAPE ${Math.round(hour.capeJkg)} J/kg): monitora termiche e nubi`,
    });
  }

  // 18. Multi-model divergence warning (low confidence across ICON-2I / ICON-EU / ECMWF / Météo-France)
  if (hour.modelConfidence?.level === 'LOW') {
    checks.push({
      key: 'modelDivergence',
      status: 'CAUTION',
      value: hour.modelConfidence.spreadKmh,
      limit: 12,
      headroom: 0.1,
      message: `Divergenza elevata tra modelli (±${Math.round(hour.modelConfidence.spreadKmh)} km/h su ${hour.modelConfidence.modelsCompared} modelli)`,
    });
  }

  // 19. Safety-first live station override: if a nearby reliable anemometer (<= 15 km)
  // measures wind or gusts exceeding drone limits right now, never show green GO.
  if (liveObservation && liveObservation.distanceKm <= 15) {
    const liveWind = liveObservation.windKmh;
    const liveGust = liveObservation.gustKmh;
    const windStatus =
      liveWind != null ? gradeMax(liveWind, limits.maxWindKmh, ratio) : 'GO';
    const gustStatus =
      liveGust != null ? gradeMax(liveGust, limits.maxGustKmh, ratio) : 'GO';
    const worstLive: FlightStatus =
      STATUS_RANK[gustStatus] > STATUS_RANK[windStatus] ? gustStatus : windStatus;

    if (worstLive !== 'GO') {
      const peakVal = Math.max(liveWind ?? 0, liveGust ?? 0);
      checks.push({
        key: 'liveWindOverride',
        status: worstLive,
        value: peakVal,
        limit: liveGust != null && gustStatus === worstLive ? limits.maxGustKmh : limits.maxWindKmh,
        headroom: worstLive === 'NO_GO' ? -0.5 : 0.1,
        message: `Stazione live (${liveObservation.name}, ${liveObservation.distanceKm} km): vento ${
          liveWind != null ? Math.round(liveWind) : '—'
        }${liveGust != null ? `/R${Math.round(liveGust)}` : ''} km/h`,
      });
    }
  }

  // Worst status wins
  let overall: FlightStatus = 'GO';
  for (const c of checks) {
    if (STATUS_RANK[c.status] > STATUS_RANK[overall]) {
      overall = c.status;
    }
  }

  const blocking = checks
    .filter((c) => c.status === overall && overall !== 'GO')
    .sort((a, b) => (a.headroom ?? 0) - (b.headroom ?? 0));

  return {
    status: overall,
    altitude,
    epochMs: hour.epochMs,
    checks,
    blocking,
  };
}

/**
 * Groups consecutive non-NO_GO hours into continuous flyable windows,
 * optionally enriched with wind/gust/rain stats for each window.
 */
export function findFlyableWindows(
  verdicts: readonly FlightVerdict[],
  hourStepMs = 3_600_000,
  hourly?: readonly HourlyPoint[],
  limits?: FlightLimits
): FlyableWindow[] {
  const hourByEpoch = hourly
    ? new Map(hourly.map((h) => [h.epochMs, h]))
    : null;

  const groups: FlightVerdict[][] = [];
  let current: FlightVerdict[] = [];

  for (const v of verdicts) {
    if (v.status === 'NO_GO') {
      if (current.length > 0) {
        groups.push(current);
        current = [];
      }
      continue;
    }

    const prev = current[current.length - 1];
    if (!prev || v.epochMs <= prev.epochMs + hourStepMs + 60_000) {
      current.push(v);
    } else {
      groups.push(current);
      current = [v];
    }
  }
  if (current.length > 0) groups.push(current);

  const openAltitudes: readonly AltitudeAGL[] = [120, 80, 10];

  return groups.map((group) => {
    const startMs = group[0].epochMs;
    const endMs = group[group.length - 1].epochMs + hourStepMs;
    const hasCaution = group.some((v) => v.status === 'CAUTION');
    const firstCaution = group
      .flatMap((v) => v.blocking)
      .find((c) => c.status === 'CAUTION');

    let minWind: number | null = null;
    let maxWind: number | null = null;
    let maxGust: number | null = null;
    let maxPrecip: number | null = null;
    let recommendedMaxAltitudeM: AltitudeAGL | null = null;

    if (hourByEpoch) {
      const groupHours: HourlyPoint[] = [];
      for (const v of group) {
        const h = hourByEpoch.get(v.epochMs);
        if (!h) continue;
        groupHours.push(h);
        const w = h.wind[v.altitude];
        if (w?.speedKmh != null) {
          minWind = minWind == null ? w.speedKmh : Math.min(minWind, w.speedKmh);
          maxWind = maxWind == null ? w.speedKmh : Math.max(maxWind, w.speedKmh);
        }
        if (w?.gustKmh != null) {
          maxGust = maxGust == null ? w.gustKmh : Math.max(maxGust, w.gustKmh);
        }
        if (h.precipitationProbabilityPct != null) {
          maxPrecip =
            maxPrecip == null
              ? h.precipitationProbabilityPct
              : Math.max(maxPrecip, h.precipitationProbabilityPct);
        }
      }

      if (limits && groupHours.length > 0) {
        let bestGo: AltitudeAGL | null = null;
        let bestFlyable: AltitudeAGL | null = null;

        for (const alt of openAltitudes) {
          let allGo = true;
          let allFlyable = true;

          for (const h of groupHours) {
            const w = h.wind[alt];
            const spd = w?.speedKmh ?? 0;
            const gst = w?.gustKmh ?? 0;
            const cloudOk =
              h.cloudBaseM == null ||
              h.cloudBaseM >= alt + limits.minCloudBaseMarginM;
            const cloudGo =
              h.cloudBaseM == null ||
              h.cloudBaseM >=
                (alt + limits.minCloudBaseMarginM) / Math.max(0.5, limits.cautionRatio);

            if (spd >= limits.maxWindKmh || gst >= limits.maxGustKmh || !cloudOk) {
              allFlyable = false;
              allGo = false;
              break;
            }
            if (
              spd >= limits.maxWindKmh * limits.cautionRatio ||
              gst >= limits.maxGustKmh * limits.cautionRatio ||
              !cloudGo
            ) {
              allGo = false;
            }
          }

          if (allGo && bestGo == null) bestGo = alt;
          if (allFlyable && bestFlyable == null) bestFlyable = alt;
        }

        recommendedMaxAltitudeM =
          bestGo ?? bestFlyable ?? (group[0].altitude <= 120 ? group[0].altitude : 120);
      }
    }

    return {
      startMs,
      endMs,
      status: hasCaution ? 'CAUTION' : 'GO',
      durationHours: group.length,
      minWindKmh: minWind,
      maxWindKmh: maxWind,
      maxGustKmh: maxGust,
      maxPrecipProbPct: maxPrecip,
      recommendedMaxAltitudeM,
      cautionReason: firstCaution?.message,
    };
  });
}

/**
 * Finds and ranks the BEST flyable windows across the forecast by evaluating
 * ALL flight variables (status, wind & gust headroom, precipitation, visibility,
 * cloud base, CAPE instability, model confidence, daylight VLOS, and duration).
 *
 * Unlike `findFlyableWindows`, this splits `GO` and `CAUTION` into distinct windows
 * (and breaks across calendar days) so clean daytime `GO` windows are never hidden
 * inside long multi-day `CAUTION` blocks, and sorts the best conditions first.
 */
export function findBestFlyableWindows(
  verdicts: readonly FlightVerdict[],
  hourStepMs = 3_600_000,
  hourly?: readonly HourlyPoint[],
  limits?: FlightLimits
): FlyableWindow[] {
  const hourByEpoch = hourly
    ? new Map(hourly.map((h) => [h.epochMs, h]))
    : null;

  const groups: FlightVerdict[][] = [];
  let current: FlightVerdict[] = [];

  const getDayKey = (epochMs: number): string => {
    const h = hourByEpoch?.get(epochMs);
    if (h) return h.time.slice(0, 10);
    return new Date(epochMs).toISOString().slice(0, 10);
  };

  for (const v of verdicts) {
    if (v.status === 'NO_GO') {
      if (current.length > 0) {
        groups.push(current);
        current = [];
      }
      continue;
    }

    const prev = current[current.length - 1];
    const sameStatus = prev && prev.status === v.status;
    const contiguous = prev && v.epochMs <= prev.epochMs + hourStepMs + 60_000;
    const sameDay = prev && getDayKey(prev.epochMs) === getDayKey(v.epochMs);

    if (!prev || (sameStatus && contiguous && sameDay)) {
      current.push(v);
    } else {
      groups.push(current);
      current = [v];
    }
  }
  if (current.length > 0) groups.push(current);

  const openAltitudes: readonly AltitudeAGL[] = [120, 80, 10];

  const scored: FlyableWindow[] = groups.map((group) => {
    const startMs = group[0].epochMs;
    const endMs = group[group.length - 1].epochMs + hourStepMs;
    const status: Exclude<FlightStatus, 'NO_GO'> =
      group[0].status === 'CAUTION' ? 'CAUTION' : 'GO';
    const firstCaution = group
      .flatMap((v) => v.blocking)
      .find((c) => c.status === 'CAUTION');

    let minWind: number | null = null;
    let maxWind: number | null = null;
    let maxGust: number | null = null;
    let maxPrecip: number | null = null;
    let recommendedMaxAltitudeM: AltitudeAGL | null = null;
    let recommendedMaxAltitudeStatus: Exclude<FlightStatus, 'NO_GO'> = status;

    let windHeadroomSum = 0;
    let gustHeadroomSum = 0;
    let rainScoreSum = 0;
    let envScoreSum = 0;
    let dayHoursCount = 0;
    let sampleCount = 0;

    if (hourByEpoch) {
      const groupHours: HourlyPoint[] = [];
      for (const v of group) {
        const h = hourByEpoch.get(v.epochMs);
        if (!h) continue;
        groupHours.push(h);
        sampleCount++;
        if (h.isDay) dayHoursCount++;

        const w = h.wind[v.altitude];
        if (w?.speedKmh != null) {
          minWind = minWind == null ? w.speedKmh : Math.min(minWind, w.speedKmh);
          maxWind = maxWind == null ? w.speedKmh : Math.max(maxWind, w.speedKmh);
          const maxWLim = limits?.maxWindKmh ?? 25;
          windHeadroomSum += Math.max(0, Math.min(1, 1 - w.speedKmh / Math.max(1, maxWLim)));
        } else {
          windHeadroomSum += 0.5;
        }

        if (w?.gustKmh != null) {
          maxGust = maxGust == null ? w.gustKmh : Math.max(maxGust, w.gustKmh);
          const maxGLim = limits?.maxGustKmh ?? 33;
          gustHeadroomSum += Math.max(0, Math.min(1, 1 - w.gustKmh / Math.max(1, maxGLim)));
        } else {
          gustHeadroomSum += 0.5;
        }

        const precipPct = h.precipitationProbabilityPct ?? 0;
        const precipMm = h.precipitationMm ?? 0;
        if (h.precipitationProbabilityPct != null) {
          maxPrecip =
            maxPrecip == null
              ? h.precipitationProbabilityPct
              : Math.max(maxPrecip, h.precipitationProbabilityPct);
        }
        const rainPenalty = Math.min(1, precipPct / 100 + precipMm * 0.5);
        rainScoreSum += 1 - rainPenalty;

        // Secondary environmental quality (visibility, cloud base, CAPE, model confidence)
        let env = 1;
        if (h.visibilityM != null && h.visibilityM < 5000) env -= 0.25;
        if (h.cloudBaseM != null && h.cloudBaseM < 300) env -= 0.2;
        if (h.capeJkg != null && h.capeJkg >= 800) env -= 0.25;
        if (h.modelConfidence?.level === 'LOW') env -= 0.3;
        else if (h.modelConfidence?.level === 'MEDIUM') env -= 0.1;
        envScoreSum += Math.max(0, env);
      }

      if (limits && groupHours.length > 0) {
        let bestGo: AltitudeAGL | null = null;
        let bestFlyable: AltitudeAGL | null = null;

        for (const alt of openAltitudes) {
          let allGo = true;
          let allFlyable = true;

          for (const h of groupHours) {
            const w = h.wind[alt];
            const spd = w?.speedKmh ?? 0;
            const gst = w?.gustKmh ?? 0;
            const cloudOk =
              h.cloudBaseM == null ||
              h.cloudBaseM >= alt + limits.minCloudBaseMarginM;
            const cloudGo =
              h.cloudBaseM == null ||
              h.cloudBaseM >=
                (alt + limits.minCloudBaseMarginM) / Math.max(0.5, limits.cautionRatio);

            if (spd >= limits.maxWindKmh || gst >= limits.maxGustKmh || !cloudOk) {
              allFlyable = false;
              allGo = false;
              break;
            }
            if (
              spd >= limits.maxWindKmh * limits.cautionRatio ||
              gst >= limits.maxGustKmh * limits.cautionRatio ||
              !cloudGo
            ) {
              allGo = false;
            }
          }

          if (allGo && bestGo == null) bestGo = alt;
          if (allFlyable && bestFlyable == null) bestFlyable = alt;
        }

        if (bestGo != null) {
          recommendedMaxAltitudeM = bestGo;
          recommendedMaxAltitudeStatus = 'GO';
        } else if (bestFlyable != null) {
          recommendedMaxAltitudeM = bestFlyable;
          recommendedMaxAltitudeStatus = 'CAUTION';
        } else {
          recommendedMaxAltitudeM = group[0].altitude <= 120 ? group[0].altitude : 120;
          recommendedMaxAltitudeStatus = status;
        }
      }
    }

    const n = Math.max(1, sampleCount);
    const basePts = status === 'GO' ? 40 : 12;
    const windPts = ((windHeadroomSum / n) * 0.45 + (gustHeadroomSum / n) * 0.55) * 28;
    const rainPts = (rainScoreSum / n) * 10;
    const envPts = (envScoreSum / n) * 10;
    const daylightPts = (dayHoursCount / n) * 7;
    const durationPts = Math.min(5, group.length * 1.25);

    const qualityScore = Math.max(
      1,
      Math.min(100, Math.round(basePts + windPts + rainPts + envPts + daylightPts + durationPts))
    );

    return {
      startMs,
      endMs,
      status,
      durationHours: group.length,
      minWindKmh: minWind,
      maxWindKmh: maxWind,
      maxGustKmh: maxGust,
      maxPrecipProbPct: maxPrecip,
      recommendedMaxAltitudeM,
      recommendedMaxAltitudeStatus,
      qualityScore,
      cautionReason: firstCaution?.message,
    };
  });

  // Sort strictly by best overall flight conditions first, then earliest start time
  scored.sort((a, b) => {
    const scoreDiff = (b.qualityScore ?? 0) - (a.qualityScore ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return a.startMs - b.startMs;
  });

  return scored;
}
