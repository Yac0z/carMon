/**
 * Zod schemas for the MQTT contract.
 * Every incoming MQTT message must be validated against these schemas
 * before entering application state. Invalid payloads are ignored and logged.
 */

import { z } from 'zod';

/** ISO 8601 timestamp (epoch ms or ISO string) */
const TimestampSchema = z.union([z.number().int().positive(), z.string().datetime()]);

/** Car telemetry: speed, fuel/battery, temperature, location */
export const TelemetrySchema = z.object({
  carId: z.string().min(1),
  ts: TimestampSchema,
  speed: z.number().nonnegative().nullable(),
  fuelPercent: z.number().min(0).max(100).nullable(),
  batteryPercent: z.number().min(0).max(100).nullable(),
  engineTempC: z.number().nullable(),
  cabinTempC: z.number().nullable(),
  lat: z.number().min(-90).max(90).nullable(),
  lon: z.number().min(-180).max(180).nullable(),
  odometerKm: z.number().nonnegative().nullable(),
});
export type Telemetry = z.infer<typeof TelemetrySchema>;

/** Car state: doors, windows, locks, engine */
export const DoorStateSchema = z.object({
  locked: z.boolean(),
  closed: z.boolean(),
  windowPosition: z.number().min(0).max(100).nullable(),
});

export const StateSchema = z.object({
  carId: z.string().min(1),
  ts: TimestampSchema,
  engineRunning: z.boolean(),
  doors: z.object({
    frontLeft: DoorStateSchema,
    frontRight: DoorStateSchema,
    rearLeft: DoorStateSchema,
    rearRight: DoorStateSchema,
    trunk: DoorStateSchema.omit({ windowPosition: true }),
    hood: DoorStateSchema.omit({ windowPosition: true }),
  }),
  climate: z
    .object({
      targetTempC: z.number().nullable(),
      fanSpeed: z.number().min(0).max(100).nullable(),
      acOn: z.boolean().nullable(),
    })
    .nullable(),
  lights: z
    .object({
      headlights: z.boolean(),
      highBeams: z.boolean(),
      hazards: z.boolean(),
      interior: z.boolean(),
    })
    .nullable(),
});
export type CarState = z.infer<typeof StateSchema>;

/** Availability (online/offline) - Last Will */
export const AvailabilitySchema = z.object({
  carId: z.string().min(1),
  online: z.boolean(),
  ts: TimestampSchema,
});
export type Availability = z.infer<typeof AvailabilitySchema>;

/** Command from app to car */
export const CommandActionSchema = z.enum([
  'lock.set',
  'window.set',
  'engine.start',
  'engine.stop',
  'trunk.open',
  'climate.set',
  'lights.set',
  'horn.trigger',
]);

export const CommandParamsSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('lock.set'), params: z.object({ locked: z.boolean() }) }),
  z.object({
    action: z.literal('window.set'),
    params: z.object({ window: z.enum(['frontLeft', 'frontRight', 'rearLeft', 'rearRight']), position: z.number().min(0).max(100) }),
  }),
  z.object({ action: z.literal('engine.start'), params: z.object({}) }),
  z.object({ action: z.literal('engine.stop'), params: z.object({}) }),
  z.object({ action: z.literal('trunk.open'), params: z.object({}) }),
  z.object({
    action: z.literal('climate.set'),
    params: z.object({ targetTempC: z.number().min(16).max(30), fanSpeed: z.number().min(0).max(100), acOn: z.boolean() }),
  }),
  z.object({
    action: z.literal('lights.set'),
    params: z.object({ headlights: z.boolean().optional(), highBeams: z.boolean().optional(), hazards: z.boolean().optional(), interior: z.boolean().optional() }),
  }),
  z.object({ action: z.literal('horn.trigger'), params: z.object({ durationMs: z.number().int().positive().optional() }) }),
]);

export const CommandSchema = z.object({
  id: z.string().uuid(),
  action: CommandActionSchema,
  params: z.unknown(),
  ts: TimestampSchema,
  expiresAt: z.number().int().positive(),
});
export type Command = z.infer<typeof CommandSchema>;

/** Command acknowledgement from car */
export const AckStatusSchema = z.enum(['accepted', 'done', 'rejected']);
export const AckSchema = z.object({
  commandId: z.string().uuid(),
  status: AckStatusSchema,
  reason: z.string().nullable(),
  ts: TimestampSchema,
});
export type Ack = z.infer<typeof AckSchema>;

/** Topic map for easy subscription */
export const TOPICS = {
  telemetry: (carId: string) => `car/${carId}/telemetry`,
  state: (carId: string) => `car/${carId}/state`,
  availability: (carId: string) => `car/${carId}/availability`,
  command: (carId: string) => `car/${carId}/command`,
  ack: (carId: string) => `car/${carId}/command/ack`,
} as const;

/** Validate a payload against a schema; returns parsed data or throws */
export function validate<T>(schema: z.ZodSchema<T>, payload: unknown, topic: string): T {
  const result = schema.safeParse(payload);
  if (!result.success) {
    console.warn(`[MQTT] Invalid payload on ${topic}:`, result.error.flatten());
    throw result.error;
  }
  return result.data;
}