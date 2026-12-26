import { AckSchema, TelemetrySchema } from '@/lib/schemas';

describe('MQTT schemas', () => {
  it('validates a telemetry payload', () => {
    const sample = {
      carId: 'car-001',
      ts: Date.now(),
      speed: 60,
      fuelPercent: 50,
      batteryPercent: null,
      engineTempC: 90,
      cabinTempC: 22,
      lat: 48.8,
      lon: 2.3,
      odometerKm: 12000,
    };
    expect(TelemetrySchema.safeParse(sample).success).toBe(true);
  });

  it('rejects telemetry with missing carId', () => {
    expect(TelemetrySchema.safeParse({}).success).toBe(false);
  });

  it('validates an ack payload', () => {
    const ack = { commandId: '3fa85f64-5717-4562-b3fc-2c963f66afa6', status: 'done', reason: null, ts: Date.now() };
    expect(AckSchema.safeParse(ack).success).toBe(true);
  });
});
