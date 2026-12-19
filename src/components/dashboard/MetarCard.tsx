import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  formatVisibility,
  formatWind,
  knotsToKmh,
  type Metar,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '@/theme';

interface MetarCardProps {
  metar: Metar;
  windUnit: WindUnit;
}

export function MetarCard({ metar, windUnit }: MetarCardProps) {
  const windStr =
    metar.windKt != null
      ? formatWind(knotsToKmh(metar.windKt), windUnit)
      : 'Calmo';
  const gustStr =
    metar.gustKt != null
      ? ` (raffiche ${formatWind(knotsToKmh(metar.gustKt), windUnit)})`
      : '';

  return (
    <GlassCard>
      <View style={styles.header}>
        <View style={styles.titleGroup}>
          <SymbolView name="airplane.arrival" size={16} tintColor={COLORS.teal} />
          <Text style={styles.title}>
            METAR · {metar.station.icao} ({metar.station.name})
          </Text>
        </View>
        {metar.flightCategory && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{metar.flightCategory}</Text>
          </View>
        )}
      </View>

      <Text style={styles.meta}>
        A {metar.distanceKm} km · Vento reale {windStr}
        {gustStr} · QNH {metar.qnhHpa ?? '—'} hPa · Vis{' '}
        {formatVisibility(metar.visibilityM)}
      </Text>

      {metar.raw.length > 0 && (
        <View style={styles.rawBox}>
          <Text style={styles.rawText}>{metar.raw}</Text>
        </View>
      )}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  title: {
    ...TYPOGRAPHY.cardTitle,
    fontSize: 15,
    color: COLORS.label,
    flex: 1,
  },
  badge: {
    backgroundColor: 'rgba(100, 210, 255, 0.18)',
    paddingHorizontal: SPACING.sm,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.teal,
  },
  meta: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
    marginBottom: SPACING.sm,
  },
  rawBox: {
    backgroundColor: 'rgba(128,128,128,0.12)',
    borderRadius: RADIUS.sm,
    padding: SPACING.sm,
  },
  rawText: {
    fontFamily: 'Menlo',
    fontSize: 11,
    color: COLORS.label,
  },
});
