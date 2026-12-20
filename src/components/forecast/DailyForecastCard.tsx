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

/**
 * Separate, untitled 7-day forecast card in Apple Weather style with a
 * green->orange->red range bar and a high-contrast protruding limit pin.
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
  const gustLimitPct = Math.min(98, (limits.maxGustKmh / weekMax) * 100);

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
          <Pressable
            key={day.date}
            onPress={() => {
              onSelectDay(day.date, day.middayEpochMs);
              void Haptics.selectionAsync();
            }}
            style={[
              styles.row,
              idx > 0 && styles.divider,
              isSelected && styles.rowSelected,
            ]}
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

            <View style={styles.trackWrap}>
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

              {/* High-contrast protruding white+red pin (always visible over any bar color) */}
              <View style={[styles.limitPin, { left: `${gustLimitPct}%` }]}>
                <View style={styles.limitPinDot} />
                <View style={styles.limitPinStem} />
              </View>
            </View>

            <Text style={styles.maxVal}>{maxDisp}</Text>
          </Pressable>
        );
      })}

      {/* Clear legend at bottom */}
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

        <View style={styles.legendItem}>
          <View style={styles.legendPin}>
            <View style={styles.limitPinDot} />
            <View style={styles.legendPinStem} />
          </View>
          <Text style={styles.legendText}>
            Limite raffiche {formatWind(limits.maxGustKmh, windUnit)}
          </Text>
        </View>
      </View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: SPACING.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 11,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
  },
  rowSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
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
  trackWrap: {
    flex: 1,
    height: 18,
    justifyContent: 'center',
    position: 'relative',
  },
  barTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    overflow: 'hidden',
    position: 'relative',
  },
  barFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 3,
  },
  limitPin: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 6,
    marginLeft: -3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  limitPinDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: STATUS_COLORS.NO_GO.solid,
    borderWidth: 1,
    borderColor: '#FFFFFF',
    marginBottom: 1,
  },
  limitPinStem: {
    width: 2,
    height: 11,
    borderRadius: 1,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOpacity: 0.85,
    shadowRadius: 1.5,
    shadowOffset: { width: 0, height: 0 },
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
    marginTop: 4,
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
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendPin: {
    alignItems: 'center',
  },
  legendPinStem: {
    width: 2,
    height: 8,
    borderRadius: 1,
    backgroundColor: '#FFFFFF',
  },
  legendText: {
    fontSize: 11,
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
});
