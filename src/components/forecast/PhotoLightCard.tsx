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
  return `${fmtTime(range[0])}–${fmtTime(range[1])}`;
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
      <SymbolView name={icon} size={16} tintColor={color} />
      <Text style={styles.rowLabel} numberOfLines={1}>
        {label}
      </Text>
      <Text
        style={styles.rowValue}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.82}
      >
        {value}
      </Text>
    </View>
  );
}

interface PhotoLightCardProps {
  sun: DailySun;
  hour: HourlyPoint | null;
}

export function PhotoLightCard({ sun, hour }: PhotoLightCardProps) {
  return (
    <GlassCard contentStyle={styles.card}>
      <View style={styles.sectionHeader}>
        <SymbolView name="sun.horizon.fill" size={13} tintColor={COLORS.secondaryLabel} />
        <Text style={styles.sectionTitle} numberOfLines={1}>
          LUCE FOTOGRAFICA & NUVOLE
        </Text>
      </View>

      <View style={styles.list}>
        <LightRow
          icon="sunrise.fill"
          color="#FF9F0A"
          label="Alba / Tramonto"
          value={`${fmtTime(sun.sunrise)} · ${fmtTime(sun.sunset)}`}
        />
        <LightRow
          icon="sun.horizon.fill"
          color="#FFD60A"
          label="Golden Hour"
          value={`${fmtRange(sun.goldenMorning)} · ${fmtRange(sun.goldenEvening)}`}
        />
        <LightRow
          icon="sparkles"
          color="#64D2FF"
          label="Blue Hour"
          value={`${fmtRange(sun.blueMorning)} · ${fmtRange(sun.blueEvening)}`}
        />
        <LightRow
          icon="moon.stars.fill"
          color="#5E5CE6"
          label="Crepuscolo civile (ENAC)"
          value={`${fmtTime(sun.civilDawn)} · ${fmtTime(sun.civilDusk)}`}
        />
      </View>

      {hour && (
        <View style={styles.cloudBox}>
          <View style={styles.cloudItem}>
            <Text style={styles.cloudVal}>
              {hour.cloud.low != null ? `${Math.round(hour.cloud.low)}%` : '—'}
            </Text>
            <Text style={styles.cloudLbl}>Nubi basse</Text>
          </View>
          <View style={styles.cloudItem}>
            <Text style={styles.cloudVal}>
              {hour.cloud.mid != null ? `${Math.round(hour.cloud.mid)}%` : '—'}
            </Text>
            <Text style={styles.cloudLbl}>Nubi medie</Text>
          </View>
          <View style={styles.cloudItem}>
            <Text style={styles.cloudVal}>
              {hour.cloud.high != null ? `${Math.round(hour.cloud.high)}%` : '—'}
            </Text>
            <Text style={styles.cloudLbl}>Nubi alte</Text>
          </View>
        </View>
      )}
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
    gap: 6,
    paddingBottom: SPACING.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
  },
  sectionTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.secondaryLabel,
  },
  list: {
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 3,
  },
  rowLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    color: COLORS.label,
  },
  rowValue: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  cloudBox: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: SPACING.sm,
    marginTop: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  cloudItem: {
    alignItems: 'center',
    gap: 2,
  },
  cloudVal: {
    ...TYPOGRAPHY.metricValue,
    fontSize: 18,
    color: COLORS.label,
  },
  cloudLbl: {
    fontSize: 11,
    color: COLORS.secondaryLabel,
  },
});
