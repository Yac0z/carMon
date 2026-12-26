import { useEffect } from 'react';

import { connectMqtt } from '@/lib/mqttClient';
import { useSettingsStore } from '@/lib/settings';

/**
 * Keeps a single MQTT connection in sync with the persisted settings.
 *
 * The connection lives for the whole app session (the root layout never
 * unmounts), so this hook intentionally does not disconnect on every render.
 * When the user saves new settings, the URL/carId change and `connectMqtt`
 * swaps the underlying client.
 */
export function useMqtt() {
  const url = useSettingsStore((s) => s.url);
  const carId = useSettingsStore((s) => s.carId);
  const loaded = useSettingsStore((s) => s.loaded);
  const load = useSettingsStore((s) => s.load);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!loaded) return;
    if (!url) {
      console.warn('[mqtt] broker URL is empty — set it in Settings');
      return;
    }
    console.log('[mqtt] connecting to', url, 'car', carId);
    connectMqtt(url, carId);
  }, [loaded, url, carId]);
}
