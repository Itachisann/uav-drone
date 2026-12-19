import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import type { DailySun, HourlyPoint } from '@/domain';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtRange(range: [number, number]): string {
  return `${fmtTime(range[0])} – ${fmtTime(range[1])}`;
}

interface LightRowProps {
  icon: SFSymbol;
  color: string;
  label: string;
  value: string;
}

function LightRow({ icon, color, label, value }: LightRowProps) {
  return (
    <View style={styles.row}>
      <SymbolView name={icon} size={18} tintColor={color} />
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

interface PhotoLightCardProps {
  sun: DailySun;
  hour: HourlyPoint | null;
}

export function PhotoLightCard({ sun, hour }: PhotoLightCardProps) {
  return (
    <View style={styles.wrapper}>
      <GlassCard>
        <Text style={styles.title}>Luce fotografica & Effemeridi</Text>
        <Text style={styles.subtitle}>
          Giorno {sun.date} · Crepuscolo civile = riferimento volo notturno ENAC
        </Text>

        <View style={styles.list}>
          <LightRow
            icon="moon.stars.fill"
            color="#5E5CE6"
            label="Crepuscolo civile (alba)"
            value={fmtTime(sun.civilDawn)}
          />
          <LightRow
            icon="sparkles"
            color="#64D2FF"
            label="Blue Hour mattino"
            value={fmtRange(sun.blueMorning)}
          />
          <LightRow
            icon="sunrise.fill"
            color="#FF9F0A"
            label="Alba"
            value={fmtTime(sun.sunrise)}
          />
          <LightRow
            icon="sun.horizon.fill"
            color="#FFD60A"
            label="Golden Hour mattino"
            value={fmtRange(sun.goldenMorning)}
          />
          <LightRow
            icon="sun.max.fill"
            color="#FFD60A"
            label="Mezzogiorno solare"
            value={fmtTime(sun.solarNoon)}
          />
          <LightRow
            icon="sun.horizon.fill"
            color="#FF9F0A"
            label="Golden Hour sera"
            value={fmtRange(sun.goldenEvening)}
          />
          <LightRow
            icon="sunset.fill"
            color="#FF6961"
            label="Tramonto"
            value={fmtTime(sun.sunset)}
          />
          <LightRow
            icon="sparkles"
            color="#64D2FF"
            label="Blue Hour sera"
            value={fmtRange(sun.blueEvening)}
          />
          <LightRow
            icon="moon.stars.fill"
            color="#5E5CE6"
            label="Crepuscolo civile (sera)"
            value={fmtTime(sun.civilDusk)}
          />
        </View>
      </GlassCard>

      {hour && (
        <GlassCard>
          <Text style={styles.title}>Copertura nuvolosa per strati</Text>
          <View style={styles.cloudRow}>
            <View style={styles.cloudItem}>
              <Text style={styles.cloudVal}>
                {hour.cloud.low != null ? `${Math.round(hour.cloud.low)}%` : '—'}
              </Text>
              <Text style={styles.cloudLbl}>Basse (&lt;2 km)</Text>
            </View>
            <View style={styles.cloudItem}>
              <Text style={styles.cloudVal}>
                {hour.cloud.mid != null ? `${Math.round(hour.cloud.mid)}%` : '—'}
              </Text>
              <Text style={styles.cloudLbl}>Medie (2–6 km)</Text>
            </View>
            <View style={styles.cloudItem}>
              <Text style={styles.cloudVal}>
                {hour.cloud.high != null ? `${Math.round(hour.cloud.high)}%` : '—'}
              </Text>
              <Text style={styles.cloudLbl}>Alte (&gt;6 km)</Text>
            </View>
          </View>
        </GlassCard>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: SPACING.md,
  },
  title: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
    marginBottom: 2,
  },
  subtitle: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
    marginBottom: SPACING.md,
  },
  list: {
    gap: SPACING.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 4,
  },
  rowLabel: {
    flex: 1,
    ...TYPOGRAPHY.body,
    color: COLORS.label,
  },
  rowValue: {
    ...TYPOGRAPHY.body,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  cloudRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginTop: SPACING.md,
  },
  cloudItem: {
    alignItems: 'center',
    gap: 4,
  },
  cloudVal: {
    ...TYPOGRAPHY.metricValue,
    fontSize: 22,
    color: COLORS.label,
  },
  cloudLbl: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
});
