import React from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  convertWind,
  windUnitLabel,
  wmoToSymbolAndColor,
  type AltitudeAGL,
  type FlightVerdict,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

interface HourlyStripProps {
  hourly: readonly HourlyPoint[];
  verdicts: readonly FlightVerdict[];
  altitude: AltitudeAGL;
  windUnit: WindUnit;
  nowEpochMs: number;
  selectedEpochMs: number;
  onSelectHour: (epochMs: number) => void;
}

export function HourlyStrip({
  hourly,
  verdicts,
  altitude,
  windUnit,
  nowEpochMs,
  selectedEpochMs,
  onSelectHour,
}: HourlyStripProps) {
  const verdictByEpoch = React.useMemo(
    () => new Map(verdicts.map((v) => [v.epochMs, v])),
    [verdicts]
  );

  return (
    <GlassCard contentStyle={styles.card}>
      <View style={styles.sectionHeader}>
        <View style={styles.sectionHeaderLeft}>
          <SymbolView name="clock" size={13} tintColor={COLORS.secondaryLabel} />
          <Text style={styles.sectionTitle}>
            PREVISIONI ORARIE · {altitude} m
          </Text>
        </View>
        <Text style={styles.unitHint}>{windUnitLabel(windUnit)}</Text>
      </View>

      <FlatList
        horizontal
        data={hourly}
        keyExtractor={(item) => String(item.epochMs)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const v = verdictByEpoch.get(item.epochMs);
          const status = v?.status ?? 'GO';
          const selected = item.epochMs === selectedEpochMs;
          const isNow = item.epochMs === nowEpochMs;
          const wind = item.wind[altitude];
          const speed =
            wind?.speedKmh != null
              ? Math.round(convertWind(wind.speedKmh, windUnit))
              : '—';
          const gust =
            wind?.gustKmh != null
              ? Math.round(convertWind(wind.gustKmh, windUnit))
              : '—';
          const rainPct = item.precipitationProbabilityPct ?? 0;
          const icon = wmoToSymbolAndColor(item.weatherCode, item.isDay);
          const hourLabel = isNow ? 'Adesso' : item.time.slice(11, 16);

          return (
            <Pressable
              onPress={() => {
                onSelectHour(item.epochMs);
                void Haptics.selectionAsync();
              }}
              style={[styles.col, selected && styles.colSelected]}
            >
              <Text style={[styles.hour, selected && styles.hourSelected]}>
                {hourLabel}
              </Text>

              <View style={styles.iconWrap}>
                <SymbolView
                  name={icon.name as SFSymbol}
                  size={20}
                  tintColor={icon.color}
                />
                {rainPct >= 15 ? (
                  <Text style={styles.rain}>{Math.round(rainPct)}%</Text>
                ) : (
                  <View style={styles.rainSpacer} />
                )}
              </View>

              <View
                style={[styles.dot, { backgroundColor: STATUS_COLORS[status].solid }]}
              />

              <View style={styles.metricRow}>
                <SymbolView name="wind" size={11} tintColor={COLORS.secondaryLabel} />
                <Text style={styles.wind}>{speed}</Text>
              </View>

              <View style={styles.metricRow}>
                <SymbolView name="tornado" size={11} tintColor="#FF9F0A" />
                <Text style={styles.gust}>{gust}</Text>
              </View>
            </Pressable>
          );
        }}
      />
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
  unitHint: {
    fontSize: 11,
    color: COLORS.tertiaryLabel,
  },
  list: {
    gap: 4,
    paddingTop: 2,
  },
  col: {
    width: 62,
    alignItems: 'center',
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    gap: 4,
  },
  colSelected: {
    backgroundColor: 'rgba(10, 132, 255, 0.16)',
  },
  hour: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  hourSelected: {
    color: COLORS.accent,
    fontWeight: '700',
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 36,
    gap: 2,
  },
  rain: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64D2FF',
    fontVariant: ['tabular-nums'],
  },
  rainSpacer: {
    height: 12,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginBottom: 1,
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  wind: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  gust: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
});
