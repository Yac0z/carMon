import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as Sharing from 'expo-sharing';
import { Directory, File, Paths } from 'expo-file-system';

import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { readLogLines, type LogEntry, type LogLevel } from '@/lib/logger';

const LEVEL_COLORS: Record<LogLevel, string> = {
  debug: Colors.dark.textSecondary,
  info: Colors.dark.accent,
  warn: Colors.dark.statusWarning,
  error: Colors.dark.statusDanger,
};

const PAGE_SIZE = 25;

function formatTime(timestamp: string): string {
  const time = timestamp.slice(11, 19);
  return time || timestamp;
}

export default function LogsScreen() {
  const insets = useSafeAreaInsets();
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [selected, setSelected] = useState<LogEntry | null>(null);
  const scrollRef = useRef<ScrollViewInstance | null>(null);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    const logEntries = await readLogLines({ fromEnd: true, limit: PAGE_SIZE });
    setEntries(logEntries);
    setHasMore(logEntries.length >= PAGE_SIZE);
    setLoading(false);
  }, []);

  const loadOlder = useCallback(async () => {
    if (loadingOlder || !hasMore) return;
    setLoadingOlder(true);
    const next = await readLogLines({ fromEnd: true, limit: PAGE_SIZE, skip: entries.length });
    if (next.length > 0) setEntries((prev) => [...next, ...prev]);
    setHasMore(next.length >= PAGE_SIZE);
    setLoadingOlder(false);
  }, [entries.length, hasMore, loadingOlder]);

  // Reload the log every time the screen gains focus (tab switch / app resume).
  useFocusEffect(
    useCallback(() => {
      void loadInitial();
    }, [loadInitial]),
  );

  // Keep the newest entry in view (list renders newest-first).
  useEffect(() => {
    scrollRef.current?.scrollTo({ x: 0, y: 0, animated: false });
  }, [entries]);

  const levelColor = (level: LogLevel): string => LEVEL_COLORS[level];

  const renderEntry = (entry: LogEntry, idx: number) => (
    <Pressable
      key={idx}
      onPress={() => setSelected(entry)}
      style={({ pressed }) => [styles.entry, pressed && styles.entryPressed]}>
      <Text style={[styles.entryTime, { color: levelColor(entry.level) }]}>
        {formatTime(entry.timestamp)}
      </Text>
      <View style={styles.entryBody}>
        <View style={styles.entryRow}>
          <View style={[styles.levelBadge, { backgroundColor: `${levelColor(entry.level)}22` }]}>
            <Text style={[styles.levelText, { color: levelColor(entry.level) }]}>{entry.level}</Text>
          </View>
          <Text style={styles.entryMessage} numberOfLines={2}>
            {entry.message}
          </Text>
        </View>
        {entry.meta != null ? <Text style={styles.entryMeta} numberOfLines={2}>{JSON.stringify(entry.meta)}</Text> : null}
      </View>
    </Pressable>
  );

  const renderMetaRows = (meta: unknown): { key: string; value: string }[] => {
    if (meta == null || typeof meta !== 'object') {
      return [{ key: 'data', value: JSON.stringify(meta) ?? 'null' }];
    }
    const record = meta as Record<string, unknown>;
    const rows: { key: string; value: string }[] = [];
    for (const [k, v] of Object.entries(record)) {
      rows.push({ key: k, value: typeof v === 'string' ? v : JSON.stringify(v) ?? 'null' });
    }
    return rows;
  };

  const renderDetail = (entry: LogEntry) => {
    const metaRows = entry.meta != null ? renderMetaRows(entry.meta) : [];
    return (
      <View style={styles.card}>
        <View style={styles.detailHeader}>
          <View style={[styles.levelBadgeLg, { backgroundColor: `${levelColor(entry.level)}22` }]}>
            <Text style={[styles.levelTextLg, { color: levelColor(entry.level) }]}>{entry.level}</Text>
          </View>
          <Text style={styles.detailTimestamp}>{entry.timestamp}</Text>
        </View>
        <Text style={styles.detailMessage}>{entry.message}</Text>
        {metaRows.length > 0 ? (
          <View style={styles.metaList}>
            {metaRows.map((row) => (
              <View key={row.key} style={styles.metaRow}>
                <Text style={styles.metaKey}>{row.key}</Text>
                <Text style={styles.metaValue} numberOfLines={4}>
                  {row.value}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    );
  };

  const visible = [...entries].reverse();

  const viewFile = useCallback(async () => {
    try {
      const logDir = new Directory(Paths.document, 'carmon');
      const file = new File(logDir, 'carmon.log');
      if (!file.exists) {
        return;
      }
      await Sharing.shareAsync(file.uri, { mimeType: 'text/plain' });
    } catch {
      /* sharing unavailable */
    }
  }, []);

  return (
    <View style={styles.screen}>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + Spacing.three },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={() => void loadInitial()} tintColor={Colors.dark.accent} />
        }>
        <View style={styles.header}>
          <View style={styles.headerRow}>
            <Ionicons name="document-text-outline" size={18} color={Colors.dark.accent} />
            <Text style={styles.title}>LOGS</Text>
          </View>
          <Text style={styles.count}>{entries.length} entries</Text>
        </View>

        {loading && entries.length === 0 ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator color={Colors.dark.accent} />
          </View>
        ) : (
          <View style={styles.cardList}>
            {visible.map((entry, idx) => (
              <Fragment key={idx}>
                {renderEntry(entry, idx)}
                {idx < visible.length - 1 ? <View style={styles.divider} /> : null}
              </Fragment>
            ))}
            {entries.length === 0 ? <Text style={styles.empty}>No log entries yet.</Text> : null}
          </View>
        )}

        <Pressable
          onPress={() => void viewFile()}
          style={({ pressed }) => [styles.viewFileBtn, pressed && styles.loadMoreBtnPressed]}>
          <Ionicons name="open-outline" size={16} color={Colors.dark.accent} />
          <Text style={styles.viewFileText}>VIEW SAVED FILE</Text>
        </Pressable>

        {hasMore ? (
          <Pressable
            onPress={() => void loadOlder()}
            disabled={loadingOlder}
            style={({ pressed }) => [styles.loadMoreBtn, loadingOlder && styles.loadMoreBtnDisabled, pressed && styles.loadMoreBtnPressed]}>
            {loadingOlder ? (
              <ActivityIndicator color={Colors.dark.accent} />
            ) : (
              <Ionicons name="chevron-up" size={16} color={Colors.dark.accent} />
            )}
            <Text style={styles.loadMoreText}>{loadingOlder ? 'Loading…' : 'Load earlier entries'}</Text>
          </Pressable>
        ) : null}
      </ScrollView>
      <Modal
        visible={selected != null}
        animationType="slide"
        transparent
        onRequestClose={() => setSelected(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={[styles.levelBadgeLg, { backgroundColor: `${levelColor(selected?.level ?? 'info')}22` }]}>
                <Text style={[styles.levelTextLg, { color: levelColor(selected?.level ?? 'info') }]}>
                  {selected?.level ?? 'info'}
                </Text>
              </View>
              <Text style={styles.modalTitle}>LOG ENTRY</Text>
              <Pressable onPress={() => setSelected(null)} style={styles.closeBtn}>
                <Ionicons name="close" size={18} color={Colors.dark.textSecondary} />
              </Pressable>
            </View>
            {selected ? renderDetail(selected) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.dark.background,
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
  count: {
    color: Colors.dark.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  loadingWrap: {
    paddingVertical: Spacing.six,
  },
  card: {
    backgroundColor: Colors.dark.backgroundElement,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    padding: Spacing.four,
    gap: Spacing.two,
  },
  cardList: {
    backgroundColor: Colors.dark.backgroundElement,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    gap: Spacing.two,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.dark.border,
  },
  entry: {
    flexDirection: 'row',
    gap: Spacing.two,
    paddingVertical: Spacing.one,
  },
  entryPressed: {
    opacity: 0.6,
  },
  entryTime: {
    fontFamily: Fonts.mono,
    fontSize: 11,
    fontWeight: '700',
    width: 44,
  },
  entryBody: {
    flex: 1,
    gap: Spacing.one,
  },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  levelBadge: {
    borderRadius: Radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
    minWidth: 52,
    alignItems: 'center',
  },
  levelText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  entryMessage: {
    flex: 1,
    color: Colors.dark.text,
    fontSize: 12,
    fontFamily: Fonts.mono,
    lineHeight: 16,
  },
  entryMeta: {
    color: Colors.dark.textSecondary,
    fontSize: 10,
    fontFamily: Fonts.mono,
  },
  empty: {
    color: Colors.dark.textSecondary,
    fontSize: 13,
    fontFamily: Fonts.mono,
    textAlign: 'center',
    paddingVertical: Spacing.three,
  },
  loadMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.backgroundElement,
  },
  loadMoreBtnDisabled: {
    opacity: 0.6,
  },
  loadMoreBtnPressed: {
    opacity: 0.7,
  },
  loadMoreText: {
    color: Colors.dark.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  viewFileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.backgroundElement,
  },
  viewFileText: {
    color: Colors.dark.accent,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  modalCard: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '85%',
    backgroundColor: Colors.dark.backgroundElement,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  levelBadgeLg: {
    borderRadius: Radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  levelTextLg: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  modalTitle: {
    flex: 1,
    color: Colors.dark.text,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  closeBtn: {
    padding: 4,
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  detailTimestamp: {
    flex: 1,
    color: Colors.dark.textSecondary,
    fontSize: 11,
    fontFamily: Fonts.mono,
  },
  detailMessage: {
    color: Colors.dark.text,
    fontSize: 14,
    fontWeight: '700',
    fontFamily: Fonts.mono,
  },
  metaList: {
    gap: Spacing.one,
  },
  metaRow: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  metaKey: {
    color: Colors.dark.accent,
    fontSize: 11,
    fontWeight: '700',
    minWidth: 90,
  },
  metaValue: {
    flex: 1,
    color: Colors.dark.textSecondary,
    fontSize: 11,
    fontFamily: Fonts.mono,
  },
});
