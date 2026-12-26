/**
 * Runtime connection settings, persisted in the device's secure storage.
 *
 * The broker URL and car id come from `EXPO_PUBLIC_*` env vars as defaults, but
 * the user can override them at runtime from the Settings screen. Values are
 * stored with `expo-secure-store` (encrypted, backed by the Android Keystore).
 *
 * `useMqtt` subscribes to this store, so saving new settings reconnects the
 * MQTT client without rebuilding the app.
 */

import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

import { CAR_ID, MQTT_URL } from '@/lib/config';
import { logger } from '@/lib/logger';
import { validateBrokerUrl, validateCarId } from '@/lib/settings-validation';

const KEY_URL = 'carmon.mqttUrl';
const KEY_CAR = 'carmon.carId';

export const DEFAULT_SETTINGS = { url: MQTT_URL, carId: CAR_ID } as const;

export interface SettingsValues {
  url: string;
  carId: string;
}

interface SettingsState extends SettingsValues {
  /** True once secure storage has been read (or failed). */
  loaded: boolean;
  load: () => Promise<void>;
  save: (next: SettingsValues) => Promise<void>;
  reset: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  url: MQTT_URL,
  carId: CAR_ID,
  loaded: false,

  load: async () => {
    if (get().loaded) return;
    try {
      const [storedUrl, storedCar] = await Promise.all([
        SecureStore.getItemAsync(KEY_URL),
        SecureStore.getItemAsync(KEY_CAR),
      ]);
      // Re-validate on load: older builds persisted URLs without `:9001`,
      // which would otherwise keep failing until the user re-saved settings.
      const urlCheck = storedUrl ? validateBrokerUrl(storedUrl) : null;
      set({
        url: urlCheck?.ok ? urlCheck.value : MQTT_URL,
        carId: storedCar ?? CAR_ID,
        loaded: true,
      });
      logger.info('settings loaded', {
        source: storedUrl ? 'secure-storage' : 'env-default',
        carId: storedCar ?? CAR_ID,
      });
    } catch (err) {
      logger.warn('settings load failed — using defaults', err);
      set({ loaded: true });
    }
  },

  save: async ({ url, carId }) => {
    const urlCheck = validateBrokerUrl(url);
    if (!urlCheck.ok) throw new Error(urlCheck.reason);
    const carCheck = validateCarId(carId);
    if (!carCheck.ok) throw new Error(carCheck.reason);

    await SecureStore.setItemAsync(KEY_URL, urlCheck.value);
    await SecureStore.setItemAsync(KEY_CAR, carCheck.value);

    set({ url: urlCheck.value, carId: carCheck.value });
    logger.info('settings saved', { url: urlCheck.value, carId: carCheck.value });
  },

  reset: async () => {
    await SecureStore.deleteItemAsync(KEY_URL);
    await SecureStore.deleteItemAsync(KEY_CAR);
    set({ url: MQTT_URL, carId: CAR_ID });
    logger.info('settings reset to defaults', DEFAULT_SETTINGS);
  },
}));
