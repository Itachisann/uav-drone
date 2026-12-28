import type { FlightStatus } from './types';

export type RiskLevel = 'NONE' | 'LOW' | 'MODERATE' | 'HIGH';

export interface IcingCondensationInput {
  tempSurfaceC: number | null;
  dewPointSurfaceC: number | null;
  relativeHumidityPct: number | null;
  altitudeAglM: number;
  precipitationMm: number | null;
  cloudBaseM: number | null;
  weatherCode: number | null;
}

export interface IcingCondensationAssessment {
  tempAtAltC: number | null;
  dewPointAtAltC: number | null;
  spreadAtAltC: number | null;
  rhAtAltPct: number | null;
  icingRisk: RiskLevel;
  icingStatus: FlightStatus;
  icingLabel: string;
  condensationRisk: RiskLevel;
  condensationStatus: FlightStatus;
  condensationLabel: string;
  overallStatus: FlightStatus;
  advice: string;
}

const TEMP_LAPSE_C_PER_M = 0.0065; // Standard troposphere lapse rate (~6.5 °C / 1000 m)
const DEW_LAPSE_C_PER_M = 0.002; // Dew point lapse rate (~2.0 °C / 1000 m)

function isFreezingPrecipWmo(code: number | null): boolean {
  return code === 56 || code === 57 || code === 66 || code === 67;
}

function isFogWmo(code: number | null): boolean {
  return code === 45 || code === 48;
}

/**
 * Magnus-Tetens approximation for relative humidity (%) from T and Td (°C).
 */
function relativeHumidityFromDewPoint(tempC: number, dewPointC: number): number {
  const es = Math.exp((17.625 * tempC) / (243.04 + tempC));
  const e = Math.exp((17.625 * dewPointC) / (243.04 + dewPointC));
  return Math.max(0, Math.min(100, Math.round((100 * e) / es)));
}

function riskLabelIt(level: RiskLevel): string {
  switch (level) {
    case 'HIGH':
      return 'Alto';
    case 'MODERATE':
      return 'Moderato';
    case 'LOW':
      return 'Basso';
    case 'NONE':
      return 'Assente';
  }
}

function worstStatus(a: FlightStatus, b: FlightStatus): FlightStatus {
  if (a === 'NO_GO' || b === 'NO_GO') return 'NO_GO';
  if (a === 'CAUTION' || b === 'CAUTION') return 'CAUTION';
  return 'GO';
}

export interface AltitudeAtmosphere {
  tempAtAltC: number | null;
  dewPointAtAltC: number | null;
  spreadAtAltC: number | null;
  rhAtAltPct: number | null;
}

/**
 * Computes temperature, dew point, T−Td spread, and relative humidity at the
 * selected AGL flight altitude using standard tropospheric lapse rates.
 */
export function atmosphereAtAltitude(
  tempSurfaceC: number | null,
  dewPointSurfaceC: number | null,
  relativeHumidityPct: number | null,
  altitudeAglM: number
): AltitudeAtmosphere {
  const alt = Math.max(0, altitudeAglM);
  const tempAtAltC =
    tempSurfaceC != null
      ? Math.round((tempSurfaceC - alt * TEMP_LAPSE_C_PER_M) * 10) / 10
      : null;

  const dewPointAtAltC =
    dewPointSurfaceC != null
      ? Math.round((dewPointSurfaceC - alt * DEW_LAPSE_C_PER_M) * 10) / 10
      : null;

  const spreadAtAltC =
    tempAtAltC != null && dewPointAtAltC != null
      ? Math.max(0, Math.round((tempAtAltC - dewPointAtAltC) * 10) / 10)
      : null;

  const rhAtAltPct =
    tempAtAltC != null && dewPointAtAltC != null
      ? relativeHumidityFromDewPoint(tempAtAltC, dewPointAtAltC)
      : relativeHumidityPct != null
        ? Math.max(0, Math.min(100, Math.round(relativeHumidityPct)))
        : null;

  return { tempAtAltC, dewPointAtAltC, spreadAtAltC, rhAtAltPct };
}

/**
 * Evaluates propeller icing risk and camera lens / optical sensor condensation risk
 * at the selected AGL flight altitude using temperature/dew-point lapse rates,
 * visible moisture (precipitation, fog, cloud base), and rotor leading-edge
 * adiabatic cooling (~1-2 °C).
 */
export function assessIcingAndCondensation(
  input: IcingCondensationInput
): IcingCondensationAssessment {
  const {
    tempSurfaceC,
    dewPointSurfaceC,
    relativeHumidityPct,
    altitudeAglM,
    precipitationMm,
    cloudBaseM,
    weatherCode,
  } = input;

  const alt = Math.max(0, altitudeAglM);
  const { tempAtAltC, dewPointAtAltC, spreadAtAltC, rhAtAltPct } =
    atmosphereAtAltitude(
      tempSurfaceC,
      dewPointSurfaceC,
      relativeHumidityPct,
      alt
    );

  const hasPrecip = (precipitationMm ?? 0) > 0;
  const freezingPrecip = isFreezingPrecipWmo(weatherCode);
  const fog = isFogWmo(weatherCode);
  const inCloud = cloudBaseM != null && cloudBaseM <= alt + 20;
  const visibleMoisture = hasPrecip || fog || inCloud;

  // --- 1. Propeller icing risk ---
  let icingRisk: RiskLevel = 'NONE';
  let icingStatus: FlightStatus = 'GO';
  let icingAdvice: string | null = null;

  if (freezingPrecip) {
    icingRisk = 'HIGH';
    icingStatus = 'NO_GO';
    icingAdvice =
      'Pioggia o pioviggine gelata: rischio immediato di ghiaccio sulle eliche.';
  } else if (tempAtAltC != null) {
    const rh = rhAtAltPct ?? 0;
    const tightSpread = spreadAtAltC != null && spreadAtAltC <= 2.0;
    const moderateSpread = spreadAtAltC != null && spreadAtAltC <= 3.0;

    if (tempAtAltC <= 1 && visibleMoisture) {
      icingRisk = 'HIGH';
      icingStatus = 'NO_GO';
      icingAdvice = `Ghiaccio probabile sulle eliche: ${tempAtAltC.toFixed(1)}°C a ${alt} m con umidità visibile.`;
    } else if (tempAtAltC <= 0 && (rh >= 80 || tightSpread)) {
      icingRisk = 'HIGH';
      icingStatus = 'NO_GO';
      icingAdvice = `Aria sotto zero e satura in quota (${tempAtAltC.toFixed(1)}°C, ${rh}% UR): rischio elevato di brina/ghiaccio sulle pale.`;
    } else if (
      tempAtAltC <= 3 &&
      (rh >= 85 || tightSpread || visibleMoisture)
    ) {
      icingRisk = 'MODERATE';
      icingStatus = 'CAUTION';
      icingAdvice = `Possibile ghiaccio sulle eliche a ${alt} m (${tempAtAltC.toFixed(1)}°C, ${rh}% UR): evita voli lunghi in quota e controlla le pale.`;
    } else if (tempAtAltC <= 5 && (rh >= 88 || moderateSpread)) {
      icingRisk = 'LOW';
      icingStatus = 'GO';
      icingAdvice =
        'Rischio ghiaccio basso: aria fresca e umida, monitora vibrazioni e temperatura in salita.';
    }
  }

  // --- 2. Lens & optical sensor condensation risk ---
  let condensationRisk: RiskLevel = 'NONE';
  let condensationStatus: FlightStatus = 'GO';
  let condensationAdvice: string | null = null;

  const rh = rhAtAltPct ?? 0;
  if (
    fog ||
    inCloud ||
    (spreadAtAltC != null && spreadAtAltC <= 1.5) ||
    rh >= 93
  ) {
    condensationRisk = 'HIGH';
    condensationStatus = 'CAUTION';
    condensationAdvice =
      'Alto rischio appannamento lente e sensori ottici: acclimata il drone 5 min all’aperto prima del decollo.';
  } else if (
    (spreadAtAltC != null && spreadAtAltC <= 3.0) ||
    rh >= 85
  ) {
    condensationRisk = 'MODERATE';
    condensationStatus = 'CAUTION';
    condensationAdvice =
      'Possibile condensa su ottica e sensori (specie uscendo da auto o ambienti riscaldati).';
  } else if (
    (spreadAtAltC != null && spreadAtAltC <= 5.0) ||
    rh >= 75
  ) {
    condensationRisk = 'LOW';
    condensationStatus = 'GO';
    condensationAdvice =
      'Umidità moderata: evita sbalzi termici rapidi prima di decollare.';
  }

  const overallStatus = worstStatus(icingStatus, condensationStatus);

  // Pick the most actionable advice
  let advice: string;
  if (icingStatus === 'NO_GO' && icingAdvice) {
    advice = icingAdvice;
  } else if (icingStatus === 'CAUTION' && icingAdvice) {
    advice = icingAdvice;
  } else if (condensationStatus === 'CAUTION' && condensationAdvice) {
    advice = condensationAdvice;
  } else if (icingAdvice) {
    advice = icingAdvice;
  } else if (condensationAdvice) {
    advice = condensationAdvice;
  } else {
    advice =
      'Nessun rischio di ghiaccio sulle eliche o appannamento su lente e sensori.';
  }

  return {
    tempAtAltC,
    dewPointAtAltC,
    spreadAtAltC,
    rhAtAltPct,
    icingRisk,
    icingStatus,
    icingLabel: riskLabelIt(icingRisk),
    condensationRisk,
    condensationStatus,
    condensationLabel: riskLabelIt(condensationRisk),
    overallStatus,
    advice,
  };
}
