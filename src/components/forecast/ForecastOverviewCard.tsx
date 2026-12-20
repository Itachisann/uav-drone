import React, { useMemo } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  convertWind,
  formatWind,
  windUnitLabel,
  wmoToSymbolAndColor,
  type AltitudeAGL,
  type FlightLimits,
  type FlightStatus,
  type FlightVerdict,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

interface ForecastOverviewCardProps {
  visibleHourly: readonly HourlyPoint[];
  allUpcomingHourly: readonly HourlyPoint[];
  verdicts: readonly FlightVerdict[];
  altitude: AltitudeAGL;
  limits: FlightLimits;
  windUnit: WindUnit;
  nowEpochMs: number;
  selectedEpochMs: number;
  selectedDate: string;
  onSelectHour: (epochMs: number) => void;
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
  bestStatus: FlightStatus;
}

export function ForecastOverviewCard({
  visibleHourly,
  allUpcomingHourly,
  verdicts,
  altitude,
  limits,
  windUnit,
  nowEpochMs,
  selectedEpochMs,
  selectedDate,
  onSelectHour,
  onSelectDay,
}: ForecastOverviewCardProps) {
  const verdictByEpoch = useMemo(
    () => new Map(verdicts.map((v) => [v.epochMs, v])),
    [verdicts]
  );

  const daySummaries = useMemo(() => {
    const byDate = new Map<string, HourlyPoint[]>();
    for (const h of allUpcomingHourly) {
      const date = h.time.slice(0, 10);
      const list = byDate.get(date);
      if (list) list.push(h);
      else byDate.set(date, [h]);
    }

    const todayKey = allUpcomingHourly[0]?.time.slice(0, 10);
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
      let hasGo = false;
      let hasCaution = false;

      for (const h of refItems) {
        const w = h.wind[altitude];
        if (w?.speedKmh != null && w.speedKmh < minWind) minWind = w.speedKmh;
        if (w?.gustKmh != null && w.gustKmh > maxGust) maxGust = w.gustKmh;
        if ((h.precipitationProbabilityPct ?? 0) > maxRain) {
          maxRain = h.precipitationProbabilityPct ?? 0;
        }
        const st = verdictByEpoch.get(h.epochMs)?.status ?? 'GO';
        if (st === 'GO') hasGo = true;
        else if (st === 'CAUTION') hasCaution = true;
      }

      const bestStatus: FlightStatus = hasGo
        ? 'GO'
        : hasCaution
          ? 'CAUTION'
          : 'NO_GO';

      out.push({
        date,
        label,
        middayEpochMs: midday.epochMs,
        repWeatherCode: midday.weatherCode,
        maxRainPct: Math.round(maxRain),
        minWindKmh: minWind === Infinity ? 0 : minWind,
        maxGustKmh: maxGust,
        bestStatus,
      });
    }

    return out;
  }, [allUpcomingHourly, altitude, verdictByEpoch]);

  const weekMax = Math.max(
    limits.maxGustKmh * 1.25,
    ...daySummaries.map((s) => s.maxGustKmh),
    35
  );
  const gustLimitPct = Math.min(100, (limits.maxGustKmh / weekMax) * 100);

  return (
    <GlassCard contentStyle={styles.card}>
      {/* Unified header */}
      <View style={styles.sectionHeader}>
        <View style={styles.sectionHeaderLeft}>
          <SymbolView name="clock" size={13} tintColor={COLORS.secondaryLabel} />
          <Text style={styles.sectionTitle}>PREVISIONI · {altitude} m</Text>
        </View>
        <Text style={styles.unitHint}>{windUnitLabel(windUnit)}</Text>
      </View>

      {/* Hourly strip (compact hours: Adesso, 20, 21...) */}
      <FlatList
        horizontal
        data={visibleHourly}
        keyExtractor={(item) => String(item.epochMs)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.hourlyList}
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
          const hourLabel = isNow ? 'Adesso' : item.time.slice(11, 13);

          return (
            <Pressable
              onPress={() => {
                onSelectHour(item.epochMs);
                void Haptics.selectionAsync();
              }}
              style={[styles.hourCol, selected && styles.hourColSelected]}
            >
              <Text style={[styles.hourText, selected && styles.hourTextSelected]}>
                {hourLabel}
              </Text>

              <View style={styles.iconWrap}>
                <SymbolView
                  name={icon.name as SFSymbol}
                  size={20}
                  tintColor={icon.color}
                />
                {rainPct >= 15 ? (
                  <Text style={styles.rainText}>{Math.round(rainPct)}%</Text>
                ) : (
                  <View style={styles.rainSpacer} />
                )}
              </View>

              <View
                style={[styles.dot, { backgroundColor: STATUS_COLORS[status].solid }]}
              />

              <View style={styles.metricRow}>
                <SymbolView name="wind" size={11} tintColor={COLORS.secondaryLabel} />
                <Text style={styles.windVal}>{speed}</Text>
              </View>

              <View style={styles.metricRow}>
                <SymbolView name="tornado" size={11} tintColor="#FF9F0A" />
                <Text style={styles.gustVal}>{gust}</Text>
              </View>
            </Pressable>
          );
        }}
      />

      {/* Hairline divider between hourly and 7-day */}
      <View style={styles.sectionDivider} />

      {/* 7-day Apple Weather rows */}
      <View>
        {daySummaries.map((day, idx) => {
          const isSelected = day.date === selectedDate;
          const icon = wmoToSymbolAndColor(day.repWeatherCode, true);
          const leftPct = Math.min(92, (day.minWindKmh / weekMax) * 100);
          const rightPct = Math.min(
            100,
            Math.max(leftPct + 8, (day.maxGustKmh / weekMax) * 100)
          );
          const minDisp = Math.round(convertWind(day.minWindKmh, windUnit));
          const maxDisp = Math.round(convertWind(day.maxGustKmh, windUnit));

          const colorAt = (kmh: number): string => {
            if (kmh >= limits.maxGustKmh) return STATUS_COLORS.NO_GO.solid;
            if (kmh >= limits.maxGustKmh * limits.cautionRatio) {
              return STATUS_COLORS.CAUTION.solid;
            }
            return STATUS_COLORS.GO.solid;
          };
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
                styles.dayRow,
                idx > 0 && styles.dayDivider,
                isSelected && styles.dayRowSelected,
              ]}
            >
              <Text style={[styles.dayLabel, isSelected && styles.dayLabelSelected]}>
                {day.label}
              </Text>

              <View style={styles.dayIconCol}>
                <SymbolView
                  name={icon.name as SFSymbol}
                  size={18}
                  tintColor={icon.color}
                />
                {day.maxRainPct >= 20 && (
                  <Text style={styles.rainText}>{day.maxRainPct}%</Text>
                )}
              </View>

              <Text style={styles.minVal}>{minDisp}</Text>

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
                <View
                  style={[
                    styles.limitTick,
                    {
                      left: `${gustLimitPct}%`,
                      backgroundColor: STATUS_COLORS.NO_GO.solid,
                    },
                  ]}
                />
              </View>

              <Text style={styles.maxVal}>{maxDisp}</Text>
            </Pressable>
          );
        })}
      </View>

      {/* Clear visual legend explaining the range bar & red gust limit */}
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
          <View
            style={[
              styles.legendTick,
              { backgroundColor: STATUS_COLORS.NO_GO.solid },
            ]}
          />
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
  hourlyList: {
    gap: 4,
    paddingVertical: 2,
  },
  hourCol: {
    width: 58,
    alignItems: 'center',
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    gap: 4,
  },
  hourColSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.13)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  hourText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  hourTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 36,
    gap: 2,
  },
  rainText: {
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
  windVal: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  gustVal: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  sectionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.separator,
    marginVertical: 2,
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 11,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
  },
  dayRowSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
  },
  dayDivider: {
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
  dayIconCol: {
    width: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  minVal: {
    width: 28,
    textAlign: 'right',
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(155, 166, 184, 0.22)',
    overflow: 'hidden',
    position: 'relative',
  },
  barFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 3,
  },
  limitTick: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    opacity: 0.95,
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
  legendTick: {
    width: 3,
    height: 12,
    borderRadius: 2,
  },
  legendText: {
    fontSize: 11,
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
});
