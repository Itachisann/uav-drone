import { haversineKm } from './geo';
import type { FlightStatus, GeoPoint } from './types';

export interface RouteWindInput {
  origin: GeoPoint;
  target: GeoPoint;
  /** Wind speed at selected flight altitude (km/h) */
  windSpeedKmh: number | null;
  /** Gust speed at selected flight altitude (km/h) */
  gustKmh: number | null;
  /** Meteorological wind direction (degrees FROM which wind blows, 0=N, 90=E) */
  windFromDeg: number | null;
  /** Drone max horizontal speed (km/h) */
  maxHorizontalSpeedKmh: number;
  /** Nominal flight time in minutes (calm air) */
  nominalFlightTimeMin: number;
}

export interface RouteWindAnalysis {
  /** Straight-line air distance in meters */
  distanceM: number;
  /** Forward bearing from origin (A) to target (B) in degrees [0, 360) */
  bearingDeg: number;
  /** Return bearing from target (B) to origin (A) in degrees [0, 360) */
  returnBearingDeg: number;
  /** Cruise airspeed assumed for route estimation (km/h) */
  cruiseAirspeedKmh: number;
  /** Outbound (A->B) headwind (+ = controvento, - = vento in coda) in km/h */
  headwindOutKmh: number;
  /** Return (B->A) headwind (+ = controvento, - = vento in coda) in km/h */
  headwindReturnKmh: number;
  /** Crosswind component (absolute km/h, perpendicular to track) */
  crosswindKmh: number;
  /** Peak gust headwind on the return leg (+ = controvento) in km/h */
  gustReturnHeadwindKmh: number;
  /** Effective ground speed outbound A->B (km/h), 0 if unable to advance */
  groundSpeedOutKmh: number;
  /** Effective ground speed return B->A (km/h), 0 if unable to advance */
  groundSpeedReturnKmh: number;
  /** Estimated outbound flight time in minutes, null if unable to advance */
  outboundMin: number | null;
  /** Estimated return flight time in minutes, null if unable to advance */
  returnMin: number | null;
  /** Estimated total round-trip (A->B->A) time in minutes, null if unable */
  roundTripMin: number | null;
  /** Estimated battery percentage required for round-trip (0..100+), null if unable */
  roundTripBatteryPct: number | null;
  /** Estimated battery % remaining upon landing back at Home (assuming 100% takeoff), null if unable */
  remainingBatteryAtHomePct: number | null;
  /** Minimum battery % recommended at Point B before starting return */
  minReturnBatteryPct: number | null;
  /** Overall route feasibility status */
  status: FlightStatus;
  /** Short Italian operational advice for the pilot */
  advice: string;
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/**
 * Computes initial great-circle bearing (degrees 0..360) from point A to point B.
 */
export function initialBearingDeg(a: GeoPoint, b: GeoPoint): number {
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const dLon = toRad(b.longitude - a.longitude);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function computeLegGroundSpeed(
  airspeedKmh: number,
  headwindKmh: number,
  crosswindKmh: number
): number {
  if (airspeedKmh <= crosswindKmh) return 0;
  const forwardAirspeed = Math.sqrt(
    airspeedKmh * airspeedKmh - crosswindKmh * crosswindKmh
  );
  const gs = forwardAirspeed - headwindKmh;
  return gs > 1.5 ? Math.round(gs * 10) / 10 : 0;
}

/**
 * Computes straight-line distance, bearing, outbound/return wind vector decomposition
 * (headwind/tailwind/crosswind), ground speeds, flight times, and battery requirement
 * along a flight route from Origin (A) to Target (B) and back.
 */
export function computeRouteWindAnalysis(
  input: RouteWindInput
): RouteWindAnalysis {
  const distanceKm = haversineKm(input.origin, input.target);
  const distanceM = Math.round(distanceKm * 1000);
  const bearingDeg = Math.round(initialBearingDeg(input.origin, input.target)) % 360;
  const returnBearingDeg = (bearingDeg + 180) % 360;

  const maxSpeed = Math.max(18, input.maxHorizontalSpeedKmh);
  // Typical efficient cruise speed (~72% of max speed, capped at 42 km/h)
  const cruiseAirspeedKmh = Math.round(Math.min(42, maxSpeed * 0.72));

  const windSpeed = Math.max(0, input.windSpeedKmh ?? 0);
  const gustSpeed = Math.max(windSpeed, input.gustKmh ?? windSpeed);

  let headwindOutKmh = 0;
  let crosswindKmh = 0;
  let gustReturnHeadwindKmh = 0;

  if (input.windFromDeg != null && windSpeed > 0) {
    // Meteorological windFromDeg: 0° = blowing FROM North toward South.
    // Flying North (bearing 0°) => rel = 0 => cos(0) = +1 => full headwind.
    const relRad = toRad(input.windFromDeg - bearingDeg);
    headwindOutKmh = Math.round(windSpeed * Math.cos(relRad) * 10) / 10;
    crosswindKmh = Math.round(Math.abs(windSpeed * Math.sin(relRad)) * 10) / 10;
    gustReturnHeadwindKmh = Math.round(-gustSpeed * Math.cos(relRad) * 10) / 10;
  }

  const headwindReturnKmh = Math.round(-headwindOutKmh * 10) / 10;

  const groundSpeedOutKmh = computeLegGroundSpeed(
    cruiseAirspeedKmh,
    headwindOutKmh,
    crosswindKmh
  );
  const groundSpeedReturnKmh = computeLegGroundSpeed(
    cruiseAirspeedKmh,
    headwindReturnKmh,
    crosswindKmh
  );

  const outboundMin =
    distanceM === 0
      ? 0
      : groundSpeedOutKmh > 0
        ? Math.round(((distanceKm / groundSpeedOutKmh) * 60) * 10) / 10
        : null;

  const returnMin =
    distanceM === 0
      ? 0
      : groundSpeedReturnKmh > 0
        ? Math.round(((distanceKm / groundSpeedReturnKmh) * 60) * 10) / 10
        : null;

  const roundTripMin =
    outboundMin != null && returnMin != null
      ? Math.round((outboundMin + returnMin) * 10) / 10
      : null;

  // Real battery endurance is roughly 85% of nominal spec in cruise
  const nominalMin = Math.max(10, input.nominalFlightTimeMin);
  const cruiseEnduranceMin = nominalMin * 0.85;

  const roundTripBatteryPct =
    roundTripMin != null
      ? Math.round((roundTripMin / cruiseEnduranceMin) * 100)
      : null;

  const remainingBatteryAtHomePct =
    roundTripBatteryPct != null
      ? Math.max(0, 100 - roundTripBatteryPct)
      : null;

  // Recommended minimum battery at point B = return leg drain + 20% RTH safety reserve
  const minReturnBatteryPct =
    returnMin != null
      ? Math.min(100, Math.round((returnMin / cruiseEnduranceMin) * 100) + 20)
      : null;

  let status: FlightStatus = 'GO';
  let advice: string;

  if (groundSpeedReturnKmh <= 0 || groundSpeedOutKmh <= 0) {
    status = 'NO_GO';
    advice =
      'Vento in quota troppo forte: il drone non riuscirebbe a rientrare su questa tratta.';
  } else if (roundTripBatteryPct != null && roundTripBatteryPct > 78) {
    status = 'NO_GO';
    advice = `Troppo lontano: andata e ritorno consumano ~${roundTripBatteryPct}% di batteria, non basta per rientrare in sicurezza.`;
  } else if (headwindReturnKmh >= 15 && headwindOutKmh <= -10) {
    status = 'CAUTION';
    advice = `Attenzione: vai col vento a favore, ma al ritorno è controvento (${Math.round(headwindReturnKmh)} km/h). Torna indietro dal punto B prima di scendere sotto il ${minReturnBatteryPct ?? 35}%.`;
  } else if (
    (roundTripBatteryPct != null && roundTripBatteryPct >= 55) ||
    crosswindKmh >= 20 ||
    headwindReturnKmh >= 20
  ) {
    status = 'CAUTION';
    advice = `Tratta impegnativa: partendo al 100% rientri col ~${remainingBatteryAtHomePct ?? 0}%. Lascia il punto B prima di scendere sotto il ${minReturnBatteryPct ?? 35}%.`;
  } else if (headwindOutKmh >= 10) {
    status = 'GO';
    advice = `Andata controvento (${Math.round(headwindOutKmh)} km/h), ritorno agevolato. Lascia il punto B prima del ${minReturnBatteryPct ?? 30}% per rientrare con riserva.`;
  } else {
    status = 'GO';
    advice = `Partendo al 100% torni a casa col ~${remainingBatteryAtHomePct ?? 0}%. Lascia il punto B prima del ${minReturnBatteryPct ?? 30}% per tenere il 20% di riserva.`;
  }

  return {
    distanceM,
    bearingDeg,
    returnBearingDeg,
    cruiseAirspeedKmh,
    headwindOutKmh,
    headwindReturnKmh,
    crosswindKmh,
    gustReturnHeadwindKmh,
    groundSpeedOutKmh,
    groundSpeedReturnKmh,
    outboundMin,
    returnMin,
    roundTripMin,
    roundTripBatteryPct,
    remainingBatteryAtHomePct,
    minReturnBatteryPct,
    status,
    advice,
  };
}
