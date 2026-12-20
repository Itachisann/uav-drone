import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import type { FlyableWindow } from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

interface FlyableWindowsBarProps {
  windows: readonly FlyableWindow[];
  onSelectWindow?: (startMs: number) => void;
}

function formatWindowLabel(w: FlyableWindow): string {
  const start = new Date(w.startMs);
  const end = new Date(w.endMs);
  const now = new Date();
  const isToday = start.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow = start.toDateString() === tomorrow.toDateString();

  const day = isToday
    ? 'Oggi'
    : isTomorrow
      ? 'Domani'
      : start.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' });
  const hStart = String(start.getHours()).padStart(2, '0');
  const hEnd = String(end.getHours()).padStart(2, '0');
  return `${day} ${hStart}–${hEnd}`;
}

export function FlyableWindowsBar({
  windows,
  onSelectWindow,
}: FlyableWindowsBarProps) {
  return (
    <GlassCard contentStyle={styles.card}>
      <View style={styles.sectionHeader}>
        <SymbolView name="sparkles" size={13} tintColor={COLORS.secondaryLabel} />
        <Text style={styles.sectionTitle}>MIGLIORI FINESTRE DI VOLO</Text>
      </View>

      {windows.length === 0 ? (
        <Text style={styles.emptyText}>
          Nessuna finestra volabile nei prossimi 7 giorni con le soglie attuali.
        </Text>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scroll}
        >
          {windows.slice(0, 10).map((w) => {
            const palette = STATUS_COLORS[w.status];
            return (
              <Pressable
                key={`${w.startMs}-${w.endMs}`}
                onPress={() => {
                  onSelectWindow?.(w.startMs);
                  void Haptics.selectionAsync();
                }}
                style={[styles.chip, { backgroundColor: palette.soft }]}
              >
                <View style={[styles.dot, { backgroundColor: palette.solid }]} />
                <Text style={[styles.chipText, { color: palette.solid }]}>
                  {formatWindowLabel(w)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingBottom: SPACING.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.secondaryLabel,
  },
  scroll: {
    gap: SPACING.sm,
    paddingVertical: 2,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: SPACING.md,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  emptyText: {
    fontSize: 13,
    color: STATUS_COLORS.NO_GO.solid,
  },
});
