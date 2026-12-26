import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Colors, Radius, Spacing } from '@/constants/theme';
import { DEFAULT_SETTINGS, useSettingsStore } from '@/lib/settings';
import { isInsecureBrokerUrl } from '@/lib/settings-validation';
import { useCarStore } from '@/lib/store';
import { toast } from '@/lib/toast';

export default function SettingsScreen() {
  const loaded = useSettingsStore((s) => s.loaded);
  const load = useSettingsStore((s) => s.load);

  useEffect(() => {
    void load();
  }, [load]);

  if (!loaded) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={Colors.dark.accent} />
        <Text style={styles.loadingText}>Loading connection settings…</Text>
      </View>
    );
  }

  // Mounting only after `loaded` guarantees the form initialises from the
  // persisted values, without mirroring store -> state inside an effect.
  return <SettingsForm />;
}

function SettingsForm() {
  const insets = useSafeAreaInsets();

  const status = useCarStore((s) => s.status);
  const availability = useCarStore((s) => s.availability);

  const storeUrl = useSettingsStore((s) => s.url);
  const storeCarId = useSettingsStore((s) => s.carId);
  const save = useSettingsStore((s) => s.save);
  const reset = useSettingsStore((s) => s.reset);

  const [urlInput, setUrlInput] = useState(storeUrl);
  const [carIdInput, setCarIdInput] = useState(storeCarId);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const onSave = useCallback(async () => {
    setError(null);
    setSaving(true);
    try {
      await save({ url: urlInput, carId: carIdInput });
      // Reflect the normalised values the store actually persisted.
      const saved = useSettingsStore.getState();
      setUrlInput(saved.url);
      setCarIdInput(saved.carId);
      toast.success('Connection settings saved');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save settings');
    } finally {
      setSaving(false);
    }
  }, [save, urlInput, carIdInput]);

  const onReset = useCallback(async () => {
    setError(null);
    setSaving(true);
    try {
      await reset();
      setUrlInput(DEFAULT_SETTINGS.url);
      setCarIdInput(DEFAULT_SETTINGS.carId);
      toast.info('Restored default connection settings');
    } catch {
      setError('Could not reset settings');
    } finally {
      setSaving(false);
    }
  }, [reset]);

  // Expo Go cannot trust the self-signed wss certificate; offer the plaintext
  // dev-broker equivalent instead of making the user retype the URL by hand.
  const onUsePlaintext = useCallback(async () => {
    setError(null);
    setSaving(true);
    const next = urlInput.trim().replace(/^wss:\/\//i, 'ws://');
    try {
      await save({ url: next, carId: carIdInput });
      const saved = useSettingsStore.getState();
      setUrlInput(saved.url);
      setCarIdInput(saved.carId);
      toast.success('Switched to ws:// for the Expo Go dev broker');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not switch to ws://');
    } finally {
      setSaving(false);
    }
  }, [save, urlInput, carIdInput]);

  const isOnline = status === 'online' && (availability?.online ?? true);
  const statusLabel = isOnline ? 'ONLINE' : status === 'connecting' ? 'CONNECTING' : 'OFFLINE';
  const statusColor = isOnline
    ? Colors.dark.statusOnline
    : status === 'connecting'
      ? Colors.dark.statusWarning
      : Colors.dark.statusOffline;

  const insecure = isInsecureBrokerUrl(urlInput);
  const dirty = urlInput.trim() !== storeUrl || carIdInput.trim() !== storeCarId;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + Spacing.three }]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <Ionicons name="settings-outline" size={18} color={Colors.dark.accent} />
          <Text style={styles.title}>SETTINGS</Text>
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

      <Text style={styles.subtitle}>
        Point the app at your broker. Saving reconnects the MQTT client automatically.
      </Text>

      <View style={styles.card}>
        <Text style={styles.label}>BROKER URL</Text>
        <TextInput
          value={urlInput}
          onChangeText={setUrlInput}
          placeholder="wss://192.168.1.10:9001/mqtt"
          placeholderTextColor={Colors.dark.textSecondary}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={styles.input}
        />
        <Text style={styles.hint}>
          Must start with <Text style={styles.code}>ws://</Text> or{' '}
          <Text style={styles.code}>wss://</Text>. Default: {DEFAULT_SETTINGS.url || 'not set'}
        </Text>
        {insecure ? (
          <View style={styles.warnRow}>
            <Ionicons name="warning-outline" size={15} color={Colors.dark.statusWarning} />
            <Text style={styles.warnText}>
              Cleartext ws:// is unencrypted. Use wss:// for a car.
            </Text>
          </View>
        ) : null}

        {/^wss:\/\//i.test(urlInput) ? (
          <Pressable
            onPress={() => void onUsePlaintext()}
            disabled={saving}
            style={({ pressed }) => [
              styles.devSwitchBtn,
              saving && styles.btnDisabled,
              pressed && styles.btnPressed,
            ]}>
            <Ionicons name="flash-outline" size={15} color={Colors.dark.accent} />
            <Text style={styles.devSwitchText}>Use ws:// for the Expo Go dev broker</Text>
          </Pressable>
        ) : null}

        <Text style={[styles.label, styles.labelSpaced]}>CAR ID</Text>
        <TextInput
          value={carIdInput}
          onChangeText={setCarIdInput}
          placeholder="car-001"
          placeholderTextColor={Colors.dark.textSecondary}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        <Text style={styles.hint}>
          Used in topics like{' '}
          <Text style={styles.code}>car/{carIdInput.trim() || 'car-001'}/state</Text>
        </Text>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable
          onPress={() => void onSave()}
          disabled={saving || !dirty}
          style={({ pressed }) => [
            styles.saveBtn,
            (saving || !dirty) && styles.btnDisabled,
            pressed && styles.btnPressed,
          ]}>
          <LinearGradient
            colors={['#4FB2FF', '#2F86D6']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.saveGradient}>
            {saving ? (
              <ActivityIndicator color={Colors.dark.accentText} />
            ) : (
              <Ionicons name="checkmark" size={18} color={Colors.dark.accentText} />
            )}
            <Text style={styles.saveText}>{dirty ? 'Save & Reconnect' : 'Saved'}</Text>
          </LinearGradient>
        </Pressable>

        <Pressable
          onPress={() => void onReset()}
          disabled={saving}
          style={({ pressed }) => [
            styles.resetBtn,
            saving && styles.btnDisabled,
            pressed && styles.btnPressed,
          ]}>
          <Ionicons name="refresh" size={16} color={Colors.dark.accent} />
          <Text style={styles.resetText}>Reset to defaults</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>CURRENT CONNECTION</Text>
        <Row label="Status" value={statusLabel} valueColor={statusColor} />
        <Row label="Broker" value={storeUrl || 'not set'} />
        <Row label="Car ID" value={storeCarId} />
        <Row label="TLS" value={storeUrl.startsWith('wss://') ? 'Enabled (wss)' : 'Off (ws)'} />
      </View>

      <View style={styles.note}>
        <Ionicons name="information-circle-outline" size={16} color={Colors.dark.accent} />
        <Text style={styles.noteText}>
          Self-signed certificates are trusted only in a development build, where the bundled CA
          is installed by the network-security plugin. Expo Go cannot trust them.
        </Text>
      </View>
    </ScrollView>
  );
}

function Row({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, valueColor ? { color: valueColor } : null]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    backgroundColor: Colors.dark.background,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  loadingText: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
  },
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
  subtitle: {
    color: Colors.dark.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  card: {
    backgroundColor: Colors.dark.backgroundElement,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  label: {
    color: Colors.dark.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: Spacing.one,
  },
  labelSpaced: {
    marginTop: Spacing.three,
  },
  input: {
    height: 46,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.background,
    color: Colors.dark.text,
    paddingHorizontal: Spacing.two,
    fontSize: 14,
    fontFamily: 'monospace',
  },
  hint: {
    color: Colors.dark.textSecondary,
    fontSize: 11,
    lineHeight: 16,
    marginTop: Spacing.one,
  },
  code: {
    fontFamily: 'monospace',
    color: Colors.dark.accent,
  },
  warnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: Spacing.one,
  },
  warnText: {
    flex: 1,
    color: Colors.dark.statusWarning,
    fontSize: 11,
    lineHeight: 15,
  },
  devSwitchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    marginTop: Spacing.two,
    paddingVertical: Spacing.two,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: `${Colors.dark.accent}66`,
    backgroundColor: `${Colors.dark.accent}14`,
  },
  devSwitchText: {
    color: Colors.dark.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  error: {
    color: Colors.dark.statusDanger,
    fontSize: 12,
    fontWeight: '600',
    marginTop: Spacing.two,
  },
  saveBtn: {
    height: 50,
    borderRadius: Radius.md,
    overflow: 'hidden',
    marginTop: Spacing.three,
  },
  saveGradient: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  saveText: {
    color: Colors.dark.accentText,
    fontSize: 15,
    fontWeight: '800',
  },
  resetBtn: {
    height: 44,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
  resetText: {
    color: Colors.dark.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.45,
  },
  btnPressed: {
    opacity: 0.85,
  },
  sectionLabel: {
    color: Colors.dark.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: Spacing.one,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    gap: Spacing.two,
  },
  rowLabel: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
  },
  rowValue: {
    flexShrink: 1,
    color: Colors.dark.text,
    fontSize: 12,
    fontFamily: 'monospace',
    textAlign: 'right',
  },
  note: {
    flexDirection: 'row',
    gap: Spacing.two,
    alignItems: 'flex-start',
    paddingHorizontal: Spacing.one,
  },
  noteText: {
    flex: 1,
    color: Colors.dark.textSecondary,
    fontSize: 11,
    lineHeight: 16,
  },
});
