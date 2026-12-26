import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  degreesToCompass,
  formatTemp,
  formatWind,
  type LocalStationObservation,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '@/theme';

interface LocalStationCardProps {
  station: LocalStationObservation;
  windUnit: WindUnit;
}

export function LocalStationCard({ station, windUnit }: LocalStationCardProps) {
  const timeStr = new Date(station.observedAt).toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const badgeLabel = station.network === 'SYNOPTIC' ? 'SYNOPTIC' : 'PWS LIVE';

  return (
    <GlassCard>
      <View style={styles.header}>
        <View style={styles.titleGroup}>
          <SymbolView name="sensor.tag.radiowaves.forward.fill" size={16} tintColor="#30D158" />
          <Text style={styles.title} numberOfLines={1}>
            Stazione locale · {station.name}
          </Text>
        </View>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{badgeLabel}</Text>
        </View>
      </View>

      <Text style={styles.main}>
        Vento reale {formatWind(station.windKmh, windUnit)}
        {station.gustKmh != null
          ? ` (raffiche ${formatWind(station.gustKmh, windUnit)})`
          : ''}
        {station.windKmh != null && station.windKmh <= 2
          ? ' · Calmo'
          : station.windDirDeg != null
            ? ` · ${degreesToCompass(station.windDirDeg)}`
            : ''}
      </Text>

      <Text style={styles.meta}>
        A {station.distanceKm} km · Ore {timeStr}
        {station.temperatureC != null ? ` · ${formatTemp(station.temperatureC)}` : ''}
        {station.humidityPct != null ? ` · UR ${Math.round(station.humidityPct)}%` : ''}
        {station.rainRateMmH != null && station.rainRateMmH > 0
          ? ` · Pioggia ${station.rainRateMmH.toFixed(1)} mm/h`
          : ''}
      </Text>

      <Text style={styles.attribution}>Fonte: {station.attribution}</Text>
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
    backgroundColor: 'rgba(48, 209, 88, 0.16)',
    paddingHorizontal: SPACING.sm,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#30D158',
  },
  main: {
    ...TYPOGRAPHY.body,
    fontWeight: '600',
    color: COLORS.label,
    marginBottom: 2,
  },
  meta: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
  attribution: {
    fontSize: 10,
    color: COLORS.tertiaryLabel,
    marginTop: SPACING.xs,
  },
});
