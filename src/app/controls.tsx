import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Colors, Radius, Spacing } from '@/constants/theme';
import { useCommand } from '@/hooks/useCommand';
import { useNow } from '@/hooks/useNow';
import { CAR_ID } from '@/lib/config';
import { useCarStore } from '@/lib/store';

const WINDOWS = [
  { key: 'frontLeft', label: 'Front left' },
  { key: 'frontRight', label: 'Front right' },
  { key: 'rearLeft', label: 'Rear left' },
  { key: 'rearRight', label: 'Rear right' },
] as const;

const LIGHTS = [
  { key: 'headlights', label: 'Headlights', icon: 'bulb-outline' },
  { key: 'highBeams', label: 'High beams', icon: 'flash-outline' },
  { key: 'hazards', label: 'Hazards', icon: 'warning-outline' },
  { key: 'interior', label: 'Interior', icon: 'sunny-outline' },
] as const;

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export default function ControlsScreen() {
  const insets = useSafeAreaInsets();

  const status = useCarStore((s) => s.status);
  const state = useCarStore((s) => s.state);
  const availability = useCarStore((s) => s.availability);
  const lastUpdateTs = useCarStore((s) => s.lastUpdateTs);
  const { send, pending, isBusy } = useCommand(CAR_ID);
  const now = useNow();

  const ageSec = lastUpdateTs ? Math.max(0, Math.round((now - lastUpdateTs) / 1000)) : null;
  const stale = ageSec != null && ageSec > 30;
  const isOnline = status === 'online' && (availability?.online ?? true);
  const canCommand = isOnline && !isBusy && !stale;
  const busyTag = isBusy ? pending?.tag : undefined;

  const reason = !isOnline
    ? 'Connect to the car to enable controls.'
    : stale
      ? 'Live data is stale — controls unlock on the next update.'
      : isBusy
        ? 'Waiting for the car to confirm…'
        : 'Hold trunk, engine start and horn to confirm.';

  const statusLabel = isOnline ? 'ONLINE' : status === 'connecting' ? 'CONNECTING' : 'OFFLINE';
  const statusColor = isOnline
    ? Colors.dark.statusOnline
    : status === 'connecting'
      ? Colors.dark.statusWarning
      : Colors.dark.statusOffline;

  // ---- windows ----
  const sendWindow = (key: (typeof WINDOWS)[number]['key'], position: number, label: string) => {
    const text = position === 0 ? 'closed' : position === 100 ? 'opened' : 'half open';
    send('window.set', { window: key, position }, `${label} window ${text}`, `window:${key}`);
  };

  // ---- climate ----
  const climate = state?.climate;
  const temp = climate?.targetTempC ?? 22;
  const fan = climate?.fanSpeed ?? 40;
  const acOn = climate?.acOn ?? false;

  const setTemp = (next: number) => {
    const value = clamp(next, 16, 30);
    send('climate.set', { targetTempC: value, fanSpeed: fan, acOn }, `Climate set to ${value}°C`, 'climate');
  };
  const setFan = (next: number) => {
    const value = clamp(next, 0, 100);
    send('climate.set', { targetTempC: temp, fanSpeed: value, acOn }, `Fan set to ${value}%`, 'climate');
  };
  const toggleAc = () => {
    send(
      'climate.set',
      { targetTempC: temp, fanSpeed: fan, acOn: !acOn },
      !acOn ? 'A/C turned on' : 'A/C turned off',
      'climate',
    );
  };

  // ---- engine / trunk / horn ----
  const engineRunning = state?.engineRunning ?? false;
  const trunkOpen = state?.doors.trunk.closed === false;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + Spacing.three }]}
      showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <Ionicons name="options-outline" size={18} color={Colors.dark.accent} />
          <Text style={styles.title}>CONTROLS</Text>
        </View>
        <View
          style={[
            styles.pill,
            { borderColor: `${statusColor}66`, backgroundColor: `${statusColor}1A` },
          ]}>
          <View style={[styles.pillDot, { backgroundColor: statusColor }]} />
          <Text style={[styles.pillText, { color: statusColor }]}>{statusLabel}</Text>
        </View>
      </View>

      <Text style={[styles.reason, (!isOnline || stale) && styles.reasonWarn]}>{reason}</Text>

      {/* WINDOWS */}
      <Section title="WINDOWS">
        {WINDOWS.map((w) => (
          <WindowRow
            key={w.key}
            label={w.label}
            position={state?.doors[w.key].windowPosition ?? null}
            busy={busyTag === `window:${w.key}`}
            disabled={!canCommand}
            onSet={(position) => sendWindow(w.key, position, w.label)}
          />
        ))}
      </Section>

      {/* CLIMATE */}
      <Section
        title="CLIMATE"
        right={busyTag === 'climate' ? <ActivityIndicator size="small" color={Colors.dark.accent} /> : null}>
        <View style={styles.card}>
          <Stepper
            label="Target"
            value={`${Math.round(temp)}°C`}
            disabled={!canCommand}
            onDec={() => setTemp(temp - 1)}
            onInc={() => setTemp(temp + 1)}
          />
          <View style={styles.divider} />
          <Stepper
            label="Fan"
            value={`${Math.round(fan)}%`}
            disabled={!canCommand}
            onDec={() => setFan(fan - 20)}
            onInc={() => setFan(fan + 20)}
          />
          <View style={styles.divider} />
          <Pressable
            onPress={toggleAc}
            disabled={!canCommand}
            style={({ pressed }) => [
              styles.acRow,
              !canCommand && styles.disabled,
              pressed && styles.pressed,
            ]}>
            <Ionicons
              name="snow-outline"
              size={18}
              color={acOn ? Colors.dark.accent : Colors.dark.textSecondary}
            />
            <Text style={styles.rowLabel}>Air conditioning</Text>
            <View style={[styles.switch, acOn && styles.switchOn]}>
              <View style={[styles.knob, acOn && styles.knobOn]} />
            </View>
          </Pressable>
        </View>
      </Section>

      {/* LIGHTS */}
      <Section
        title="LIGHTS"
        right={busyTag === 'lights' ? <ActivityIndicator size="small" color={Colors.dark.accent} /> : null}>
        <View style={styles.card}>
          {LIGHTS.map((l, idx) => (
            <View key={l.key}>
              {idx > 0 ? <View style={styles.divider} /> : null}
              <ToggleRow
                label={l.label}
                icon={l.icon}
                value={state?.lights?.[l.key] ?? false}
                disabled={!canCommand}
                onToggle={() =>
                  send(
                    'lights.set',
                    { [l.key]: !(state?.lights?.[l.key] ?? false) },
                    `${l.label} ${state?.lights?.[l.key] ? 'off' : 'on'}`,
                    'lights',
                  )
                }
              />
            </View>
          ))}
        </View>
      </Section>

      {/* ENGINE */}
      <Section
        title="ENGINE"
        right={busyTag === 'engine' ? <ActivityIndicator size="small" color={Colors.dark.accent} /> : null}>
        <View style={styles.card}>
          <View style={styles.statusRow}>
            <Ionicons
              name="power-outline"
              size={18}
              color={engineRunning ? Colors.dark.statusOnline : Colors.dark.textSecondary}
            />
            <Text style={styles.rowLabel}>Engine</Text>
            <Text
              style={[
                styles.stateText,
                { color: engineRunning ? Colors.dark.statusOnline : Colors.dark.textSecondary },
              ]}>
              {engineRunning ? 'RUNNING' : 'OFF'}
            </Text>
          </View>
          <View style={styles.divider} />
          {engineRunning ? (
            <Pressable
              onPress={() => send('engine.stop', {}, 'Engine stopped', 'engine')}
              disabled={!canCommand}
              style={({ pressed }) => [
                styles.tapBtn,
                styles.tapDanger,
                !canCommand && styles.disabled,
                pressed && styles.pressed,
              ]}>
              <Ionicons name="stop-circle-outline" size={18} color={Colors.dark.statusDanger} />
              <Text style={[styles.tapText, { color: Colors.dark.statusDanger }]}>Stop engine</Text>
            </Pressable>
          ) : (
            <HoldButton
              label="Hold to start engine"
              icon="power-outline"
              disabled={!canCommand}
              onConfirm={() => send('engine.start', {}, 'Engine started', 'engine')}
            />
          )}
        </View>
      </Section>

      {/* TRUNK + HORN */}
      <Section
        title="ACCESS"
        right={
          busyTag === 'trunk' || busyTag === 'horn' ? (
            <ActivityIndicator size="small" color={Colors.dark.accent} />
          ) : null
        }>
        <View style={styles.card}>
          <View style={styles.statusRow}>
            <Ionicons
              name="briefcase-outline"
              size={18}
              color={trunkOpen ? Colors.dark.statusWarning : Colors.dark.textSecondary}
            />
            <Text style={styles.rowLabel}>Trunk</Text>
            <Text
              style={[
                styles.stateText,
                { color: trunkOpen ? Colors.dark.statusWarning : Colors.dark.textSecondary },
              ]}>
              {trunkOpen ? 'OPEN' : 'CLOSED'}
            </Text>
          </View>
          <View style={styles.divider} />
          <HoldButton
            label={trunkOpen ? 'Hold to open again' : 'Hold to open trunk'}
            icon="briefcase-outline"
            tone="danger"
            disabled={!canCommand}
            onConfirm={() => send('trunk.open', {}, 'Trunk opened', 'trunk')}
          />
          <View style={styles.divider} />
          <HoldButton
            label="Hold to sound horn"
            icon="volume-high-outline"
            tone="danger"
            disabled={!canCommand}
            onConfirm={() => send('horn.trigger', { durationMs: 800 }, 'Horn sounded', 'horn')}
          />
        </View>
      </Section>

      {state == null ? (
        <Text style={styles.empty}>Waiting for the vehicle to publish its state…</Text>
      ) : null}
    </ScrollView>
  );
}

function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

function WindowRow({
  label,
  position,
  busy,
  disabled,
  onSet,
}: {
  label: string;
  position: number | null;
  busy: boolean;
  disabled: boolean;
  onSet: (position: number) => void;
}) {
  return (
    <View style={styles.rowCard}>
      <View style={styles.statusRow}>
        <Text style={styles.rowLabel}>{label}</Text>
        {busy ? (
          <ActivityIndicator size="small" color={Colors.dark.accent} />
        ) : (
          <Text style={styles.stateText}>{position == null ? '—' : `${Math.round(position)}%`}</Text>
        )}
      </View>
      <View style={styles.segment}>
        {[
          { label: 'Close', value: 0 },
          { label: 'Half', value: 50 },
          { label: 'Open', value: 100 },
        ].map((opt) => {
          const active = position != null && Math.abs(position - opt.value) < 1;
          return (
            <Pressable
              key={opt.value}
              onPress={() => onSet(opt.value)}
              disabled={disabled || active}
              style={({ pressed }) => [
                styles.segBtn,
                active && styles.segBtnActive,
                (disabled || active) && styles.disabled,
                pressed && styles.pressed,
              ]}>
              <Text style={[styles.segText, active && styles.segTextActive]}>{opt.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function ToggleRow({
  label,
  icon,
  value,
  disabled,
  onToggle,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  value: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <Pressable
      onPress={onToggle}
      disabled={disabled}
      style={({ pressed }) => [styles.statusRow, styles.tappable, disabled && styles.disabled, pressed && styles.pressed]}>
      <Ionicons name={icon} size={18} color={value ? Colors.dark.accent : Colors.dark.textSecondary} />
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={[styles.switch, value && styles.switchOn]}>
        <View style={[styles.knob, value && styles.knobOn]} />
      </View>
    </Pressable>
  );
}

function Stepper({
  label,
  value,
  disabled,
  onDec,
  onInc,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onDec: () => void;
  onInc: () => void;
}) {
  return (
    <View style={styles.statusRow}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.stepper}>
        <Pressable
          onPress={onDec}
          disabled={disabled}
          style={({ pressed }) => [styles.stepBtn, disabled && styles.disabled, pressed && styles.pressed]}>
          <Ionicons name="remove" size={16} color={Colors.dark.accent} />
        </Pressable>
        <Text style={styles.stepValue}>{value}</Text>
        <Pressable
          onPress={onInc}
          disabled={disabled}
          style={({ pressed }) => [styles.stepBtn, disabled && styles.disabled, pressed && styles.pressed]}>
          <Ionicons name="add" size={16} color={Colors.dark.accent} />
        </Pressable>
      </View>
    </View>
  );
}

function HoldButton({
  label,
  icon,
  disabled,
  tone = 'accent',
  durationMs = 900,
  onConfirm,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  disabled: boolean;
  tone?: 'accent' | 'danger';
  durationMs?: number;
  onConfirm: () => void;
}) {
  const [progress, setProgress] = useState(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    if (holdRef.current) {
      clearTimeout(holdRef.current);
      holdRef.current = null;
    }
    setProgress(0);
  }, []);

  useEffect(
    () => () => {
      if (tickRef.current) clearInterval(tickRef.current);
      if (holdRef.current) clearTimeout(holdRef.current);
    },
    [],
  );

  const start = useCallback(() => {
    if (disabled) return;
    const startedAt = Date.now();
    tickRef.current = setInterval(() => {
      setProgress(Math.min(1, (Date.now() - startedAt) / durationMs));
    }, 40);
    holdRef.current = setTimeout(() => {
      clear();
      onConfirm();
    }, durationMs);
  }, [disabled, durationMs, onConfirm, clear]);

  const color = tone === 'danger' ? Colors.dark.statusDanger : Colors.dark.accent;

  return (
    <Pressable
      onPressIn={start}
      onPressOut={clear}
      disabled={disabled}
      style={({ pressed }) => [
        styles.holdBtn,
        { borderColor: `${color}66` },
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}>
      <View
        style={[
          styles.holdFill,
          { width: `${progress * 100}%` as `${number}%`, backgroundColor: `${color}26` },
        ]}
      />
      <Ionicons name={icon} size={18} color={color} />
      <Text style={[styles.holdText, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  content: {
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.six,
    gap: Spacing.three,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  title: {
    color: Colors.dark.text,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.two,
    paddingVertical: 6,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  pillDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  reason: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    marginTop: -Spacing.one,
  },
  reasonWarn: {
    color: Colors.dark.statusWarning,
  },
  section: {
    gap: Spacing.two,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 18,
  },
  sectionTitle: {
    color: Colors.dark.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  card: {
    backgroundColor: Colors.dark.backgroundElement,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  rowCard: {
    backgroundColor: Colors.dark.backgroundElement,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 46,
  },
  tappable: {
    paddingHorizontal: Spacing.three,
  },
  rowLabel: {
    flex: 1,
    color: Colors.dark.text,
    fontSize: 14,
    fontWeight: '600',
  },
  stateText: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.dark.border,
  },
  segment: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  segBtn: {
    flex: 1,
    height: 36,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segBtnActive: {
    borderColor: `${Colors.dark.accent}88`,
    backgroundColor: `${Colors.dark.accent}1A`,
  },
  segText: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  segTextActive: {
    color: Colors.dark.accent,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValue: {
    minWidth: 52,
    textAlign: 'center',
    color: Colors.dark.text,
    fontSize: 15,
    fontWeight: '800',
  },
  acRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 46,
  },
  switch: {
    width: 44,
    height: 26,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.background,
    padding: 2,
    justifyContent: 'center',
  },
  switchOn: {
    borderColor: `${Colors.dark.accent}88`,
    backgroundColor: `${Colors.dark.accent}33`,
  },
  knob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: Colors.dark.textSecondary,
    alignSelf: 'flex-start',
  },
  knobOn: {
    backgroundColor: Colors.dark.accent,
    alignSelf: 'flex-end',
  },
  tapBtn: {
    height: 46,
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    marginVertical: Spacing.two,
  },
  tapDanger: {
    borderColor: `${Colors.dark.statusDanger}66`,
    backgroundColor: `${Colors.dark.statusDanger}14`,
  },
  tapText: {
    fontSize: 14,
    fontWeight: '800',
  },
  holdBtn: {
    height: 48,
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    overflow: 'hidden',
    backgroundColor: Colors.dark.backgroundElement,
    marginVertical: Spacing.two,
  },
  holdFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  holdText: {
    fontSize: 14,
    fontWeight: '800',
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.85,
  },
  empty: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    textAlign: 'center',
    marginTop: Spacing.two,
  },
});
