import { useCallback } from 'react';

import { publishCommand } from '@/lib/mqttClient';
import { useCarStore } from '@/lib/store';
import { toast } from '@/lib/toast';

/**
 * Thin wrapper around the command lifecycle stored in `useCarStore`.
 *
 * Commands are serialized: while one is `sending`/`accepted` a new request is
 * rejected. The guard reads the store synchronously (not the rendered props),
 * so even a second tap in the same frame — before React re-renders the
 * disabled button — cannot publish a second command.
 *
 * Timeouts are armed inside the store (keyed by command id), so unmounting the
 * screen can never strand a command in `sending`.
 */
export function useCommand(carId: string) {
  const pendingCommand = useCarStore((s) => s.pendingCommand);
  const startCommand = useCarStore((s) => s.startCommand);

  const send = useCallback(
    (action: string, params: unknown, successLabel: string, tag?: string) => {
      const current = useCarStore.getState().pendingCommand;
      if (current && (current.status === 'sending' || current.status === 'accepted')) {
        toast.info('Command in progress — please wait');
        return null;
      }

      const id = publishCommand(carId, action, params);
      if (!id) {
        toast.error('Not connected to the car');
        return null;
      }

      startCommand({ id, action, successLabel, tag, params });
      return id;
    },
    [carId, startCommand],
  );

  const status = pendingCommand?.status ?? 'idle';
  const isBusy = status === 'sending' || status === 'accepted';

  return { send, status, pending: pendingCommand, isBusy };
}
