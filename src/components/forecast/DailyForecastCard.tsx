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
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  wmoToSymbolAndColor,
  type AltitudeAGL,
  type FlightLimits,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS } from '@/theme';

interface DailyForecastCardProps {
  hourly: readonly HourlyPoint[];
  altitude: AltitudeAGL;
  limits: FlightLimits;
  windUnit: WindUnit;
  selectedDate: string;
  onSelectDay: (dateIso: string, middayEpochMs: number) => void;
}

interface GradientStop {
  offset: number;
  color: string;
}

interface DaySummary {
  date: string;
  weekday: string;
  dayNum: string;
  middayEpochMs: number;
  repWeatherCode: number | null;
  maxRainPct: number;
  gradientStops: GradientStop[];
}

const PAD = 4;

// Semantic flight colors: GO (#30D158) -> CAUTION (#FFD60A) -> NO_GO (#FF453A)
const RGB_GO: readonly [number, number, number] = [48, 209, 88];
const RGB_CAUTION: readonly [number, number, number] = [255, 214, 10];
const RGB_NO_GO: readonly [number, number, number] = [255, 69, 58];

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): string {
  const c = Math.max(0, Math.min(1, t));
  const r = Math.round(a[0] + (b[0] - a[0]) * c);
  const g = Math.round(a[1] + (b[1] - a[1]) * c);
  const bl = Math.round(a[2] + (b[2] - a[2]) * c);
  return `rgb(${r},${g},${bl})`;
}

function severityToColor(severity: number): string {
  const s = Math.max(0, Math.min(1, severity));
  if (s <= 0.5) {
    return lerpRgb(RGB_GO, RGB_CAUTION, s * 2);
  }
  return lerpRgb(RGB_CAUTION, RGB_NO_GO, (s - 0.5) * 2);
}

function computeHourSeverity(
  h: HourlyPoint,
  altitude: AltitudeAGL,
  limits: FlightLimits
): number {
  const w = h.wind[altitude];
  const speed = w?.speedKmh ?? 0;
  const gust = w?.gustKmh ?? 0;
  const rainPct = h.precipitationProbabilityPct ?? 0;
  const rainMm = h.precipitationMm ?? 0;

  const windRatio = limits.maxWindKmh > 0 ? speed / limits.maxWindKmh : 0;
  const gustRatio = limits.maxGustKmh > 0 ? gust / limits.maxGustKmh : 0;
  const peakRatio = Math.max(windRatio, gustRatio);

  const cautionStart = Math.max(0.1, limits.cautionRatio * 0.8);
  const cautionMid = Math.max(cautionStart + 0.05, limits.cautionRatio);

  let windSev = 0;
  if (peakRatio >= 1) {
    windSev = 1;
  } else if (peakRatio >= cautionMid) {
    windSev = 0.5 + ((peakRatio - cautionMid) / (1 - cautionMid)) * 0.5;
  } else if (peakRatio > cautionStart) {
    windSev = ((peakRatio - cautionStart) / (cautionMid - cautionStart)) * 0.5;
  }

  let rainSev = 0;
  if (rainMm >= 2.0) {
    rainSev = 1;
  } else if (rainMm >= 0.5) {
    rainSev = 0.5 + ((rainMm - 0.5) / 1.5) * 0.5;
  } else if (rainPct >= 50) {
    rainSev = 0.5 + Math.min(0.4, ((rainPct - 50) / 50) * 0.4);
  } else if (rainPct >= 30) {
    rainSev = ((rainPct - 30) / 20) * 0.5;
  }

  return Math.max(windSev, rainSev);
}

function buildDayGradientStops(
  items: readonly HourlyPoint[],
  altitude: AltitudeAGL,
  limits: FlightLimits
): GradientStop[] {
  if (items.length === 0) {
    return [
      { offset: 0, color: severityToColor(0) },
      { offset: 1, color: severityToColor(0) },
    ];
  }
  if (items.length === 1) {
    const c = severityToColor(computeHourSeverity(items[0], altitude, limits));
    return [
      { offset: 0, color: c },
      { offset: 1, color: c },
    ];
  }

  const raw = items.map((h) => computeHourSeverity(h, altitude, limits));
  // Light neighbor smoothing so color transitions across hours look silky & gradual
  const smoothed = raw.map((val, i) => {
    if (i === 0) return val * 0.75 + raw[1] * 0.25;
    if (i === raw.length - 1) return val * 0.75 + raw[i - 1] * 0.25;
    return raw[i - 1] * 0.2 + val * 0.6 + raw[i + 1] * 0.2;
  });

  const lastIdx = smoothed.length - 1;
  return smoothed.map((sev, i) => ({
    offset: i / lastIdx,
    color: severityToColor(sev),
  }));
}

/**
 * Compact unified 7-day frosted slider bar with smooth sliding glass highlight
 * and 24h gradual GO/CAUTION/NO_GO flight status gradient bars.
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

      const gradientStops = buildDayGradientStops(items, altitude, limits);

      out.push({
        date,
        weekday,
        dayNum,
        middayEpochMs: midday.epochMs,
        repWeatherCode: midday.weatherCode,
        maxRainPct: Math.round(maxRain),
        gradientStops,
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
          const gradId = `day-status-${day.date}`;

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
                <Svg width="100%" height={5}>
                  <Defs>
                    <LinearGradient
                      id={gradId}
                      x1="0%"
                      y1="0%"
                      x2="100%"
                      y2="0%"
                    >
                      {day.gradientStops.map((stop, idx) => (
                        <Stop
                          key={idx}
                          offset={`${(stop.offset * 100).toFixed(1)}%`}
                          stopColor={stop.color}
                        />
                      ))}
                    </LinearGradient>
                  </Defs>
                  <Rect
                    x="0"
                    y="0"
                    width="100%"
                    height="5"
                    rx="2.5"
                    ry="2.5"
                    fill={`url(#${gradId})`}
                  />
                </Svg>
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
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginTop: 2,
  },
});
