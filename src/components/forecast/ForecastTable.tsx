import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  convertWind,
  degreesToCompass,
  windUnitLabel,
  type AltitudeAGL,
  type FlightVerdict,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

interface ForecastTableProps {
  hourly: readonly HourlyPoint[];
  verdicts: readonly FlightVerdict[];
  altitude: AltitudeAGL;
  windUnit: WindUnit;
}

export function ForecastTable({
  hourly,
  verdicts,
  altitude,
  windUnit,
}: ForecastTableProps) {
  const days = useMemo(
    () => Array.from(new Set(hourly.map((h) => h.time.slice(0, 10)))),
    [hourly]
  );
  const [selectedDay, setSelectedDay] = useState(days[0] ?? '');

  const verdictByEpoch = useMemo(
    () => new Map(verdicts.map((v) => [v.epochMs, v])),
    [verdicts]
  );

  const activeDay = days.includes(selectedDay) ? selectedDay : days[0] ?? '';
  const rows = useMemo(
    () => hourly.filter((h) => h.time.startsWith(activeDay)),
    [hourly, activeDay]
  );

  return (
    <View style={styles.wrapper}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.dayPills}
      >
        {days.map((day) => {
          const d = new Date(`${day}T12:00:00Z`);
          const label = d.toLocaleDateString('it-IT', {
            weekday: 'short',
            day: 'numeric',
          });
          const active = day === activeDay;
          return (
            <Pressable
              key={day}
              onPress={() => setSelectedDay(day)}
              style={[styles.dayPill, active && styles.dayPillActive]}
            >
              <Text style={[styles.dayPillText, active && styles.dayPillTextActive]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <GlassCard contentStyle={styles.tableContent}>
        <View style={[styles.row, styles.headerRow]}>
          <Text style={[styles.cell, styles.colHour, styles.headerText]}>Ora</Text>
          <Text style={[styles.cell, styles.colStatus, styles.headerText]}>Esito</Text>
          <Text style={[styles.cell, styles.colWind, styles.headerText]}>
            Vento ({windUnitLabel(windUnit)})
          </Text>
          <Text style={[styles.cell, styles.colDir, styles.headerText]}>Dir</Text>
          <Text style={[styles.cell, styles.colSmall, styles.headerText]}>Piog.</Text>
          <Text style={[styles.cell, styles.colSmall, styles.headerText]}>Nubi</Text>
          <Text style={[styles.cell, styles.colSmall, styles.headerText]}>Temp</Text>
        </View>

        {rows.map((h, idx) => {
          const v = verdictByEpoch.get(h.epochMs);
          const status = v?.status ?? 'GO';
          const w = h.wind[altitude];
          const spd =
            w?.speedKmh != null ? Math.round(convertWind(w.speedKmh, windUnit)) : '—';
          const gst =
            w?.gustKmh != null ? Math.round(convertWind(w.gustKmh, windUnit)) : '—';

          return (
            <View
              key={h.epochMs}
              style={[styles.row, idx > 0 && styles.divider]}
            >
              <Text style={[styles.cell, styles.colHour, styles.bold]}>
                {h.time.slice(11, 16)}
              </Text>
              <View style={[styles.colStatus, styles.statusWrap]}>
                <View
                  style={[styles.dot, { backgroundColor: STATUS_COLORS[status].solid }]}
                />
              </View>
              <Text style={[styles.cell, styles.colWind]}>
                {spd} / {gst}
              </Text>
              <Text style={[styles.cell, styles.colDir]}>
                {degreesToCompass(w?.directionDeg ?? null)}
              </Text>
              <Text style={[styles.cell, styles.colSmall]}>
                {h.precipitationProbabilityPct != null
                  ? `${Math.round(h.precipitationProbabilityPct)}%`
                  : '—'}
              </Text>
              <Text style={[styles.cell, styles.colSmall]}>
                {h.cloud.total != null ? `${Math.round(h.cloud.total)}%` : '—'}
              </Text>
              <Text style={[styles.cell, styles.colSmall]}>
                {h.temperatureC != null ? `${Math.round(h.temperatureC)}°` : '—'}
              </Text>
            </View>
          );
        })}
      </GlassCard>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: SPACING.md,
  },
  dayPills: {
    gap: SPACING.sm,
  },
  dayPill: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.secondaryBackground,
  },
  dayPillActive: {
    backgroundColor: COLORS.accent,
  },
  dayPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    textTransform: 'capitalize',
  },
  dayPillTextActive: {
    color: '#FFFFFF',
  },
  tableContent: {
    padding: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: SPACING.md,
  },
  headerRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  headerText: {
    ...TYPOGRAPHY.caption,
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.tertiaryLabel,
  },
  cell: {
    fontSize: 13,
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  bold: {
    fontWeight: '700',
  },
  colHour: { width: 46 },
  colStatus: { width: 36 },
  colWind: { flex: 1 },
  colDir: { width: 34, textAlign: 'center' },
  colSmall: { width: 42, textAlign: 'right' },
  statusWrap: { alignItems: 'center' },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
});
