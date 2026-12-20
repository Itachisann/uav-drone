import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';
import { SymbolView } from 'expo-symbols';
import { MODEL_SHORT_LABELS } from '@/api';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  ALTITUDES,
  convertWind,
  degreesToCompass,
  formatTemp,
  formatVisibility,
  formatWind,
  windUnitLabel,
  wmoDescriptionIt,
  type AltitudeAGL,
  type FlightLimits,
  type FlightVerdict,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

interface WindProfileChartProps {
  hour: HourlyPoint;
  selectedAltitude: AltitudeAGL;
  limits: FlightLimits;
  windUnit: WindUnit;
  verdict?: FlightVerdict | null;
  onSelectAltitude?: (alt: AltitudeAGL) => void;
}

const ORDERED_LEVELS: readonly AltitudeAGL[] = [...ALTITUDES].reverse();

export function WindProfileChart({
  hour,
  selectedAltitude,
  limits,
  windUnit,
  verdict,
  onSelectAltitude,
}: WindProfileChartProps) {
  const maxRef = Math.max(
    limits.maxGustKmh * 1.25,
    ...ORDERED_LEVELS.map((a) => hour.wind[a]?.gustKmh ?? 0),
    35
  );

  const windLimitPct = Math.min(100, (limits.maxWindKmh / maxRef) * 100);
  const gustLimitPct = Math.min(100, (limits.maxGustKmh / maxRef) * 100);

  return (
    <GlassCard contentStyle={styles.card}>
      {/* Apple Weather style uppercase section header */}
      <View style={styles.sectionHeader}>
        <View style={styles.sectionHeaderLeft}>
          <SymbolView name="wind" size={13} tintColor={COLORS.secondaryLabel} />
          <Text style={styles.sectionTitle}>
            PROFILO VENTO · {hour.time.slice(11, 16)}
          </Text>
        </View>
        <Text style={styles.modelTag}>{MODEL_SHORT_LABELS[hour.source]}</Text>
      </View>

      {/* Clean non-overlapping Flexbox rows */}
      <View style={styles.rows}>
        {ORDERED_LEVELS.map((alt) => {
          const level = hour.wind[alt];
          const speedKmh = level?.speedKmh ?? 0;
          const gustKmh = level?.gustKmh ?? speedKmh;
          const dir = level?.directionDeg ?? 0;
          const isSelected = alt === selectedAltitude;

          const speedDisplay = Math.round(convertWind(speedKmh, windUnit));
          const gustDisplay = Math.round(convertWind(gustKmh, windUnit));

          const speedPct = Math.min(100, Math.max(4, (speedKmh / maxRef) * 100));
          const gustPct = Math.min(100, Math.max(speedPct, (gustKmh / maxRef) * 100));

          const barColor =
            gustKmh >= limits.maxGustKmh || speedKmh >= limits.maxWindKmh
              ? STATUS_COLORS.NO_GO.solid
              : gustKmh >= limits.maxGustKmh * limits.cautionRatio ||
                  speedKmh >= limits.maxWindKmh * limits.cautionRatio
                ? STATUS_COLORS.CAUTION.solid
                : STATUS_COLORS.GO.solid;

          return (
            <Pressable
              key={alt}
              onPress={() => onSelectAltitude?.(alt)}
              style={[styles.row, isSelected && styles.rowSelected]}
            >
              {/* Col 1: Altitude */}
              <Text style={[styles.altLabel, isSelected && styles.altLabelSelected]}>
                {alt} m
              </Text>

              {/* Col 2: Responsive bar + gust whisker + limit ticks */}
              <View style={styles.trackWrap}>
                <View style={styles.track}>
                  {/* Gust extension */}
                  <View
                    style={[
                      styles.gustFill,
                      {
                        width: `${gustPct}%`,
                        backgroundColor: barColor,
                      },
                    ]}
                  />
                  {/* Mean wind fill */}
                  <View
                    style={[
                      styles.meanFill,
                      {
                        width: `${speedPct}%`,
                        backgroundColor: barColor,
                      },
                    ]}
                  />
                  {/* Limit ticks */}
                  <View
                    style={[
                      styles.limitTick,
                      { left: `${windLimitPct}%`, backgroundColor: STATUS_COLORS.CAUTION.solid },
                    ]}
                  />
                  <View
                    style={[
                      styles.limitTick,
                      { left: `${gustLimitPct}%`, backgroundColor: STATUS_COLORS.NO_GO.solid },
                    ]}
                  />
                </View>
              </View>

              {/* Col 3: Crisp direction arrow */}
              <View style={styles.arrowWrap}>
                <Svg width={16} height={16} viewBox="-8 -8 16 16">
                  <Polygon
                    points="0,-6 4.5,5 0,2.5 -4.5,5"
                    fill="#64D2FF"
                    rotation={(dir + 180) % 360}
                  />
                </Svg>
              </View>

              {/* Col 4: Clear numeric readout + compass */}
              <View style={styles.readout}>
                <Text style={styles.speedText} numberOfLines={1}>
                  {speedDisplay}
                  <Text style={styles.gustText}> / {gustDisplay}</Text>
                </Text>
                <Text style={styles.dirText} numberOfLines={1}>
                  {degreesToCompass(level?.directionDeg ?? null)} · {windUnitLabel(windUnit)}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      {/* Subtle footer with limits + conditions */}
      <View style={styles.footer}>
        <Text style={styles.legend}>
          Soglie drone: {formatWind(limits.maxWindKmh, windUnit)} (vento) ·{' '}
          {formatWind(limits.maxGustKmh, windUnit)} (raffiche)
        </Text>
        <Text style={styles.summary}>
          {wmoDescriptionIt(hour.weatherCode)} · {formatTemp(hour.temperatureC)} · Vis{' '}
          {formatVisibility(hour.visibilityM)} · Base nubi{' '}
          {hour.cloudBaseM != null ? `${hour.cloudBaseM} m` : '—'}
        </Text>
        {verdict && verdict.blocking.length > 0 && (
          <View style={styles.warnings}>
            {verdict.blocking.slice(0, 2).map((b) => (
              <Text
                key={b.key}
                style={[styles.warningText, { color: STATUS_COLORS[b.status].solid }]}
              >
                • {b.message}
              </Text>
            ))}
          </View>
        )}
      </View>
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
  modelTag: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.teal,
  },
  rows: {
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 7,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
  },
  rowSelected: {
    backgroundColor: 'rgba(10, 132, 255, 0.14)',
  },
  altLabel: {
    width: 44,
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  altLabelSelected: {
    color: COLORS.accent,
    fontWeight: '700',
  },
  trackWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  track: {
    height: 10,
    borderRadius: 5,
    backgroundColor: 'rgba(155, 166, 184, 0.18)',
    overflow: 'hidden',
    position: 'relative',
  },
  gustFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 5,
    opacity: 0.35,
  },
  meanFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 5,
  },
  limitTick: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    opacity: 0.9,
  },
  arrowWrap: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  readout: {
    width: 78,
    alignItems: 'flex-end',
  },
  speedText: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  gustText: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.secondaryLabel,
  },
  dirText: {
    fontSize: 10,
    color: COLORS.tertiaryLabel,
  },
  footer: {
    paddingTop: SPACING.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
    gap: 4,
  },
  legend: {
    fontSize: 11,
    color: COLORS.tertiaryLabel,
  },
  summary: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
  warnings: {
    marginTop: 2,
    gap: 2,
  },
  warningText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
