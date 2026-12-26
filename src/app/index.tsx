import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  authenticateAsync,
  hasHardwareAsync,
  isEnrolledAsync,
} from 'expo-local-authentication';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Colors, Radius, Spacing } from '@/constants/theme';
import { useCommand } from '@/hooks/useCommand';
import { CAR_ID } from '@/lib/config';
import { useCarStore } from '@/lib/store';

const DOOR_KEYS = ['frontLeft', 'frontRight', 'rearLeft', 'rearRight', 'trunk', 'hood'] as const;

function StatCard({
  icon,
  label,
  value,
  unit,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  unit?: string;
}) {
  return (
    <View style={styles.statCard}>
      <View style={styles.statTop}>
        <Ionicons name={icon} size={15} color={Colors.dark.accent} />
        <Text style={styles.statLabel}>{label}</Text>
      </View>
      <View style={styles.statValueRow}>
        <Text style={styles.statValue}>{value}</Text>
        {unit ? <Text style={styles.statUnit}>{unit}</Text> : null}
      </View>
    </View>
  );
}

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const status = useCarStore((s) => s.status);
  const telemetry = useCarStore((s) => s.telemetry);
  const state = useCarStore((s) => s.state);
  const availability = useCarStore((s) => s.availability);
  const lastUpdateTs = useCarStore((s) => s.lastUpdateTs);
  const { send, pending, isBusy } = useCommand(CAR_ID);

  const [now, setNow] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const [authed, setAuthed] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [bioStatus, setBioStatus] = useState<'checking' | 'available' | 'unavailable' | 'not-enrolled'>('checking');

  const DEAUTH_TIMEOUT_MS = 30_000;
  const authTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const deauthenticate = useCallback(() => {
    if (authTimerRef.current) {
      clearTimeout(authTimerRef.current);
      authTimerRef.current = null;
    }
    setAuthed(false);
    setAuthError(null);
  }, []);

  const resetAuthTimer = useCallback(() => {
    if (authTimerRef.current) {
      clearTimeout(authTimerRef.current);
    }
    authTimerRef.current = setTimeout(() => {
      authTimerRef.current = null;
      deauthenticate();
    }, DEAUTH_TIMEOUT_MS);
  }, [deauthenticate]);

  // Reset the inactivity timer on any touch interaction with the app.
  const onAppTouch = useCallback(() => {
    if (authed) resetAuthTimer();
  }, [authed, resetAuthTimer]);

  const continueAnyway = useCallback(() => {
    setAuthed(true);
    resetAuthTimer();
  }, [resetAuthTimer]);

  const runAuth = useCallback(async () => {
    setAuthenticating(true);
    setAuthError(null);
    setBioStatus('checking');
    try {
      const hasHardware = await hasHardwareAsync();
      if (!hasHardware) {
        setBioStatus('unavailable');
        setAuthed(true);
        resetAuthTimer();
        return;
      }
      const enrolled = await isEnrolledAsync();
      if (!enrolled) {
        setBioStatus('not-enrolled');
        setAuthed(true);
        resetAuthTimer();
        return;
      }
      setBioStatus('available');
      const result = await authenticateAsync({
        promptMessage: 'Authenticate to access car controls',
      });
      if (result.success) {
        setAuthed(true);
        resetAuthTimer();
      } else {
        setAuthError('Authentication failed — try again');
      }
    } catch {
      setAuthError('Authentication failed — try again');
    } finally {
      setAuthenticating(false);
    }
  }, [resetAuthTimer]);

  // Clear the timer when the component unmounts.
  useEffect(() => {
    return () => {
      if (authTimerRef.current) clearTimeout(authTimerRef.current);
    };
  }, []);

  // Require biometric (fingerprint / Face ID) access every time the Home screen
  // is shown: first launch, returning from another screen or from the background.
  useFocusEffect(
    useCallback(() => {
      void runAuth();
    }, [runAuth]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next: string) => {
      if (next === 'active') void runAuth();
    });
    return () => sub.remove();
  }, [runAuth]);

  const ageSec = lastUpdateTs ? Math.max(0, Math.round((now - lastUpdateTs) / 1000)) : null;
  const stale = ageSec != null && ageSec > 30;

  const isOnline = status === 'online' && (availability?.online ?? true);
  const statusLabel = isOnline ? 'ONLINE' : status === 'connecting' ? 'CONNECTING' : 'OFFLINE';
  const statusColor = isOnline
    ? Colors.dark.statusOnline
    : status === 'connecting'
      ? Colors.dark.statusWarning
      : Colors.dark.statusOffline;

  const allLocked = state ? DOOR_KEYS.every((k) => state.doors[k].locked) : null;
  const anyOpen = state ? DOOR_KEYS.some((k) => !state.doors[k].closed) : null;
  const lockLabel = allLocked == null ? 'Unknown' : allLocked ? 'Locked' : 'Unlocked';
  const lockSub =
    allLocked == null
      ? 'Waiting for vehicle state'
      : anyOpen
        ? 'A door is open'
        : allLocked
          ? 'All doors secured'
          : 'Doors unlocked';

  const canCommand = isOnline && !isBusy;
  const locking = isBusy && pending?.tag === 'lock';
  const unlocking = isBusy && pending?.tag === 'unlock';
  const requestingTelemetry = isBusy && pending?.tag === 'telemetry';

  const handleCommand = (kind: 'lock' | 'unlock') => {
    const locked = kind === 'lock';
    send('lock.set', { locked }, locked ? 'Car locked' : 'Car unlocked', kind);
  };

  const fuel = telemetry?.fuelPercent != null ? String(Math.round(telemetry.fuelPercent)) : '--';
  const battery =
    telemetry?.batteryPercent != null ? String(Math.round(telemetry.batteryPercent)) : '--';
  const engineTemp =
    telemetry?.engineTempC != null ? telemetry.engineTempC.toFixed(0) : '--';
  const cabinTemp =
    telemetry?.cabinTempC != null ? telemetry.cabinTempC.toFixed(1) : '--';
  const speed = telemetry?.speed != null ? String(Math.round(telemetry.speed)) : '--';
  const odometer =
    telemetry?.odometerKm != null ? Math.round(telemetry.odometerKm).toLocaleString() : '--';

  if (!authed) {
    const showingPrompt = bioStatus === 'available' && authenticating;
    const needsContinue = bioStatus === 'unavailable' || bioStatus === 'not-enrolled';

    return (
      <View style={styles.lockScreen}>
        <View style={styles.lockInner}>
          <View style={styles.lockBadge}>
            <Ionicons name="shield-checkmark" size={30} color={Colors.dark.accent} />
          </View>
          <Text style={styles.lockTitle}>CarMon</Text>
          {bioStatus === 'checking' ? (
            <Text style={styles.lockSubtitle}>Checking for fingerprint sensor…</Text>
          ) : bioStatus === 'unavailable' ? (
            <Text style={styles.lockSubtitle}>
              No fingerprint sensor found on this device.
            </Text>
          ) : bioStatus === 'not-enrolled' ? (
            <Text style={styles.lockSubtitle}>
              No fingerprint enrolled on this device.
            </Text>
          ) : (
            <Text style={styles.lockSubtitle}>
              Place your finger on the sensor to access vehicle controls.
            </Text>
          )}
          {showingPrompt ? (
            <ActivityIndicator color={Colors.dark.accent} />
          ) : needsContinue ? (
            <Pressable
              onPress={() => void continueAnyway()}
              style={({ pressed }) => [styles.lockBtn, pressed && styles.actionBtnPressed]}>
              <Text style={styles.lockBtnText}>Continue Anyway</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => void runAuth()}
              style={({ pressed }) => [styles.lockBtn, pressed && styles.actionBtnPressed]}>
              <Text style={styles.lockBtnText}>Unlock</Text>
            </Pressable>
          )}
          {authError ? <Text style={styles.lockError}>{authError}</Text> : null}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen} onTouchStart={onAppTouch}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + Spacing.three },
        ]}
        showsVerticalScrollIndicator={false}>
        {/* HEADER */}
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <View style={styles.brandBadge}>
              <Ionicons name="car-sport" size={18} color={Colors.dark.accent} />
            </View>
            <Text style={styles.brand}>carMon</Text>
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

        <Text style={[styles.updated, stale && styles.updatedStale]}>
          {ageSec == null
            ? 'Waiting for telemetry…'
            : stale
              ? `Stale · last update ${ageSec}s ago`
              : `Updated ${ageSec}s ago`}
        </Text>

        {/* HERO: vehicle status */}
        <LinearGradient
          colors={['#16243A', '#0E1118']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.hero}>
          <Text style={styles.heroKicker}>VEHICLE STATUS</Text>

          <View style={styles.heroBody}>
            <View style={styles.lockIconWrap}>
              <Ionicons
                name={allLocked === false ? 'lock-open' : 'lock-closed'}
                size={28}
                color={Colors.dark.accent}
              />
            </View>
            <View style={styles.heroTextWrap}>
              <Text style={styles.heroLock}>{lockLabel}</Text>
              <Text style={styles.heroSub}>{lockSub}</Text>
            </View>
          </View>

          <View style={styles.heroFooter}>
            <View style={styles.heroMetric}>
              <Ionicons name="speedometer-outline" size={16} color="#7FB6E8" />
              <Text style={styles.heroMetricValue}>{speed}</Text>
              <Text style={styles.heroMetricUnit}>km/h</Text>
            </View>
            <View style={styles.heroMetric}>
              <Ionicons name="navigate-outline" size={16} color="#7FB6E8" />
              <Text style={styles.heroMetricValue}>{odometer}</Text>
              <Text style={styles.heroMetricUnit}>km</Text>
            </View>
          </View>
        </LinearGradient>

        {/* LIVE TELEMETRY */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>LIVE TELEMETRY</Text>
          <View style={styles.statsGrid}>
            <StatCard icon="flame" label="Fuel" value={fuel} unit="%" />
            <StatCard icon="battery-half" label="Battery" value={battery} unit="%" />
            <StatCard icon="thermometer" label="Engine" value={engineTemp} unit="°C" />
            <StatCard icon="thermometer-outline" label="Cabin" value={cabinTemp} unit="°C" />
          </View>
          <Pressable
            onPress={() => send('telemetry.request', {}, 'Telemetry refreshed', 'telemetry')}
            disabled={!canCommand}
            style={({ pressed }) => [
              styles.actionBtn,
              styles.actionSecondary,
              styles.refreshRow,
              !canCommand && styles.actionBtnDisabled,
              pressed && styles.actionBtnPressed,
            ]}>
            {requestingTelemetry ? (
              <ActivityIndicator color={Colors.dark.accent} />
            ) : (
              <Ionicons name="refresh" size={18} color={Colors.dark.accent} />
            )}
            <Text style={styles.actionTextSecondary}>
              {requestingTelemetry ? 'Requesting telemetry…' : 'Refresh telemetry now'}
            </Text>
          </Pressable>
        </View>

        {/* CONTROLS — visually separated from stats */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>CONTROLS</Text>
          <View style={styles.controlsRow}>
            <Pressable
              onPress={() => handleCommand('lock')}
              disabled={!canCommand}
              style={({ pressed }) => [
                styles.actionBtn,
                !canCommand && styles.actionBtnDisabled,
                pressed && styles.actionBtnPressed,
              ]}>
              <LinearGradient
                colors={['#4FB2FF', '#2F86D6']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.actionGradient}>
                {locking ? (
                  <ActivityIndicator color={Colors.dark.accentText} />
                ) : (
                  <Ionicons name="lock-closed" size={18} color={Colors.dark.accentText} />
                )}
                <Text style={styles.actionTextPrimary}>{locking ? 'Locking…' : 'Lock'}</Text>
              </LinearGradient>
            </Pressable>

            <Pressable
              onPress={() => handleCommand('unlock')}
              disabled={!canCommand}
              style={({ pressed }) => [
                styles.actionBtn,
                styles.actionSecondary,
                !canCommand && styles.actionBtnDisabled,
                pressed && styles.actionBtnPressed,
              ]}>
              {unlocking ? (
                <ActivityIndicator color={Colors.dark.accent} />
              ) : (
                <Ionicons name="lock-open" size={18} color={Colors.dark.accent} />
              )}
              <Text style={styles.actionTextSecondary}>{unlocking ? 'Unlocking…' : 'Unlock'}</Text>
            </Pressable>
          </View>

          <Text style={styles.hint}>
            {isOnline
              ? 'Commands require confirmation from the car.'
              : 'Connect to the car to enable controls.'}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  lockScreen: {
    flex: 1,
    backgroundColor: Colors.dark.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  lockInner: {
    alignItems: 'center',
    gap: Spacing.three,
    width: '100%',
  },
  lockBadge: {
    width: 72,
    height: 72,
    borderRadius: Radius.lg,
    backgroundColor: '#12283D',
    borderWidth: 1,
    borderColor: '#1E3A55',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockTitle: {
    color: Colors.dark.text,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  lockSubtitle: {
    color: Colors.dark.textSecondary,
    fontSize: 13,
    textAlign: 'center',
  },
  lockError: {
    color: Colors.dark.statusDanger,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  lockBtn: {
    height: 48,
    borderRadius: Radius.md,
    backgroundColor: '#4FB2FF',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    marginTop: Spacing.one,
  },
  lockBtnText: {
    color: Colors.dark.accentText,
    fontSize: 15,
    fontWeight: '800',
  },
  scroll: {
    flex: 1,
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
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  brandBadge: {
    width: 34,
    height: 34,
    borderRadius: Radius.md,
    backgroundColor: '#12283D',
    borderWidth: 1,
    borderColor: '#1E3A55',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: {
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
  updated: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    marginTop: -Spacing.one,
  },
  updatedStale: {
    color: Colors.dark.statusWarning,
  },
  hero: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#1E2A3A',
    padding: Spacing.four,
    gap: Spacing.three,
    overflow: 'hidden',
  },
  heroKicker: {
    color: '#7FB6E8',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  heroBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  lockIconWrap: {
    width: 56,
    height: 56,
    borderRadius: Radius.md,
    backgroundColor: 'rgba(63,169,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(63,169,255,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTextWrap: {
    flex: 1,
  },
  heroLock: {
    color: Colors.dark.text,
    fontSize: 24,
    fontWeight: '800',
  },
  heroSub: {
    color: Colors.dark.textSecondary,
    fontSize: 13,
    marginTop: 2,
  },
  heroFooter: {
    flexDirection: 'row',
    gap: Spacing.four,
    marginTop: Spacing.one,
  },
  heroMetric: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  heroMetricValue: {
    color: Colors.dark.text,
    fontSize: 20,
    fontWeight: '700',
  },
  heroMetricUnit: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  section: {
    marginTop: Spacing.three,
    gap: Spacing.two,
  },
  sectionTitle: {
    color: Colors.dark.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.three,
  },
  statCard: {
    flexBasis: '46%',
    flexGrow: 1,
    minWidth: 140,
    backgroundColor: Colors.dark.backgroundElement,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    padding: Spacing.three,
    gap: 2,
  },
  statTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  statLabel: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  statValueRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
  },
  statValue: {
    color: Colors.dark.text,
    fontSize: 24,
    fontWeight: '800',
  },
  statUnit: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 3,
  },
  controlsRow: {
    flexDirection: 'row',
    gap: Spacing.three,
  },
  actionBtn: {
    flex: 1,
    height: 58,
    borderRadius: Radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    overflow: 'hidden',
  },
  actionBtnPressed: {
    opacity: 0.85,
  },
  refreshRow: {
    alignSelf: 'stretch',
    marginTop: Spacing.three,
  },
  actionBtnDisabled: {
    opacity: 0.45,
  },
  actionGradient: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  actionSecondary: {
    backgroundColor: Colors.dark.backgroundElement,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  actionTextPrimary: {
    color: Colors.dark.accentText,
    fontSize: 16,
    fontWeight: '800',
  },
  actionTextSecondary: {
    color: Colors.dark.accent,
    fontSize: 16,
    fontWeight: '800',
  },
  hint: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    textAlign: 'center',
    marginTop: Spacing.one,
  },
});
