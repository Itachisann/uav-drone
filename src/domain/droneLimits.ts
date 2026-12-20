import type {
  DroneCatalog,
  DroneProfile,
  DroneSpec,
  FlightLimits,
  UasClass,
} from './types';

const WIND_SUSTAINED_FACTOR = 0.65;
const WIND_GUST_FACTOR = 0.85;

export const DEFAULT_FLIGHT_LIMITS: FlightLimits = {
  maxWindKmh: 25,
  maxGustKmh: 33,
  maxKp: 5,
  maxPrecipProbabilityPct: 30,
  maxPrecipMm: 0.1,
  minVisibilityM: 1500,
  minTempC: -10,
  maxTempC: 40,
  minDewSpreadC: 2,
  minSatellites: 8,
  minCloudBaseMarginM: 170,
  cautionRatio: 0.8,
  maxServiceCeilingM: 4000,
  maxHorizontalSpeedKmh: 57.6,
  constellations: ['GPS', 'GALILEO', 'BEIDOU'],
};

/**
 * Derives conservative operational flight limits from official DJI hardware specifications.
 */
export function deriveLimits(spec: DroneSpec): FlightLimits {
  const windResistanceKmh = spec.maxWindResistanceMs * 3.6;
  const waterDigit = Number(/^IP[0-9X](\d)/i.exec(spec.ipRating ?? '')?.[1] ?? 0);
  const rainTolerant = waterDigit >= 4;

  return {
    maxWindKmh: Math.round(windResistanceKmh * WIND_SUSTAINED_FACTOR),
    maxGustKmh: Math.round(windResistanceKmh * WIND_GUST_FACTOR),
    maxKp: 5,
    maxPrecipProbabilityPct: rainTolerant ? 70 : 30,
    maxPrecipMm: rainTolerant ? 2 : 0.1,
    minVisibilityM: 1500,
    minTempC: spec.operatingTempC[0],
    maxTempC: spec.operatingTempC[1],
    minDewSpreadC: 2,
    minSatellites: 8,
    minCloudBaseMarginM: 170,
    cautionRatio: 0.8,
    maxServiceCeilingM: spec.maxServiceCeilingM,
    maxHorizontalSpeedKmh:
      spec.maxHorizontalSpeedMs != null
        ? Math.round(spec.maxHorizontalSpeedMs * 3.6 * 10) / 10
        : null,
    constellations: spec.gnss.length > 0 ? spec.gnss : ['GPS', 'GALILEO'],
  };
}

/**
 * Resolves effective flight limits by combining derived DJI spec limits with user overrides.
 */
export function resolveLimits(
  profile: DroneProfile | null | undefined,
  catalog: DroneCatalog | null | undefined
): FlightLimits {
  if (!profile) return DEFAULT_FLIGHT_LIMITS;
  const spec =
    profile.specId && catalog
      ? catalog.drones.find((d) => d.id === profile.specId) ?? null
      : null;

  const base = spec ? deriveLimits(spec) : DEFAULT_FLIGHT_LIMITS;
  return {
    ...base,
    ...profile.overrides,
  };
}

export function uasClassNotesIt(uasClass: UasClass | null): string {
  switch (uasClass) {
    case 'C0':
      return 'Open A1 (< 250 g): registrazione operatore D-Flight se dotato di camera, assicurazione obbligatoria in Italia, nessun attestato richiesto.';
    case 'C1':
      return 'Open A1 (< 900 g): registrazione D-Flight, assicurazione obbligatoria, attestato A1/A3 e Remote ID attivo.';
    case 'C2':
      return 'Open A2 (< 4 kg): registrazione D-Flight, assicurazione, attestato A1/A3 + A2 (o A3 lontano da persone) e Remote ID.';
    case 'C3':
    case 'C4':
      return 'Open A3: volo lontano da persone e almeno 150 m da aree residenziali/commerciali, attestato A1/A3, D-Flight e assicurazione.';
    case 'LEGACY':
      return 'Drone senza marcatura di classe UE: < 250 g in A1, ≥ 250 g solo in Open A3.';
    default:
      return 'Verifica marcatura di classe UE, registrazione D-Flight e polizza assicurativa prima del volo.';
  }
}
