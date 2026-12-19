import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { FlyableWindow } from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

interface FlyableWindowsBarProps {
  windows: readonly FlyableWindow[];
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

export function FlyableWindowsBar({ windows }: FlyableWindowsBarProps) {
  if (windows.length === 0) {
    return (
      <View style={styles.emptyBox}>
        <Text style={styles.emptyText}>
          Nessuna finestra volabile trovata nei prossimi 7 giorni con le soglie attuali.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>Migliori finestre di volo</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        {windows.slice(0, 10).map((w) => {
          const palette = STATUS_COLORS[w.status];
          return (
            <View
              key={`${w.startMs}-${w.endMs}`}
              style={[styles.chip, { backgroundColor: palette.soft }]}
            >
              <View style={[styles.dot, { backgroundColor: palette.solid }]} />
              <Text style={[styles.chipText, { color: palette.solid }]}>
                {formatWindowLabel(w)}
              </Text>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: SPACING.xs,
  },
  label: {
    ...TYPOGRAPHY.sectionTitle,
    color: COLORS.secondaryLabel,
    marginLeft: SPACING.xs,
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
  emptyBox: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    backgroundColor: STATUS_COLORS.NO_GO.soft,
  },
  emptyText: {
    ...TYPOGRAPHY.caption,
    color: STATUS_COLORS.NO_GO.solid,
  },
});
