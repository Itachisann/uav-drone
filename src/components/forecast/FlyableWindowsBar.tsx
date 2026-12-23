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

            const windLabel =
              minW != null && maxW != null
                ? minW === maxW
                  ? `${maxW}`
                  : `${minW}–${maxW}`
                : '—';
            const rainPct =
              w.maxPrecipProbPct != null ? Math.round(w.maxPrecipProbPct) : 0;
            const altIsGo = (w.recommendedMaxAltitudeStatus ?? w.status) === 'GO';
            const altColor = altIsGo
              ? STATUS_COLORS.GO.solid
              : STATUS_COLORS.CAUTION.solid;

            return (
              <Pressable
                key={`${w.startMs}-${w.endMs}`}
                onPress={() => {
                  onSelectWindow?.(w.startMs);
                  void Haptics.selectionAsync();
                }}
                style={({ pressed }) => [
                  styles.windowCard,
                  idx === 0 && styles.windowCardTop,
                  pressed && styles.windowCardPressed,
                ]}
              >
                <View
                  style={[styles.accentBar, { backgroundColor: palette.solid }]}
                />

                <View style={styles.cardBody}>
                  {/* Top row: Day + Time + Duration | Status pill */}
                  <View style={styles.rowTop}>
                    <View style={styles.timeGroup}>
                      <View style={styles.dayRow}>
                        <Text style={styles.dayText}>
                          {formatDayHeading(w.startMs)}
                        </Text>
                        <View style={styles.durationChip}>
                          <Text style={styles.durationText}>
                            {w.durationHours}h
                          </Text>
                        </View>
                        {w.qualityScore != null && (
                          <View style={styles.scoreChip}>
                            <Text style={styles.scoreText}>
                              {w.qualityScore}/100
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.rangeText}>
                        {fmtHour(w.startMs)} – {fmtHour(w.endMs)}
                      </Text>
                    </View>

                    <View
                      style={[styles.badge, { backgroundColor: palette.soft }]}
                    >
                      <View
                        style={[styles.dot, { backgroundColor: palette.solid }]}
                      />
                      <Text style={[styles.badgeText, { color: palette.solid }]}>
                        {w.status === 'GO' ? 'CONSIGLIATO' : 'ATTENZIONE'}
                      </Text>
                    </View>
                  </View>

                  {/* Middle row: Compact metric pills (Wind/Gusts, Rain, Recommended Max Altitude) */}
                  <View style={styles.pillsRow}>
                    <View style={styles.metricPill}>
                      <SymbolView
                        name="wind"
                        size={11}
                        tintColor="#64D2FF"
                      />
                      <Text style={styles.metricPillText}>
                        {windLabel}
                        {maxG != null ? `/${maxG}` : ''} {unit}
                      </Text>
                    </View>

                    <View style={styles.metricPill}>
                      <SymbolView
                        name="drop.fill"
                        size={11}
                        tintColor={rainPct > 0 ? '#64D2FF' : COLORS.tertiaryLabel}
                      />
                      <Text style={styles.metricPillText}>{rainPct}%</Text>
                    </View>

                    {w.recommendedMaxAltitudeM != null && (
                      <View
                        style={[
                          styles.metricPill,
                          {
                            backgroundColor: altIsGo
                              ? 'rgba(48, 209, 88, 0.14)'
                              : 'rgba(255, 214, 10, 0.14)',
                            borderWidth: StyleSheet.hairlineWidth,
                            borderColor: altIsGo
                              ? 'rgba(48, 209, 88, 0.32)'
                              : 'rgba(255, 214, 10, 0.32)',
                          },
                        ]}
                      >
                        <SymbolView
                          name="arrow.up.to.line"
                          size={11}
                          tintColor={altColor}
                        />
                        <Text
                          style={[styles.altRecommendText, { color: altColor }]}
                        >
                          Max {w.recommendedMaxAltitudeM}m
                        </Text>
                      </View>
                    )}
                  </View>

                  {/* Optional compact caution note */}
                  {w.status === 'CAUTION' && w.cautionReason && (
                    <View style={styles.cautionRow}>
                      <SymbolView
                        name="exclamationmark.triangle.fill"
                        size={10}
                        tintColor={STATUS_COLORS.CAUTION.solid}
                      />
                      <Text style={styles.cautionNote} numberOfLines={1}>
                        {w.cautionReason}
                      </Text>
                    </View>
                  )}
                </View>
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
    gap: SPACING.sm,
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
    gap: 8,
  },
  windowCard: {
    flexDirection: 'row',
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.055)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.11)',
    overflow: 'hidden',
  },
  windowCardTop: {
    backgroundColor: 'rgba(255, 255, 255, 0.085)',
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  windowCardPressed: {
    opacity: 0.8,
  },
  accentBar: {
    width: 3.5,
  },
  cardBody: {
    flex: 1,
    paddingHorizontal: 11,
    paddingVertical: 10,
    gap: 7,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  timeGroup: {
    flex: 1,
    gap: 2,
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dayText: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.label,
    textTransform: 'capitalize',
  },
  durationChip: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  durationText: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  scoreChip: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(100, 210, 255, 0.14)',
  },
  scoreText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64D2FF',
    fontVariant: ['tabular-nums'],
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
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.35,
  },
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
  },
  metricPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  altRecommendText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cautionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  cautionNote: {
    flex: 1,
    fontSize: 11,
    color: STATUS_COLORS.CAUTION.solid,
  },
  emptyText: {
    fontSize: 13,
    color: STATUS_COLORS.NO_GO.solid,
    paddingVertical: SPACING.sm,
  },
});
