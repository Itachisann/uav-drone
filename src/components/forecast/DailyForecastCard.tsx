import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  convertWind,
  formatWind,
  wmoToSymbolAndColor,
  type AltitudeAGL,
  type FlightLimits,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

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
  label: string;
  middayEpochMs: number;
  repWeatherCode: number | null;
  maxRainPct: number;
  minWindKmh: number;
  maxGustKmh: number;
}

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
      const label =
        date === todayKey
          ? 'Oggi'
          : d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' });

      const daytime = items.filter((h) => h.isDay);
      const refItems = daytime.length > 0 ? daytime : items;
      const midday = refItems[Math.floor(refItems.length / 2)] ?? items[0];

      let minWind = Infinity;
      let maxGust = 0;
      let maxRain = 0;

      for (const h of refItems) {
        const w = h.wind[altitude];
        if (w?.speedKmh != null && w.speedKmh < minWind) minWind = w.speedKmh;
        if (w?.gustKmh != null && w.gustKmh > maxGust) maxGust = w.gustKmh;
        if ((h.precipitationProbabilityPct ?? 0) > maxRain) {
          maxRain = h.precipitationProbabilityPct ?? 0;
        }
      }

      out.push({
        date,
        label,
        middayEpochMs: midday.epochMs,
        repWeatherCode: midday.weatherCode,
        maxRainPct: Math.round(maxRain),
        minWindKmh: minWind === Infinity ? 0 : minWind,
        maxGustKmh: maxGust,
      });
    }

    return out;
  }, [hourly, altitude]);

  const weekMax = Math.max(
    limits.maxGustKmh * 1.25,
    ...summaries.map((s) => s.maxGustKmh),
    35
  );
  const windLimitPct = Math.min(97, Math.max(3, (limits.maxWindKmh / weekMax) * 100));
  const gustLimitPct = Math.min(97, Math.max(3, (limits.maxGustKmh / weekMax) * 100));

  const colorAt = (kmh: number): string => {
    if (kmh >= limits.maxGustKmh) return STATUS_COLORS.NO_GO.solid;
    if (kmh >= limits.maxGustKmh * limits.cautionRatio) {
      return STATUS_COLORS.CAUTION.solid;
    }
    return STATUS_COLORS.GO.solid;
  };

  return (
    <GlassCard contentStyle={styles.card}>
      {summaries.map((day, idx) => {
        const isSelected = day.date === selectedDate;
        const icon = wmoToSymbolAndColor(day.repWeatherCode, true);
        const leftPct = Math.min(92, (day.minWindKmh / weekMax) * 100);
        const rightPct = Math.min(
          100,
          Math.max(leftPct + 8, (day.maxGustKmh / weekMax) * 100)
        );
        const minDisp = Math.round(convertWind(day.minWindKmh, windUnit));
        const maxDisp = Math.round(convertWind(day.maxGustKmh, windUnit));
        const midKmh = (day.minWindKmh + day.maxGustKmh) / 2;
        const barGradient: readonly [string, string, string] = [
          colorAt(day.minWindKmh),
          colorAt(midKmh),
          colorAt(day.maxGustKmh),
        ];

        return (
          <View key={day.date} style={idx > 0 ? styles.dividerWrap : undefined}>
            <Pressable
              onPress={() => {
                onSelectDay(day.date, day.middayEpochMs);
                void Haptics.selectionAsync();
              }}
              style={[styles.row, isSelected && styles.rowSelected]}
            >
              <Text style={[styles.dayLabel, isSelected && styles.dayLabelSelected]}>
                {day.label}
              </Text>

              <View style={styles.iconCol}>
                <SymbolView
                  name={icon.name as SFSymbol}
                  size={18}
                  tintColor={icon.color}
                />
                {day.maxRainPct >= 20 && (
                  <Text style={styles.rainPct}>{day.maxRainPct}%</Text>
                )}
              </View>

              <Text style={styles.minVal}>{minDisp}</Text>

              {/* Track with yellow (wind) & red (gust) vertical bar + floating dot above */}
              <View style={styles.barTrackWrap}>
                <View style={styles.barTrack}>
                  <LinearGradient
                    colors={barGradient}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={[
                      styles.barFill,
                      {
                        left: `${leftPct}%`,
                        width: `${rightPct - leftPct}%`,
                      },
                    ]}
                  />
                </View>

                <View
                  pointerEvents="none"
                  style={[styles.pinContainer, { left: `${windLimitPct}%` }]}
                >
                  <View style={[styles.pinDot, styles.pinDotYellow]} />
                  <View style={[styles.pinStem, styles.pinStemYellow]} />
                </View>

                <View
                  pointerEvents="none"
                  style={[styles.pinContainer, { left: `${gustLimitPct}%` }]}
                >
                  <View style={[styles.pinDot, styles.pinDotRed]} />
                  <View style={[styles.pinStem, styles.pinStemRed]} />
                </View>
              </View>

              <Text style={styles.maxVal}>{maxDisp}</Text>
            </Pressable>
          </View>
        );
      })}

      {/* Clean visual legend */}
      <View style={styles.legendWrap}>
        <View style={styles.legendBarRow}>
          <Text style={styles.legendText}>Vento min</Text>
          <LinearGradient
            colors={[
              STATUS_COLORS.GO.solid,
              STATUS_COLORS.CAUTION.solid,
              STATUS_COLORS.NO_GO.solid,
            ]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={styles.legendMiniBar}
          />
          <Text style={styles.legendText}>Raffica max</Text>
        </View>

        <View style={styles.legendPinsRow}>
          <View style={styles.legendItem}>
            <View style={styles.legendPin}>
              <View style={[styles.legendPinDot, styles.pinDotYellow]} />
              <View style={[styles.legendPinStem, styles.pinStemYellow]} />
            </View>
            <Text style={styles.legendText}>
              Vento ({formatWind(limits.maxWindKmh, windUnit)})
            </Text>
          </View>
          <View style={styles.legendItem}>
            <View style={styles.legendPin}>
              <View style={[styles.legendPinDot, styles.pinDotRed]} />
              <View style={[styles.legendPinStem, styles.pinStemRed]} />
            </View>
            <Text style={styles.legendText}>
              Raffiche ({formatWind(limits.maxGustKmh, windUnit)})
            </Text>
          </View>
        </View>
      </View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: SPACING.md,
    gap: 2,
  },
  dividerWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
    paddingTop: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
  },
  rowSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  dayLabel: {
    width: 64,
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.label,
    textTransform: 'capitalize',
  },
  dayLabelSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  iconCol: {
    width: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rainPct: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64D2FF',
    fontVariant: ['tabular-nums'],
  },
  minVal: {
    width: 28,
    textAlign: 'right',
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  barTrackWrap: {
    flex: 1,
    justifyContent: 'center',
    paddingTop: 7,
    position: 'relative',
  },
  barTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
    position: 'relative',
  },
  pinContainer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 8,
    marginLeft: -4,
    alignItems: 'center',
  },
  pinDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    borderWidth: 1,
    borderColor: 'rgba(10, 16, 28, 0.9)',
  },
  pinDotYellow: {
    backgroundColor: '#FFD60A',
  },
  pinDotRed: {
    backgroundColor: '#FF453A',
  },
  pinStem: {
    width: 2,
    flex: 1,
    marginTop: -1,
    borderBottomLeftRadius: 1,
    borderBottomRightRadius: 1,
  },
  pinStemYellow: {
    backgroundColor: '#FFD60A',
  },
  pinStemRed: {
    backgroundColor: '#FF453A',
  },
  barFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 4,
  },
  maxVal: {
    width: 30,
    textAlign: 'left',
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  legendWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingTop: SPACING.sm,
    marginTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  legendBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendMiniBar: {
    width: 34,
    height: 5,
    borderRadius: 3,
  },
  legendPinsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.md,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendPin: {
    width: 8,
    height: 13,
    alignItems: 'center',
  },
  legendPinDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  legendPinStem: {
    width: 2,
    height: 7,
    borderRadius: 1,
  },
  legendText: {
    fontSize: 11,
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
});
