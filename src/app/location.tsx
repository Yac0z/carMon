import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Colors, Radius, Spacing } from '@/constants/theme';
import { useNow } from '@/hooks/useNow';
import { useCarStore } from '@/lib/store';
import { toast } from '@/lib/toast';

function formatCoord(value: number, positive: string, negative: string): string {
  return `${Math.abs(value).toFixed(5)}° ${value >= 0 ? positive : negative}`;
}

export default function LocationScreen() {
  const insets = useSafeAreaInsets();

  const status = useCarStore((s) => s.status);
  const telemetry = useCarStore((s) => s.telemetry);
  const availability = useCarStore((s) => s.availability);
  const lastUpdateTs = useCarStore((s) => s.lastUpdateTs);
  const now = useNow();

  const ageSec = lastUpdateTs ? Math.max(0, Math.round((now - lastUpdateTs) / 1000)) : null;
  const stale = ageSec != null && ageSec > 30;
  const isOnline = status === 'online' && (availability?.online ?? true);
  const statusLabel = isOnline ? 'ONLINE' : status === 'connecting' ? 'CONNECTING' : 'OFFLINE';
  const statusColor = isOnline
    ? Colors.dark.statusOnline
    : status === 'connecting'
      ? Colors.dark.statusWarning
      : Colors.dark.statusOffline;

  const lat = telemetry?.lat ?? null;
  const lon = telemetry?.lon ?? null;
  const hasFix = lat != null && lon != null;

  const openInMaps = () => {
    if (lat == null || lon == null) return;
    const label = encodeURIComponent('Car');
    const url = `geo:${lat},${lon}?q=${lat},${lon}(${label})`;
    Linking.openURL(url).catch(() => toast.error('No map app available'));
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + Spacing.three }]}
      showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <Ionicons name="navigate-outline" size={18} color={Colors.dark.accent} />
          <Text style={styles.title}>LOCATION</Text>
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

      <LinearGradient
        colors={['#16243A', '#0E1118']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.mapCard}>
        <View style={styles.grid} pointerEvents="none">
          <View style={[styles.gridLine, styles.gridV, { left: '33%' }]} />
          <View style={[styles.gridLine, styles.gridV, { left: '66%' }]} />
          <View style={[styles.gridLine, styles.gridH, { top: '33%' }]} />
          <View style={[styles.gridLine, styles.gridH, { top: '66%' }]} />
        </View>

        <View style={styles.pinWrap}>
          <View style={[styles.pinPulse, !isOnline && styles.pinPulseOff]} />
          <Ionicons
            name="location"
            size={30}
            color={isOnline ? Colors.dark.accent : Colors.dark.statusOffline}
          />
        </View>

        <Text style={styles.mapCoords}>
          {hasFix ? `${lat!.toFixed(5)}, ${lon!.toFixed(5)}` : 'No GPS fix yet'}
        </Text>
        <Text style={styles.mapSub}>
          {hasFix
            ? stale
              ? `Stale · last update ${ageSec}s ago`
              : `Updated ${ageSec ?? 0}s ago`
            : 'Waiting for the vehicle to report its position…'}
        </Text>
      </LinearGradient>

      <View style={styles.card}>
        <Stat label="Latitude" value={lat != null ? formatCoord(lat, 'N', 'S') : '—'} />
        <View style={styles.divider} />
        <Stat label="Longitude" value={lon != null ? formatCoord(lon, 'E', 'W') : '—'} />
        <View style={styles.divider} />
        <Stat
          label="Speed"
          value={telemetry?.speed != null ? `${Math.round(telemetry.speed)} km/h` : '—'}
        />
        <View style={styles.divider} />
        <Stat
          label="Odometer"
          value={
            telemetry?.odometerKm != null
              ? `${Math.round(telemetry.odometerKm).toLocaleString()} km`
              : '—'
          }
        />
      </View>

      <Pressable
        onPress={openInMaps}
        disabled={!hasFix}
        style={({ pressed }) => [
          styles.openBtn,
          !hasFix && styles.disabled,
          pressed && styles.pressed,
        ]}>
        <Ionicons name="map-outline" size={18} color={Colors.dark.accentText} />
        <Text style={styles.openText}>Open in Maps</Text>
      </Pressable>

      <Text style={styles.note}>
        Opens the device’s maps app at the last reported position. An embedded map can be added
        later with a native maps module.
      </Text>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statRow}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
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
  mapCard: {
    height: 220,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#1E2A3A',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    gap: Spacing.one,
  },
  grid: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  gridLine: {
    position: 'absolute',
    backgroundColor: '#FFFFFF10',
  },
  gridV: {
    top: 0,
    bottom: 0,
    width: 1,
  },
  gridH: {
    left: 0,
    right: 0,
    height: 1,
  },
  pinWrap: {
    width: 64,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinPulse: {
    position: 'absolute',
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: `${Colors.dark.accent}1F`,
    borderWidth: 1,
    borderColor: `${Colors.dark.accent}44`,
  },
  pinPulseOff: {
    backgroundColor: '#FFFFFF10',
    borderColor: '#FFFFFF22',
  },
  mapCoords: {
    color: Colors.dark.text,
    fontSize: 16,
    fontWeight: '800',
    fontFamily: 'monospace',
    marginTop: Spacing.one,
  },
  mapSub: {
    color: Colors.dark.textSecondary,
    fontSize: 11,
  },
  card: {
    backgroundColor: Colors.dark.backgroundElement,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    paddingHorizontal: Spacing.three,
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
    gap: Spacing.two,
  },
  statLabel: {
    color: Colors.dark.textSecondary,
    fontSize: 13,
  },
  statValue: {
    color: Colors.dark.text,
    fontSize: 13,
    fontWeight: '700',
    fontFamily: 'monospace',
  },
  divider: {
    height: 1,
    backgroundColor: Colors.dark.border,
  },
  openBtn: {
    height: 50,
    borderRadius: Radius.md,
    backgroundColor: Colors.dark.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  openText: {
    color: Colors.dark.accentText,
    fontSize: 15,
    fontWeight: '800',
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.85,
  },
  note: {
    color: Colors.dark.textSecondary,
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    paddingHorizontal: Spacing.two,
  },
});
