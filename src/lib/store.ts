/**
 * Zustand store for car data. Transports push validated payloads here;
 * the UI reads from the store only (never directly from MQTT).
 *
 * Command lifecycle (sending → accepted → done/rejected/timeout) also lives
 * here so it can be driven by MQTT ack events rather than React effects.
 */

import { create } from 'zustand';

import {
  TOPICS,
  validate,
  AckSchema,
  AvailabilitySchema,
  StateSchema,
  TelemetrySchema,
  type Ack,
  type Availability,
  type CarState,
  type Telemetry,
} from '@/lib/schemas';
import { toast } from '@/lib/toast';
import { logger } from '@/lib/logger';

export type CarStatus = 'online' | 'offline' | 'connecting';
export type CommandStatus = 'idle' | 'sending' | 'accepted' | 'done' | 'rejected' | 'timeout';

export interface PendingCommand {
  id: string;
  action: string;
  successLabel: string;
  /** Optional UI tag (e.g. 'lock' / 'unlock') so the right button can show progress. */
  tag?: string;
  /** Command params (e.g. `{ locked }` for lock.set) — used to mirror the applied outcome. */
  params?: unknown;
  status: CommandStatus;
}

/** How long to wait for the car to confirm before declaring a timeout. */
const ACK_TIMEOUT_MS = 8000;

/** Doors that carry a `windowPosition` (trunk/hood do not). */
const WINDOW_KEYS = ['frontLeft', 'frontRight', 'rearLeft', 'rearRight'] as const;
type WindowKey = (typeof WINDOW_KEYS)[number];

/**
 * Timers live at module scope (not inside a React hook) so a command cannot
 * get stuck in `sending` if the screen unmounts before the ack arrives.
 * Keyed by command id so overlapping/stale timers can never cross-talk.
 */
const commandTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearCommandTimer(id: string) {
  const timer = commandTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    commandTimers.delete(id);
  }
}

function armCommandTimer(id: string, onTimeout: (id: string) => void) {
  clearCommandTimer(id);
  const timer = setTimeout(() => {
    commandTimers.delete(id);
    onTimeout(id);
  }, ACK_TIMEOUT_MS);
  commandTimers.set(id, timer);
}

interface CarDataState {
  status: CarStatus;
  telemetry: Telemetry | null;
  state: CarState | null;
  availability: Availability | null;
  lastAck: Ack | null;
  lastUpdateTs: number | null;
  lastUpdateAgeMs: number;
  pendingCommand: PendingCommand | null;

  setStatus: (status: CarStatus) => void;
  setTelemetry: (raw: unknown) => void;
  setState: (raw: unknown) => void;
  setAvailability: (raw: unknown) => void;
  setAck: (raw: unknown) => void;
  startCommand: (cmd: {
    id: string;
    action: string;
    successLabel: string;
    tag?: string;
    params?: unknown;
  }) => void;
  failCommand: (id: string) => void;
  /** Mirror an applied lock change into the cached vehicle state. */
  applyLockChange: (locked: boolean) => void;
  /**
   * Mirror the applied outcome of a `done` command into the cached vehicle
   * state. The `done` ack is authoritative (the car confirmed it applied the
   * command), so this keeps the UI correct even when the follow-up `state`
   * message is delayed, reordered or missed.
   */
  applyCommandResult: (action: string, params: unknown) => void;
}

/** Normalise a timestamp union (epoch ms number or ISO string) to epoch ms. */
function toEpochMs(ts: number | string): number {
  return typeof ts === 'number' ? ts : new Date(ts).getTime();
}

export const useCarStore = create<CarDataState>((set, get) => ({
  status: 'offline',
  telemetry: null,
  state: null,
  availability: null,
  lastAck: null,
  lastUpdateTs: null,
  lastUpdateAgeMs: 0,
  pendingCommand: null,

  setStatus: (status) => {
    logger.info('car status', status);
    set({ status });
  },

  setTelemetry: (raw) => {
    try {
      const data = validate(TelemetrySchema, raw, TOPICS.telemetry('*'));
      const ts = toEpochMs(data.ts);
      set({ telemetry: data, lastUpdateTs: ts, lastUpdateAgeMs: Date.now() - ts });
    } catch {
      /* invalid payload already logged by validate */
    }
  },

  setState: (raw) => {
    try {
      const data = validate(StateSchema, raw, TOPICS.state('*'));
      logger.info('state updated', data);
      set({ state: data, lastUpdateTs: toEpochMs(data.ts) });
    } catch (err) {
      logger.warn('state invalid', err);
    }
  },

  setAvailability: (raw) => {
    try {
      const data = validate(AvailabilitySchema, raw, TOPICS.availability('*'));
      set({
        availability: data,
        status: data.online ? 'online' : 'offline',
      });
    } catch {
      /* ignore invalid */
    }
  },

  setAck: (raw) => {
    try {
      const data = validate(AckSchema, raw, TOPICS.ack('*'));
      set({ lastAck: data });

      const pending = get().pendingCommand;
      if (!pending || pending.id !== data.commandId) return;

      // Monotonic transitions only: a late/duplicate ack must never regress a
      // command that has already finished (done / rejected / timeout).
      if (data.status === 'accepted') {
        if (pending.status !== 'sending') {
          logger.warn('ack ignored — not sending', pending.id, pending.status);
          return;
        }
        set({ pendingCommand: { ...pending, status: 'accepted' } });
        logger.info('pending → accepted', pending.id);
        toast.info('Car accepted — applying…');
        return;
      }

      if (pending.status !== 'sending' && pending.status !== 'accepted') {
        logger.warn('ack ignored — stale', data.status, pending.id, pending.status);
        return;
      }

      if (data.status === 'done') {
        clearCommandTimer(pending.id);
        set({ pendingCommand: { ...pending, status: 'done' } });
        logger.info('pending → done', pending.id);

        // The `done` ack means the car actually applied the command. Mirror the
        // outcome into cached state so the UI reflects it immediately even if a
        // subsequent state-topic update is missed.
        get().applyCommandResult(pending.action, pending.params);

        toast.success(pending.successLabel);
      } else if (data.status === 'rejected') {
        clearCommandTimer(pending.id);
        set({ pendingCommand: { ...pending, status: 'rejected' } });
        logger.warn('command rejected', pending.id, data.reason);
        toast.error(data.reason ? `Rejected: ${data.reason}` : 'Command rejected by car');
      }
    } catch (err) {
      logger.error('ack validation failed', err);
    }
  },

  startCommand: ({ id, action, successLabel, tag, params }) => {
    // Defensive: drop any timer from a previous command before replacing it.
    const previous = get().pendingCommand;
    if (previous) clearCommandTimer(previous.id);

    set({ pendingCommand: { id, action, successLabel, tag, params, status: 'sending' } });
    logger.info('command sent', { id, action, successLabel, tag, params });
    toast.info('Command sent — waiting for car…');
    armCommandTimer(id, (timedOutId) => get().failCommand(timedOutId));
  },

  failCommand: (id) => {
    const pending = get().pendingCommand;
    if (!pending || pending.id !== id) return;
    if (pending.status !== 'sending' && pending.status !== 'accepted') return;
    clearCommandTimer(id);
    set({ pendingCommand: { ...pending, status: 'timeout' } });
    logger.warn('command timed out', id);
    toast.error('No response from the car');
  },

  applyLockChange: (locked) => {
    const state = get().state;
    if (!state) return;
    set({
      state: {
        ...state,
        doors: {
          frontLeft: { ...state.doors.frontLeft, locked },
          frontRight: { ...state.doors.frontRight, locked },
          rearLeft: { ...state.doors.rearLeft, locked },
          rearRight: { ...state.doors.rearRight, locked },
          trunk: { ...state.doors.trunk, locked },
          hood: { ...state.doors.hood, locked },
        },
      },
    });
  },

  applyCommandResult: (action, rawParams) => {
    const state = get().state;
    // Nothing to mirror into until the car has published its state once. The
    // retained state message on connect normally guarantees this.
    if (!state) return;

    const params = (rawParams ?? {}) as Record<string, unknown>;

    switch (action) {
      case 'lock.set': {
        get().applyLockChange(params.locked === true);
        return;
      }

      case 'engine.start':
        set({ state: { ...state, engineRunning: true } });
        return;

      case 'engine.stop':
        set({ state: { ...state, engineRunning: false } });
        return;

      case 'trunk.open':
        set({
          state: {
            ...state,
            doors: {
              ...state.doors,
              trunk: { ...state.doors.trunk, locked: false, closed: false },
            },
          },
        });
        return;

      case 'window.set': {
        const windowKey = params.window;
        const position = params.position;
        if (typeof position !== 'number') return;
        if (!WINDOW_KEYS.includes(windowKey as WindowKey)) return;
        const key = windowKey as WindowKey;
        const clamped = Math.max(0, Math.min(100, Math.round(position)));
        set({
          state: {
            ...state,
            doors: {
              ...state.doors,
              [key]: { ...state.doors[key], windowPosition: clamped, closed: clamped === 0 },
            },
          },
        });
        return;
      }

      case 'climate.set': {
        const current = state.climate ?? { targetTempC: null, fanSpeed: null, acOn: null };
        set({
          state: {
            ...state,
            climate: {
              targetTempC:
                typeof params.targetTempC === 'number'
                  ? params.targetTempC
                  : current.targetTempC,
              fanSpeed:
                typeof params.fanSpeed === 'number' ? params.fanSpeed : current.fanSpeed,
              acOn: typeof params.acOn === 'boolean' ? params.acOn : current.acOn,
            },
          },
        });
        return;
      }

      case 'lights.set': {
        const current = state.lights ?? {
          headlights: false,
          highBeams: false,
          hazards: false,
          interior: false,
        };
        set({
          state: {
            ...state,
            lights: {
              headlights:
                typeof params.headlights === 'boolean' ? params.headlights : current.headlights,
              highBeams:
                typeof params.highBeams === 'boolean' ? params.highBeams : current.highBeams,
              hazards: typeof params.hazards === 'boolean' ? params.hazards : current.hazards,
              interior:
                typeof params.interior === 'boolean' ? params.interior : current.interior,
            },
          },
        });
        return;
      }

      // horn.trigger does not change durable state.
      default:
        return;
    }
  },
}));
