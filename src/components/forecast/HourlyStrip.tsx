import React from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  convertWind,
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
  selectedEpochMs: number;
  onSelectHour: (epochMs: number) => void;
}

export function HourlyStrip({
  hourly,
  verdicts,
  altitude,
  windUnit,
  selectedEpochMs,
  onSelectHour,
}: HourlyStripProps) {
  const verdictByEpoch = React.useMemo(
    () => new Map(verdicts.map((v) => [v.epochMs, v])),
    [verdicts]
  );

  return (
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
        const wind = item.wind[altitude];
        const speed =
          wind?.speedKmh != null ? Math.round(convertWind(wind.speedKmh, windUnit)) : '—';
        const gust =
          wind?.gustKmh != null ? Math.round(convertWind(wind.gustKmh, windUnit)) : '—';
        const date = new Date(item.epochMs);
        const dayStr = date.toLocaleDateString('it-IT', { weekday: 'short' });
        const hourStr = item.time.slice(11, 16);

        return (
          <Pressable
            onPress={() => {
              onSelectHour(item.epochMs);
              void Haptics.selectionAsync();
            }}
            style={[
              styles.card,
              selected && styles.cardSelected,
              { borderColor: selected ? STATUS_COLORS[status].solid : COLORS.separator },
            ]}
          >
            <Text style={styles.day}>{dayStr}</Text>
            <Text style={styles.hour}>{hourStr}</Text>
            <View
              style={[styles.dot, { backgroundColor: STATUS_COLORS[status].solid }]}
            />
            <Text style={styles.wind}>{speed}</Text>
            <Text style={styles.gust}>R {gust}</Text>
            <Text style={styles.rain}>
              {item.precipitationProbabilityPct != null
                ? `${Math.round(item.precipitationProbabilityPct)}%`
                : '—'}
            </Text>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  list: {
    gap: SPACING.sm,
    paddingVertical: 2,
  },
  card: {
    width: 66,
    alignItems: 'center',
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.xs,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.secondaryBackground,
    borderWidth: 1,
    gap: 3,
  },
  cardSelected: {
    borderWidth: 2,
  },
  day: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.tertiaryLabel,
    textTransform: 'uppercase',
  },
  hour: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginVertical: 2,
  },
  wind: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  gust: {
    fontSize: 11,
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  rain: {
    fontSize: 11,
    color: COLORS.teal,
    fontVariant: ['tabular-nums'],
  },
});
