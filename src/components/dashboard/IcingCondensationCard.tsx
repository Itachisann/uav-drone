import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import type {
  AltitudeAGL,
  IcingCondensationAssessment,
  RiskLevel,
} from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

interface IcingCondensationCardProps {
  assessment: IcingCondensationAssessment;
  altitude: AltitudeAGL;
}

function riskAccentColor(level: RiskLevel): string {
  switch (level) {
    case 'HIGH':
      return '#FF453A';
    case 'MODERATE':
      return '#FFD60A';
    case 'LOW':
      return '#64D2FF';
    case 'NONE':
      return '#30D158';
  }
}

interface SubRiskBoxProps {
  title: string;
  symbol: SFSymbol;
  risk: RiskLevel;
  label: string;
  detail: string;
}

function SubRiskBox({ title, symbol, risk, label, detail }: SubRiskBoxProps) {
  const color = riskAccentColor(risk);
  return (
    <View style={styles.subBox}>
      <View style={styles.subHeader}>
        <SymbolView name={symbol} size={13} tintColor={color} />
        <Text style={styles.subTitle} numberOfLines={1}>
          {title}
        </Text>
      </View>
      <View style={styles.subValueRow}>
        <View style={[styles.dot, { backgroundColor: color }]} />
        <Text style={[styles.subValue, { color }]} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Text style={styles.subDetail} numberOfLines={1}>
        {detail}
      </Text>
    </View>
  );
}

export const IcingCondensationCard = React.memo(function IcingCondensationCard({
  assessment,
  altitude,
}: IcingCondensationCardProps) {
  const headerColor = STATUS_COLORS[assessment.overallStatus].solid;

  const icingDetail =
    assessment.tempAtAltC != null
      ? `${assessment.tempAtAltC.toFixed(1)}°C a ${altitude} m`
      : 'Temperatura N/D';

  const condensationDetail =
    assessment.spreadAtAltC != null && assessment.rhAtAltPct != null
      ? `Δ ${assessment.spreadAtAltC.toFixed(1)}°C · UR ${assessment.rhAtAltPct}%`
      : assessment.rhAtAltPct != null
        ? `UR ${assessment.rhAtAltPct}%`
        : 'Spread N/D';

  return (
    <GlassCard contentStyle={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <SymbolView name="snowflake" size={14} tintColor={headerColor} />
          <Text style={styles.headerTitle}>
            GHIACCIO & CONDENSA · {altitude} m AGL
          </Text>
        </View>
        {assessment.dewPointAtAltC != null && (
          <Text style={styles.headerTag}>
            Td {assessment.dewPointAtAltC.toFixed(1)}°C
          </Text>
        )}
      </View>

      <View style={styles.subRow}>
        <SubRiskBox
          title="Ghiaccio eliche"
          symbol="snowflake"
          risk={assessment.icingRisk}
          label={assessment.icingLabel}
          detail={icingDetail}
        />
        <SubRiskBox
          title="Condensa lente"
          symbol="drop.halffull"
          risk={assessment.condensationRisk}
          label={assessment.condensationLabel}
          detail={condensationDetail}
        />
      </View>

      <Text style={styles.advice}>{assessment.advice}</Text>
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
  headerTag: {
    fontSize: 11,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.68)',
    fontVariant: ['tabular-nums'],
  },
  subRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  subBox: {
    flex: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: RADIUS.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    paddingHorizontal: 11,
    paddingVertical: 10,
    gap: 4,
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  subTitle: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
  },
  subValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  subValue: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  subDetail: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.tertiaryLabel,
    fontVariant: ['tabular-nums'],
  },
  advice: {
    fontSize: 12,
    lineHeight: 16,
    color: COLORS.secondaryLabel,
  },
});
