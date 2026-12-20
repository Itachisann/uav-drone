import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  convertWind,
  windUnitLabel,
  type FlyableWindow,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

interface FlyableWindowsBarProps {
  windows: readonly FlyableWindow[];
  windUnit: WindUnit;
  droneName: string;
  onSelectWindow?: (startMs: number) => void;
}

function formatDayHeading(startMs: number): string {
  const start = new Date(startMs);
  const now = new Date();
  if (start.toDateString() === now.toDateString()) return 'Oggi';
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (start.toDateString() === tomorrow.toDateString()) return 'Domani';
  return start.toLocaleDateString('it-IT', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
}

function fmtHour(ms: number): string {
  return new Date(ms).toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function FlyableWindowsBar({
  windows,
  windUnit,
  droneName,
  onSelectWindow,
}: FlyableWindowsBarProps) {
  const unit = windUnitLabel(windUnit);

  return (
    <GlassCard contentStyle={styles.card}>
      <View style={styles.sectionHeader}>
        <View style={styles.sectionHeaderLeft}>
          <SymbolView name="sparkles" size={13} tintColor={COLORS.secondaryLabel} />
          <Text style={styles.sectionTitle}>MIGLIORI FINESTRE DI VOLO</Text>
        </View>
        <Text style={styles.droneTag}>{droneName}</Text>
      </View>

      {windows.length === 0 ? (
        <Text style={styles.emptyText}>
          Nessuna finestra volabile nei prossimi 7 giorni con le soglie attuali di{' '}
          {droneName}.
        </Text>
      ) : (
        <View style={styles.list}>
          {windows.slice(0, 6).map((w, idx) => {
            const palette = STATUS_COLORS[w.status];
            const minW =
              w.minWindKmh != null ? Math.round(convertWind(w.minWindKmh, windUnit)) : null;
            const maxW =
              w.maxWindKmh != null ? Math.round(convertWind(w.maxWindKmh, windUnit)) : null;
            const maxG =
              w.maxGustKmh != null ? Math.round(convertWind(w.maxGustKmh, windUnit)) : null;

            const windSummary =
              minW != null && maxW != null
                ? minW === maxW
                  ? `Vento ${maxW} ${unit}`
                  : `Vento ${minW}–${maxW} ${unit}`
                : 'Vento entro soglia';
            const gustSummary = maxG != null ? ` · Raffiche max ${maxG} ${unit}` : '';
            const rainSummary =
              w.maxPrecipProbPct != null
                ? ` · Pioggia ${Math.round(w.maxPrecipProbPct)}%`
                : '';

            return (
              <Pressable
                key={`${w.startMs}-${w.endMs}`}
                onPress={() => {
                  onSelectWindow?.(w.startMs);
                  void Haptics.selectionAsync();
                }}
                style={[styles.row, idx > 0 && styles.divider]}
              >
                <View style={styles.rowTop}>
                  <View style={styles.timeGroup}>
                    <Text style={styles.dayText}>{formatDayHeading(w.startMs)}</Text>
                    <Text style={styles.rangeText}>
                      {fmtHour(w.startMs)} – {fmtHour(w.endMs)} ({w.durationHours}{' '}
                      {w.durationHours === 1 ? 'ora' : 'ore'})
                    </Text>
                  </View>

                  <View style={[styles.badge, { backgroundColor: palette.soft }]}>
                    <View style={[styles.dot, { backgroundColor: palette.solid }]} />
                    <Text style={[styles.badgeText, { color: palette.solid }]}>
                      {w.status === 'GO' ? 'OTTIMALE' : 'CAUTELA'}
                    </Text>
                  </View>
                </View>

                <Text style={styles.metrics}>
                  {windSummary}
                  {gustSummary}
                  {rainSummary}
                </Text>

                {w.status === 'CAUTION' && w.cautionReason && (
                  <Text style={styles.cautionNote} numberOfLines={1}>
                    Nota: {w.cautionReason}
                  </Text>
                )}
              </Pressable>
            );
          })}
        </View>
      )}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: SPACING.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.secondaryLabel,
  },
  droneTag: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.tertiaryLabel,
  },
  list: {
    marginTop: 2,
  },
  row: {
    paddingVertical: 10,
    gap: 4,
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  timeGroup: {
    flex: 1,
    gap: 1,
  },
  dayText: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.label,
    textTransform: 'capitalize',
  },
  rangeText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.accent,
    fontVariant: ['tabular-nums'],
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  metrics: {
    fontSize: 12,
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  cautionNote: {
    fontSize: 11,
    color: STATUS_COLORS.CAUTION.solid,
  },
  emptyText: {
    fontSize: 13,
    color: STATUS_COLORS.NO_GO.solid,
    paddingVertical: SPACING.sm,
  },
});
