import { z } from 'zod';

export const ConstellationSchema = z.enum(['GPS', 'GALILEO', 'GLONASS', 'BEIDOU']);

export const DroneSpecSchema = z.object({
  id: z.string().min(1),
  brand: z.literal('DJI'),
  name: z.string().min(1),
  series: z.enum([
    'MINI',
    'LITO',
    'NEO',
    'FLIP',
    'AIR',
    'MAVIC',
    'AVATA',
    'MATRICE',
    'OTHER',
  ]),
  uasClass: z.enum(['C0', 'C1', 'C2', 'C3', 'C4', 'LEGACY']).nullable(),
  takeoffWeightG: z.number().positive(),
  maxWindResistanceMs: z.number().positive(),
  maxHorizontalSpeedMs: z.number().positive().nullable(),
  maxServiceCeilingM: z.number().positive().nullable(),
  operatingTempC: z.tuple([z.number(), z.number()]),
  maxFlightTimeMin: z.number().positive().nullable(),
  gnss: z.array(ConstellationSchema),
  ipRating: z.string().nullable(),
  imageUrl: z.string().url().optional(),
  sourceUrl: z.string().url(),
  verifiedAt: z.string().min(1),
});

export const DroneCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  updatedAt: z.string().min(1),
  drones: z.array(DroneSpecSchema).min(1),
});

export const OpenMeteoRawSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  elevation: z.number().optional().default(0),
  timezone: z.string().optional().default('Europe/Rome'),
  hourly: z
    .object({
      time: z.array(z.string()),
    })
    .catchall(z.union([z.array(z.number().nullable()), z.array(z.string())])),
  minutely_15: z
    .object({
      time: z.array(z.string()),
    })
    .catchall(z.union([z.array(z.number().nullable()), z.array(z.string())]))
    .optional(),
});

export type OpenMeteoRaw = z.infer<typeof OpenMeteoRawSchema>;

export const GeocodingResponseSchema = z.object({
  results: z
    .array(
      z.object({
        id: z.number(),
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        elevation: z.number().optional(),
        admin1: z.string().optional(),
        admin2: z.string().optional(),
        country_code: z.string().optional(),
      })
    )
    .optional()
    .default([]),
});

export const NoaaKpRowArraySchema = z.array(z.union([z.string(), z.number(), z.null()]));

export const NoaaKpObjectSchema = z.object({
  time_tag: z.string(),
  kp_index: z.union([z.number(), z.string()]).optional(),
  kp: z.union([z.number(), z.string()]).optional(),
  Kp: z.union([z.number(), z.string()]).optional(),
  observed: z.string().optional(),
});

export const AviationWeatherMetarSchema = z.object({
  icaoId: z.string(),
  obsTime: z.number().optional(),
  reportTime: z.string().optional(),
  rawOb: z.string().optional().default(''),
  wdir: z.union([z.number(), z.string()]).nullable().optional(),
  wspd: z.number().nullable().optional(),
  wgst: z.number().nullable().optional(),
  visib: z.union([z.number(), z.string()]).nullable().optional(),
  temp: z.number().nullable().optional(),
  dewp: z.number().nullable().optional(),
  altim: z.number().nullable().optional(),
  fltCat: z.enum(['VFR', 'MVFR', 'IFR', 'LIFR']).nullable().optional(),
  clouds: z
    .array(
      z.object({
        cover: z.string(),
        base: z.number().nullable().optional(),
      })
    )
    .optional()
    .default([]),
});
