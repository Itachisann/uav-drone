import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  convertWind,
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

interface DailyForecastCardProps {
  hourly: readonly HourlyPoint[];
  verdicts: readonly FlightVerdict[];
  altitude: AltitudeAGL;
  limits: FlightLimits;
  windUnit: WindUnit;
  selectedDate: string;
  onSelectDay: (dateIso: string, firstEpochMs: number) => void;
}

interface DaySummary {
  date: string;
  label: string;
  firstEpochMs: number;
  repWeatherCode: number | null;
  maxRainPct: number;
  minWindKmh: number;
  maxGustKmh: number;
  bestStatus: FlightStatus;
  okHours: number;
  cautionHours: number;
}

export function DailyForecastCard({
  hourly,
  verdicts,
  altitude,
  limits,
  windUnit,
  selectedDate,
  onSelectDay,
}: DailyForecastCardProps) {
  const summaries = useMemo(() => {
    const verdictByEpoch = new Map(verdicts.map((v) => [v.epochMs, v]));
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
      let okHours = 0;
      let cautionHours = 0;

      for (const h of refItems) {
        const w = h.wind[altitude];
        if (w?.speedKmh != null && w.speedKmh < minWind) minWind = w.speedKmh;
        if (w?.gustKmh != null && w.gustKmh > maxGust) maxGust = w.gustKmh;
        if ((h.precipitationProbabilityPct ?? 0) > maxRain) {
          maxRain = h.precipitationProbabilityPct ?? 0;
        }
        const st = verdictByEpoch.get(h.epochMs)?.status ?? 'GO';
        if (st === 'GO') okHours += 1;
        else if (st === 'CAUTION') cautionHours += 1;
      }

      const bestStatus: FlightStatus =
        okHours > 0 ? 'GO' : cautionHours > 0 ? 'CAUTION' : 'NO_GO';

      out.push({
        date,
        label,
        firstEpochMs: midday.epochMs,
        repWeatherCode: midday.weatherCode,
        maxRainPct: Math.round(maxRain),
        minWindKmh: minWind === Infinity ? 0 : minWind,
        maxGustKmh: maxGust,
        bestStatus,
        okHours,
        cautionHours,
      });
    }

    return out;
  }, [hourly, verdicts, altitude]);

  const weekMax = Math.max(
    limits.maxGustKmh * 1.25,
    ...summaries.map((s) => s.maxGustKmh),
    35
  );
  const gustLimitPct = Math.min(100, (limits.maxGustKmh / weekMax) * 100);

  return (
    <GlassCard contentStyle={styles.card}>
      <View style={styles.sectionHeader}>
        <View style={styles.sectionHeaderLeft}>
          <SymbolView name="calendar" size={13} tintColor={COLORS.secondaryLabel} />
          <Text style={styles.sectionTitle}>PREVISIONI 7 GIORNI · {altitude} m</Text>
        </View>
        <Text style={styles.unitHint}>{windUnitLabel(windUnit)}</Text>
      </View>

      <Text style={styles.subHint}>
        Tocca un giorno per esplorarlo · Tacca rossa = limite raffiche del tuo drone
      </Text>

      {/* Column legend */}
      <View style={styles.colHeader}>
        <Text style={[styles.colHeaderText, { width: 64 }]}>Giorno</Text>
        <Text style={[styles.colHeaderText, { width: 34, textAlign: 'center' }]}>
          Meteo
        </Text>
        <Text style={[styles.colHeaderText, { width: 32, textAlign: 'right' }]}>
          Min
        </Text>
        <Text style={[styles.colHeaderText, { flex: 1, textAlign: 'center' }]}>
          Range vento → raffiche
        </Text>
        <Text style={[styles.colHeaderText, { width: 38, textAlign: 'left' }]}>
          Raff.
        </Text>
      </View>

      {summaries.map((day, idx) => {
        const isSelected = day.date === selectedDate;
        const icon = wmoToSymbolAndColor(day.repWeatherCode, true);
        const leftPct = Math.min(92, (day.minWindKmh / weekMax) * 100);
        const rightPct = Math.min(
          100,
          Math.max(leftPct + 8, (day.maxGustKmh / weekMax) * 100)
        );
        const statusColor = STATUS_COLORS[day.bestStatus].solid;

        const minDisp = Math.round(convertWind(day.minWindKmh, windUnit));
        const maxDisp = Math.round(convertWind(day.maxGustKmh, windUnit));
        const hoursLabel =
          day.okHours > 0
            ? `${day.okHours} h OK`
            : day.cautionHours > 0
              ? `${day.cautionHours} h caut.`
              : 'No volo';

        return (
          <Pressable
            key={day.date}
            onPress={() => {
              onSelectDay(day.date, day.firstEpochMs);
              void Haptics.selectionAsync();
            }}
            style={[
              styles.row,
              idx > 0 && styles.divider,
              isSelected && styles.rowSelected,
            ]}
          >
            <View style={styles.dayCol}>
              <Text style={[styles.dayLabel, isSelected && styles.dayLabelSelected]}>
                {day.label}
              </Text>
              <Text style={[styles.hoursTag, { color: statusColor }]}>
                {hoursLabel}
              </Text>
            </View>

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

            <View style={styles.barTrack}>
              <View
                style={[
                  styles.barFill,
                  {
                    left: `${leftPct}%`,
                    width: `${rightPct - leftPct}%`,
                    backgroundColor: statusColor,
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
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: SPACING.md,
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
  subHint: {
    fontSize: 11,
    color: COLORS.tertiaryLabel,
    marginTop: 6,
    marginBottom: 8,
  },
  colHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: 6,
    paddingBottom: 4,
  },
  colHeaderText: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.tertiaryLabel,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
  },
  rowSelected: {
    backgroundColor: 'rgba(10, 132, 255, 0.14)',
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  dayCol: {
    width: 64,
    gap: 1,
  },
  dayLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.label,
    textTransform: 'capitalize',
  },
  dayLabelSelected: {
    color: COLORS.accent,
    fontWeight: '700',
  },
  hoursTag: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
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
    width: 32,
    textAlign: 'right',
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    flex: 1,
    height: 7,
    borderRadius: 4,
    backgroundColor: 'rgba(155, 166, 184, 0.2)',
    overflow: 'hidden',
    position: 'relative',
  },
  barFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 4,
  },
  limitTick: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    opacity: 0.9,
  },
  maxVal: {
    width: 38,
    textAlign: 'left',
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
});
