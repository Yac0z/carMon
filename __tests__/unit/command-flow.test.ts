/**
 * Command lifecycle / race-condition tests.
 *
 * These exercise the store directly (the hook is a thin guard on top) to prove:
 *  - ack transitions are monotonic (late/duplicate acks can't regress state)
 *  - acks for a different command id are ignored
 *  - timeouts are armed and cleared correctly
 *  - replacing a command (defensive path) can't be corrupted by the old ack
 */

import { useCarStore } from '@/lib/store';

jest.mock('@/lib/toast', () => ({
  toast: { info: jest.fn(), success: jest.fn(), error: jest.fn() },
}));

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

function ack(commandId: string, status: 'accepted' | 'done' | 'rejected', reason: string | null = null) {
  return { commandId, status, reason, ts: Date.now() };
}

function start(id: string, tag: 'lock' | 'unlock' = 'lock', locked = true) {
  useCarStore.getState().startCommand({
    id,
    action: 'lock.set',
    successLabel: tag === 'lock' ? 'Car locked' : 'Car unlocked',
    tag,
    params: { locked },
  });
}

const statusOf = () => useCarStore.getState().pendingCommand?.status;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllTimers();
  useCarStore.setState({ pendingCommand: null, lastAck: null, state: null });
});

afterEach(() => {
  jest.useRealTimers();
});

test('accepted then done resolves the command', () => {
  start(ID_A);
  expect(statusOf()).toBe('sending');

  useCarStore.getState().setAck(ack(ID_A, 'accepted'));
  expect(statusOf()).toBe('accepted');

  useCarStore.getState().setAck(ack(ID_A, 'done'));
  expect(statusOf()).toBe('done');
});

test('a late accepted ack cannot regress a done command', () => {
  start(ID_A);
  useCarStore.getState().setAck(ack(ID_A, 'done'));
  expect(statusOf()).toBe('done');

  useCarStore.getState().setAck(ack(ID_A, 'accepted'));
  expect(statusOf()).toBe('done');
});

test('a duplicate done ack does not re-trigger anything', () => {
  start(ID_A);
  useCarStore.getState().setAck(ack(ID_A, 'done'));
  useCarStore.getState().setAck(ack(ID_A, 'done'));
  expect(statusOf()).toBe('done');
});

test('acks for a different command id are ignored', () => {
  start(ID_A);
  useCarStore.getState().setAck(ack(ID_B, 'done'));
  expect(statusOf()).toBe('sending');
});

test('replacing the pending command ignores the old command ack', () => {
  start(ID_A, 'lock');
  start(ID_B, 'unlock');
  expect(useCarStore.getState().pendingCommand?.id).toBe(ID_B);

  useCarStore.getState().setAck(ack(ID_A, 'done'));
  expect(statusOf()).toBe('sending');
  expect(useCarStore.getState().pendingCommand?.id).toBe(ID_B);

  useCarStore.getState().setAck(ack(ID_B, 'done'));
  expect(statusOf()).toBe('done');
  expect(useCarStore.getState().pendingCommand?.id).toBe(ID_B);
});

test('times out after the ack window', () => {
  start(ID_A);
  jest.advanceTimersByTime(7999);
  expect(statusOf()).toBe('sending');

  jest.advanceTimersByTime(1);
  expect(statusOf()).toBe('timeout');
});

test('done clears the timeout so it cannot later flip to timeout', () => {
  start(ID_A);
  useCarStore.getState().setAck(ack(ID_A, 'done'));

  jest.advanceTimersByTime(20000);
  expect(statusOf()).toBe('done');
});

test('a late done ack after a timeout does not override the timeout', () => {
  start(ID_A);
  jest.advanceTimersByTime(8000);
  expect(statusOf()).toBe('timeout');

  useCarStore.getState().setAck(ack(ID_A, 'done'));
  expect(statusOf()).toBe('timeout');
});

test('done for a lock command mirrors the applied lock into vehicle state', () => {
  useCarStore.setState({
    state: {
      carId: 'car-001',
      ts: Date.now(),
      engineRunning: false,
      doors: {
        frontLeft: { locked: true, closed: true, windowPosition: 0 },
        frontRight: { locked: true, closed: true, windowPosition: 0 },
        rearLeft: { locked: true, closed: true, windowPosition: 0 },
        rearRight: { locked: true, closed: true, windowPosition: 0 },
        trunk: { locked: true, closed: true },
        hood: { locked: true, closed: true },
      },
      climate: null,
      lights: null,
    },
  } as never);

  // Unlock
  start(ID_A, 'unlock', false);
  useCarStore.getState().setAck(ack(ID_A, 'done'));
  expect(useCarStore.getState().state?.doors.frontLeft.locked).toBe(false);

  // Lock again
  start(ID_B, 'lock', true);
  useCarStore.getState().setAck(ack(ID_B, 'done'));
  expect(useCarStore.getState().state?.doors.frontLeft.locked).toBe(true);
});

function baseState() {
  return {
    carId: 'car-001',
    ts: Date.now(),
    engineRunning: false,
    doors: {
      frontLeft: { locked: true, closed: true, windowPosition: 0 },
      frontRight: { locked: true, closed: true, windowPosition: 0 },
      rearLeft: { locked: true, closed: true, windowPosition: 0 },
      rearRight: { locked: true, closed: true, windowPosition: 0 },
      trunk: { locked: true, closed: true },
      hood: { locked: true, closed: true },
    },
    climate: { targetTempC: 22, fanSpeed: 40, acOn: false },
    lights: { headlights: false, highBeams: false, hazards: false, interior: false },
  };
}

function startAction(id: string, action: string, params: unknown) {
  useCarStore.getState().startCommand({ id, action, successLabel: action, params });
}

test('done for engine.start / engine.stop mirrors engineRunning', () => {
  useCarStore.setState({ state: baseState() as never });

  startAction(ID_A, 'engine.start', {});
  useCarStore.getState().setAck(ack(ID_A, 'done'));
  expect(useCarStore.getState().state?.engineRunning).toBe(true);

  startAction(ID_B, 'engine.stop', {});
  useCarStore.getState().setAck(ack(ID_B, 'done'));
  expect(useCarStore.getState().state?.engineRunning).toBe(false);
});

test('done for window.set mirrors the position and closed flag', () => {
  useCarStore.setState({ state: baseState() as never });

  startAction(ID_A, 'window.set', { window: 'frontRight', position: 50 });
  useCarStore.getState().setAck(ack(ID_A, 'done'));

  const door = useCarStore.getState().state?.doors.frontRight;
  expect(door?.windowPosition).toBe(50);
  expect(door?.closed).toBe(false);

  startAction(ID_B, 'window.set', { window: 'frontRight', position: 0 });
  useCarStore.getState().setAck(ack(ID_B, 'done'));
  expect(useCarStore.getState().state?.doors.frontRight.closed).toBe(true);
});

test('done for climate.set mirrors the climate settings', () => {
  useCarStore.setState({ state: baseState() as never });

  startAction(ID_A, 'climate.set', { targetTempC: 26, fanSpeed: 70, acOn: true });
  useCarStore.getState().setAck(ack(ID_A, 'done'));

  expect(useCarStore.getState().state?.climate).toEqual({
    targetTempC: 26,
    fanSpeed: 70,
    acOn: true,
  });
});

test('done for lights.set merges only the provided lights', () => {
  useCarStore.setState({ state: baseState() as never });

  startAction(ID_A, 'lights.set', { headlights: true });
  useCarStore.getState().setAck(ack(ID_A, 'done'));

  expect(useCarStore.getState().state?.lights).toEqual({
    headlights: true,
    highBeams: false,
    hazards: false,
    interior: false,
  });
});

test('done for trunk.open marks the trunk open and unlocked', () => {
  useCarStore.setState({ state: baseState() as never });

  startAction(ID_A, 'trunk.open', {});
  useCarStore.getState().setAck(ack(ID_A, 'done'));

  const trunk = useCarStore.getState().state?.doors.trunk;
  expect(trunk?.closed).toBe(false);
  expect(trunk?.locked).toBe(false);
});
