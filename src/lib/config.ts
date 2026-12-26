/**
 * Runtime config from EXPO_PUBLIC_* env vars.
 *
 * Expo's Babel plugin inlines these at bundle time, but ONLY when they are
 * accessed as direct `process.env.EXPO_PUBLIC_*` members — never destructure
 * or read `process.env` dynamically, or the value will be undefined at runtime.
 */
export const MQTT_URL: string = process.env.EXPO_PUBLIC_MQTT_URL ?? '';
export const CAR_ID: string = process.env.EXPO_PUBLIC_MQTT_CAR_ID ?? 'car-001';
