import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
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

interface StatusSegment {
  status: FlightStatus;
  count: number;
}

interface DaySummary {
  date: string;
  weekday: string;
  dayNum: string;
  middayEpochMs: number;
  repWeatherCode: number | null;
  maxRainPct: number;
  segments: StatusSegment[];
}

const PAD = 4;

function classifyHourStatus(
  h: HourlyPoint,
  altitude: AltitudeAGL,
  limits: FlightLimits
): FlightStatus {
  const w = h.wind[altitude];
  const speed = w?.speedKmh ?? 0;
  const gust = w?.gustKmh ?? 0;
  const rainPct = h.precipitationProbabilityPct ?? 0;
  const rainMm = h.precipitationMm ?? 0;

  if (
    gust >= limits.maxGustKmh ||
    speed >= limits.maxWindKmh ||
    rainMm >= 2.0
  ) {
    return 'NO_GO';
  }
  if (
    gust >= limits.maxGustKmh * limits.cautionRatio ||
    speed >= limits.maxWindKmh * limits.cautionRatio ||
    rainPct >= 50 ||
    rainMm >= 0.5
  ) {
    return 'CAUTION';
  }
  return 'GO';
}

/**
 * Compact unified 7-day frosted slider bar with smooth sliding glass highlight
 * and 24h proportional GO/CAUTION/NO_GO flight status bars.
 */
export const DailyForecastCard = React.memo(function DailyForecastCard({
  hourly,
  altitude,
  limits,
  selectedDate,
  onSelectDay,
}: DailyForecastCardProps) {
  const [barWidth, setBarWidth] = useState(0);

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
      if (out.length >= 7) break;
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

      let maxRain = 0;
      for (const h of refItems) {
        if ((h.precipitationProbabilityPct ?? 0) > maxRain) {
          maxRain = h.precipitationProbabilityPct ?? 0;
        }
      }

      // Build proportional 24h chronological status segments across all hours of the day
      const segments: StatusSegment[] = [];
      for (const h of items) {
        const st = classifyHourStatus(h, altitude, limits);
        const last = segments[segments.length - 1];
        if (last && last.status === st) {
          last.count += 1;
        } else {
          segments.push({ status: st, count: 1 });
        }
      }

      out.push({
        date,
        weekday,
        dayNum,
        middayEpochMs: midday.epochMs,
        repWeatherCode: midday.weatherCode,
        maxRainPct: Math.round(maxRain),
        segments,
      });
    }

    return out;
  }, [hourly, altitude, limits]);

  const count = Math.max(1, summaries.length);
  const selectedIndex = Math.max(
    0,
    summaries.findIndex((d) => d.date === selectedDate)
  );
  const slotWidth = barWidth > 0 ? barWidth / count : 0;

  const translateX = useSharedValue(0);
  const initialized = React.useRef(false);

  useEffect(() => {
    if (slotWidth <= 0) return;
    const target = selectedIndex * slotWidth;
    if (!initialized.current) {
      initialized.current = true;
      translateX.set(target);
      return;
    }
    translateX.set(
      withTiming(target, {
        duration: 210,
        easing: Easing.out(Easing.cubic),
      })
    );
  }, [selectedIndex, slotWidth, translateX]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }],
  }));

  return (
    <GlassCard contentStyle={styles.cardPad}>
      <View
        style={styles.sliderTrack}
        onLayout={(e) => {
          const w = Math.floor(e.nativeEvent.layout.width);
          if (w > 40 && Math.abs(w - barWidth) > 1) setBarWidth(w);
        }}
      >
        {slotWidth > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[styles.sliderThumb, { width: slotWidth }, thumbStyle]}
          />
        )}

        {summaries.map((day) => {
          const isSelected = day.date === selectedDate;
          const icon = wmoToSymbolAndColor(day.repWeatherCode, true);

          return (
            <Pressable
              key={day.date}
              onPress={() => {
                onSelectDay(day.date, day.middayEpochMs);
                void Haptics.selectionAsync();
              }}
              style={styles.slot}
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
                  size={17}
                  tintColor={icon.color}
                />
                {day.maxRainPct >= 20 ? (
                  <Text style={styles.rainPct}>{day.maxRainPct}%</Text>
                ) : (
                  <View style={styles.rainSpacer} />
                )}
              </View>

              <View style={styles.statusBar}>
                {day.segments.map((seg, idx) => (
                  <View
                    key={`${day.date}-${idx}`}
                    style={{
                      flex: seg.count,
                      backgroundColor: STATUS_COLORS[seg.status].solid,
                    }}
                  />
                ))}
              </View>
            </Pressable>
          );
        })}
      </View>
    </GlassCard>
  );
});

const styles = StyleSheet.create({
  cardPad: {
    padding: PAD,
  },
  sliderTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  sliderThumb: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: RADIUS.md,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.34)',
  },
  slot: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    gap: 2,
    zIndex: 1,
  },
  weekday: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.2,
    color: COLORS.secondaryLabel,
  },
  dayNum: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  textSelected: {
    color: '#FFFFFF',
  },
  iconBox: {
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  rainPct: {
    fontSize: 8.5,
    fontWeight: '700',
    color: '#64D2FF',
    fontVariant: ['tabular-nums'],
  },
  rainSpacer: {
    height: 10,
  },
  statusBar: {
    width: '78%',
    maxWidth: 38,
    height: 5,
    borderRadius: 2.5,
    overflow: 'hidden',
    flexDirection: 'row',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginTop: 2,
  },
});
