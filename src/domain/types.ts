export type AltitudeAGL = 10 | 80 | 120 | 180;
export const ALTITUDES: readonly AltitudeAGL[] = [10, 80, 120, 180] as const;

export type FlightStatus = 'GO' | 'CAUTION' | 'NO_GO';
export type WindUnit = 'kmh' | 'ms' | 'kn';
export type TerrainClass = 'water' | 'open' | 'rural' | 'suburban' | 'urban';
export type Constellation = 'GPS' | 'GALILEO' | 'GLONASS' | 'BEIDOU';

export type WeatherModelId =
  | 'italia_meteo_arpae_icon_2i'
  | 'icon_d2'
  | 'icon_eu'
  | 'ecmwf_ifs025'
  | 'meteofrance_seamless'
  | 'ukmo_seamless'
  | 'gfs_seamless';

export interface ModelConfidence {
  level: 'HIGH' | 'MEDIUM' | 'LOW';
  spreadKmh: number;
  modelsCompared: number;
}

export interface Minutely15Point {
  epochMs: number;
  time: string;
  windSpeed10mKmh: number | null;
  windGusts10mKmh: number | null;
  precipitationMm: number | null;
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
  elevationM?: number;
  label?: string;
}

export interface WindLevel {
  altitude: AltitudeAGL;
  speedKmh: number | null;
  directionDeg: number | null;
  gustKmh: number | null;
  speedEstimated: boolean;
  gustEstimated: boolean;
}

export interface CloudCover {
  total: number | null;
  low: number | null;
  mid: number | null;
  high: number | null;
}

export interface HourlyPoint {
  epochMs: number;
  time: string;
  isDay: boolean;
  weatherCode: number | null;
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  relativeHumidityPct: number | null;
  dewPointC: number | null;
  visibilityM: number | null;
  cloud: CloudCover;
  cloudBaseM: number | null;
  precipitationProbabilityPct: number | null;
  precipitationMm: number | null;
  pressureMslHpa: number | null;
  surfacePressureHpa: number | null;
  capeJkg: number | null;
  boundaryLayerHeightM: number | null;
  modelConfidence: ModelConfidence | null;
  wind: Record<AltitudeAGL, WindLevel>;
  source: WeatherModelId;
}

export interface DailySun {
  date: string;
  sunrise: number;
  sunset: number;
  civilDawn: number;
  civilDusk: number;
  nauticalDawn: number;
  nauticalDusk: number;
  goldenMorning: [number, number];
  goldenEvening: [number, number];
  blueMorning: [number, number];
  blueEvening: [number, number];
  solarNoon: number;
}

export interface ModelCoverage {
  model: WeatherModelId;
  fromMs: number;
  toMs: number;
}

export interface ForecastBundle {
  location: GeoPoint;
  timezone: string;
  elevationM: number;
  fetchedAt: number;
  hourly: HourlyPoint[];
  minutely15: Minutely15Point[];
  daily: DailySun[];
  coverage: ModelCoverage[];
}

export interface KpSample {
  epochMs: number;
  kp: number;
  kind: 'observed' | 'estimated' | 'predicted';
  gScale: 0 | 1 | 2 | 3 | 4 | 5;
}

export interface KpBundle {
  current: KpSample | null;
  samples: KpSample[];
  fetchedAt: number;
}

export interface MetarStation {
  icao: string;
  name: string;
  latitude: number;
  longitude: number;
  elevationM: number;
}

export interface MetarCloudLayer {
  cover: 'FEW' | 'SCT' | 'BKN' | 'OVC' | 'VV';
  baseFt: number;
}

export interface Metar {
  station: MetarStation;
  distanceKm: number;
  observedAt: number;
  raw: string;
  windDirDeg: number | 'VRB' | null;
  windKt: number | null;
  gustKt: number | null;
  visibilityM: number | null;
  temperatureC: number | null;
  dewPointC: number | null;
  qnhHpa: number | null;
  clouds: MetarCloudLayer[];
  flightCategory: 'VFR' | 'MVFR' | 'IFR' | 'LIFR' | null;
}

export interface Taf {
  station: MetarStation;
  issuedAt: number;
  raw: string;
}

export interface LocalStationObservation {
  id: string;
  name: string;
  network: 'ITALIA_METEO_NETWORK' | 'SYNOPTIC';
  latitude?: number;
  longitude?: number;
  distanceKm: number;
  altitudeM: number | null;
  observedAt: number;
  windKmh: number | null;
  gustKmh: number | null;
  windDirDeg: number | null;
  temperatureC: number | null;
  humidityPct: number | null;
  pressureHpa: number | null;
  rainRateMmH: number | null;
  attribution: string;
}

export interface GnssEstimate {
  epochMs: number;
  maskDeg: number;
  visible: Record<Constellation, number>;
  total: number;
  quality: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR';
  source: 'sgp4' | 'statistical';
}

export type UasClass = 'C0' | 'C1' | 'C2' | 'C3' | 'C4' | 'LEGACY';

export type DroneSeries =
  | 'MINI'
  | 'LITO'
  | 'NEO'
  | 'FLIP'
  | 'AIR'
  | 'MAVIC'
  | 'AVATA'
  | 'MATRICE'
  | 'OTHER';

export interface DroneSpec {
  id: string;
  brand: 'DJI';
  name: string;
  series: DroneSeries;
  uasClass: UasClass | null;
  takeoffWeightG: number;
  maxWindResistanceMs: number;
  maxHorizontalSpeedMs: number | null;
  maxServiceCeilingM: number | null;
  operatingTempC: [number, number];
  maxFlightTimeMin: number | null;
  gnss: Constellation[];
  ipRating: string | null;
  imageUrl?: string;
  sourceUrl: string;
  verifiedAt: string;
}

export interface DroneCatalog {
  schemaVersion: 1;
  updatedAt: string;
  drones: DroneSpec[];
}

export interface FlightLimits {
  maxWindKmh: number;
  maxGustKmh: number;
  maxKp: number;
  maxPrecipProbabilityPct: number;
  maxPrecipMm: number;
  minVisibilityM: number;
  minTempC: number;
  maxTempC: number;
  minDewSpreadC: number;
  minSatellites: number;
  minCloudBaseMarginM: number;
  cautionRatio: number;
  maxServiceCeilingM: number | null;
  maxHorizontalSpeedKmh: number | null;
  constellations: Constellation[];
}

export interface DroneProfile {
  id: string;
  specId: string | null;
  nickname?: string;
  overrides: Partial<FlightLimits>;
}

export type CheckKey =
  | 'wind'
  | 'gust'
  | 'kp'
  | 'precipProb'
  | 'precipMm'
  | 'visibility'
  | 'tempLow'
  | 'tempHigh'
  | 'dewSpread'
  | 'icing'
  | 'satellites'
  | 'cloudBase'
  | 'daylight'
  | 'storm'
  | 'altitudeLegal'
  | 'ceiling'
  | 'rthMargin'
  | 'convection'
  | 'modelDivergence'
  | 'liveWindOverride';

export interface CheckResult {
  key: CheckKey;
  status: FlightStatus;
  value: number | null;
  limit: number | null;
  headroom: number | null;
  message: string;
}

export interface FlightVerdict {
  status: FlightStatus;
  altitude: AltitudeAGL;
  epochMs: number;
  checks: CheckResult[];
  blocking: CheckResult[];
}

export interface FlyableWindow {
  startMs: number;
  endMs: number;
  status: Exclude<FlightStatus, 'NO_GO'>;
  durationHours: number;
  minWindKmh: number | null;
  maxWindKmh: number | null;
  maxGustKmh: number | null;
  maxPrecipProbPct: number | null;
  recommendedMaxAltitudeM?: AltitudeAGL | null;
  recommendedMaxAltitudeStatus?: Exclude<FlightStatus, 'NO_GO'>;
  qualityScore?: number;
  cautionReason?: string;
}

export interface Spot {
  id: string;
  name: string;
  point: GeoPoint;
  notes?: string;
  createdAt: number;
}

export interface Settings {
  windUnit: WindUnit;
  activeProfileId: string;
  profiles: DroneProfile[];
  defaultAltitude: AltitudeAGL;
  terrain: TerrainClass;
  autoTerrain: boolean;
  gnssMaskDeg: 10 | 20 | 30;
  conservativeGusts: boolean;
  enableMetar: boolean;
  openAipKeyStored: boolean;
  hapticsEnabled: boolean;
}
