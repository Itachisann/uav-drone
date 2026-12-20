import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  convertWind,
  windUnitLabel,
  type Minutely15Point,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '@/theme';

interface NowcastStripProps {
  points: readonly Minutely15Point[];
  nowMs: number;
  windUnit: WindUnit;
}

export function NowcastStrip({ points, nowMs, windUnit }: NowcastStripProps) {
  const upcoming = points
    .filter((p) => p.epochMs >= nowMs - 10 * 60 * 1000)
    .slice(0, 8);

  if (upcoming.length === 0) return null;

  return (
    <GlassCard contentStyle={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>Nowcast 15 min (prossime 2 ore)</Text>
        <Text style={styles.unit}>Suolo · {windUnitLabel(windUnit)}</Text>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {upcoming.map((p) => {
          const spd =
            p.windSpeed10mKmh != null
              ? Math.round(convertWind(p.windSpeed10mKmh, windUnit))
              : '—';
          const gst =
            p.windGusts10mKmh != null
              ? Math.round(convertWind(p.windGusts10mKmh, windUnit))
              : '—';
          const rain = p.precipitationMm ?? 0;

          return (
            <View key={p.epochMs} style={styles.pill}>
              <Text style={styles.time}>{p.time.slice(11, 16)}</Text>
              <Text style={styles.wind}>
                {spd} / {gst}
              </Text>
              <Text style={[styles.rain, rain > 0 && styles.rainActive]}>
                {rain > 0 ? `${rain.toFixed(1)} mm` : 'Asciutto'}
              </Text>
            </View>
          );
        })}
      </ScrollView>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    ...TYPOGRAPHY.cardTitle,
    fontSize: 14,
    color: COLORS.label,
  },
  unit: {
    fontSize: 11,
    color: COLORS.tertiaryLabel,
  },
  row: {
    gap: SPACING.sm,
  },
  pill: {
    backgroundColor: 'rgba(128,128,128,0.12)',
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 7,
    alignItems: 'center',
    minWidth: 68,
    gap: 2,
  },
  time: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  wind: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  rain: {
    fontSize: 10,
    color: COLORS.tertiaryLabel,
  },
  rainActive: {
    color: COLORS.teal,
    fontWeight: '700',
  },
});
