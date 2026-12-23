import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import type { AltitudeAGL, FlightTimeEstimate } from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

interface FlightTimeCardProps {
  estimate: FlightTimeEstimate;
  altitude: AltitudeAGL;
  tempC: number | null;
}

export const FlightTimeCard = React.memo(function FlightTimeCard({
  estimate,
  altitude,
  tempC,
}: FlightTimeCardProps) {
  const statusColor = STATUS_COLORS[estimate.status].solid;
  const fillPct = Math.max(
    8,
    Math.min(100, Math.round((estimate.estimatedMin / estimate.nominalMin) * 100))
  );

  return (
    <GlassCard contentStyle={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <SymbolView
            name="battery.75percent"
            size={14}
            tintColor={COLORS.secondaryLabel}
          />
          <Text style={styles.headerTitle}>
            AUTONOMIA REALE · {altitude} m AGL
          </Text>
        </View>
        {tempC != null && (
          <Text style={styles.tempTag}>{Math.round(tempC)}°C</Text>
        )}
      </View>

      <View style={styles.mainRow}>
        <View style={styles.valueGroup}>
          <Text style={[styles.bigMinutes, { color: statusColor }]}>
            ~{estimate.estimatedMin}
          </Text>
          <Text style={styles.unitLabel}>min</Text>
        </View>
        <View style={styles.nominalCol}>
          <Text style={styles.nominalText}>
            su {estimate.nominalMin} min nominali
          </Text>
          <Text style={styles.reserveText}>
            inclusa riserva RTH {estimate.reservePct}%
          </Text>
        </View>
      </View>

      {/* Progress bar showing real usable endurance vs nominal spec */}
      <View style={styles.barTrack}>
        <View
          style={[
            styles.barFill,
            { width: `${fillPct}%`, backgroundColor: statusColor },
          ]}
        />
      </View>

      {/* Factor breakdown pills */}
      <View style={styles.pillsRow}>
        <View style={styles.pill}>
          <SymbolView
            name="thermometer.snowflake"
            size={11}
            tintColor={estimate.tempPenaltyPct > 0 ? '#64D2FF' : '#30D158'}
          />
          <Text style={styles.pillText}>
            {estimate.tempPenaltyPct > 0
              ? `Freddo -${estimate.tempPenaltyPct}%`
              : 'Temp. OK'}
          </Text>
        </View>

        <View style={styles.pill}>
          <SymbolView
            name="wind"
            size={11}
            tintColor={estimate.windPenaltyPct >= 15 ? '#FF9F0A' : '#64D2FF'}
          />
          <Text style={styles.pillText}>
            {estimate.windPenaltyPct > 0
              ? `Vento -${estimate.windPenaltyPct}%`
              : 'Vento OK'}
          </Text>
        </View>

        {estimate.altitudePenaltyPct > 0 && (
          <View style={styles.pill}>
            <SymbolView name="mountain.2.fill" size={11} tintColor="#FF9F0A" />
            <Text style={styles.pillText}>
              Quota -{estimate.altitudePenaltyPct}%
            </Text>
          </View>
        )}
      </View>

      <Text style={styles.advice}>{estimate.advice}</Text>
    </GlassCard>
  );
});

const styles = StyleSheet.create({
  card: {
    gap: SPACING.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: COLORS.secondaryLabel,
  },
  tempTag: {
    fontSize: 11,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.68)',
    fontVariant: ['tabular-nums'],
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  valueGroup: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  bigMinutes: {
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
    lineHeight: 38,
  },
  unitLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.secondaryLabel,
  },
  nominalCol: {
    alignItems: 'flex-end',
    gap: 1,
  },
  nominalText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  reserveText: {
    fontSize: 11,
    color: COLORS.secondaryLabel,
  },
  barTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
  },
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.86)',
    fontVariant: ['tabular-nums'],
  },
  advice: {
    fontSize: 12,
    color: COLORS.secondaryLabel,
    lineHeight: 16,
  },
});
