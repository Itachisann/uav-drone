import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import {
  convertWind,
  wmoToSymbolAndColor,
  type AltitudeAGL,
  type FlightLimits,
  type FlightStatus,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, STATUS_COLORS } from '@/theme';

interface DailyForecastCardProps {
  hourly: readonly HourlyPoint[];
  altitude: AltitudeAGL;
  limits: FlightLimits;
  windUnit: WindUnit;
  selectedDate: string;
  onSelectDay: (dateIso: string, middayEpochMs: number) => void;
}

interface DaySummary {
  date: string;
  weekday: string;
  dayNum: string;
  middayEpochMs: number;
  repWeatherCode: number | null;
  maxRainPct: number;
  maxGustKmh: number;
  status: FlightStatus;
}

/**
 * Apple Weather–style horizontal 7-day glass pill selector.
 */
export function DailyForecastCard({
  hourly,
  altitude,
  limits,
  windUnit,
  selectedDate,
  onSelectDay,
}: DailyForecastCardProps) {
  const summaries = useMemo(() => {
    const byDate = new Map<string, HourlyPoint[]>();
    for (const h of hourly) {
      const date = h.time.slice(0, 10);
      const list = byDate.get(date);
      if (list) list.push(h);
      else byDate.set(date, [h]);
    }

    const todayKey = hourly[0]?.time.slice(0, 10);
    const out: DaySummary[] = [];

    for (const [date, items] of byDate.entries()) {
      const d = new Date(`${date}T12:00:00Z`);
      const weekday =
        date === todayKey
          ? 'OGGI'
          : d
              .toLocaleDateString('it-IT', { weekday: 'short' })
              .replace('.', '')
              .toUpperCase();
      const dayNum = String(d.getUTCDate());

      const daytime = items.filter((h) => h.isDay);
      const refItems = daytime.length > 0 ? daytime : items;
      const midday = refItems[Math.floor(refItems.length / 2)] ?? items[0];

      let maxWind = 0;
      let maxGust = 0;
      let maxRain = 0;

      for (const h of refItems) {
        const w = h.wind[altitude];
        if (w?.speedKmh != null && w.speedKmh > maxWind) maxWind = w.speedKmh;
        if (w?.gustKmh != null && w.gustKmh > maxGust) maxGust = w.gustKmh;
        if ((h.precipitationProbabilityPct ?? 0) > maxRain) {
          maxRain = h.precipitationProbabilityPct ?? 0;
        }
      }

      const status: FlightStatus =
        maxGust >= limits.maxGustKmh || maxWind >= limits.maxWindKmh
          ? 'NO_GO'
          : maxGust >= limits.maxGustKmh * limits.cautionRatio ||
              maxWind >= limits.maxWindKmh * limits.cautionRatio ||
              maxRain >= 50
            ? 'CAUTION'
            : 'GO';

      out.push({
        date,
        weekday,
        dayNum,
        middayEpochMs: midday.epochMs,
        repWeatherCode: midday.weatherCode,
        maxRainPct: Math.round(maxRain),
        maxGustKmh: maxGust,
        status,
      });
    }

    return out;
  }, [hourly, altitude, limits]);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.strip}
    >
      {summaries.map((day) => {
        const isSelected = day.date === selectedDate;
        const icon = wmoToSymbolAndColor(day.repWeatherCode, true);
        const gustDisp = Math.round(convertWind(day.maxGustKmh, windUnit));
        const statusColor = STATUS_COLORS[day.status].solid;

        return (
          <Pressable
            key={day.date}
            onPress={() => {
              onSelectDay(day.date, day.middayEpochMs);
              void Haptics.selectionAsync();
            }}
            style={[styles.pill, isSelected && styles.pillSelected]}
          >
            <Text style={[styles.weekday, isSelected && styles.textSelected]}>
              {day.weekday}
            </Text>
            <Text style={[styles.dayNum, isSelected && styles.textSelected]}>
              {day.dayNum}
            </Text>

            <View style={styles.iconBox}>
              <SymbolView
                name={icon.name as SFSymbol}
                size={20}
                tintColor={icon.color}
              />
              {day.maxRainPct >= 20 ? (
                <Text style={styles.rainPct}>{day.maxRainPct}%</Text>
              ) : (
                <View style={styles.rainSpacer} />
              )}
            </View>

            <View style={styles.gustBadge}>
              <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
              <Text style={styles.gustVal}>{gustDisp}</Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  strip: {
    gap: 8,
    paddingVertical: 2,
  },
  pill: {
    width: 64,
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: RADIUS.lg,
    backgroundColor: 'rgba(16, 26, 44, 0.42)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    gap: 3,
  },
  pillSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderColor: 'rgba(255, 255, 255, 0.55)',
  },
  weekday: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.secondaryLabel,
  },
  dayNum: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
    marginBottom: 2,
  },
  textSelected: {
    color: '#FFFFFF',
  },
  iconBox: {
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  rainPct: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#64D2FF',
    fontVariant: ['tabular-nums'],
  },
  rainSpacer: {
    height: 12,
  },
  gustBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
  },
  statusDot: {
    width: 5.5,
    height: 5.5,
    borderRadius: 3,
  },
  gustVal: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
});
