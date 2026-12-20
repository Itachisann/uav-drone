import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  dewPointSpreadC,
  formatHHMM,
  formatTemp,
  formatVisibility,
  type CheckKey,
  type DailySun,
  type FlightStatus,
  type FlightVerdict,
  type GnssEstimate,
  type HourlyPoint,
} from '@/domain';
import { COLORS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

interface TileProps {
  title: string;
  value: string;
  subtitle: string;
  symbol: SFSymbol;
  status?: FlightStatus;
}

function MetricTile({ title, value, subtitle, symbol, status = 'GO' }: TileProps) {
  const dotColor = STATUS_COLORS[status].solid;

  return (
    <GlassCard style={styles.tile} contentStyle={styles.tileContent}>
      <View style={styles.tileHeader}>
        <SymbolView name={symbol} size={15} tintColor={COLORS.secondaryLabel} />
        <Text style={styles.tileTitle} numberOfLines={1}>
          {title}
        </Text>
        <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
      </View>
      <Text style={styles.tileValue} numberOfLines={1}>
        {value}
      </Text>
      <Text style={styles.tileSub} numberOfLines={1}>
        {subtitle}
      </Text>
    </GlassCard>
  );
}

interface MetricGridProps {
  hour: HourlyPoint;
  verdict: FlightVerdict;
  kp: number | null;
  gnss: GnssEstimate;
  sun: DailySun | null;
}

export function MetricGrid({
  hour,
  verdict,
  kp,
  gnss,
  sun,
}: MetricGridProps) {
  const statusOf = (...keys: CheckKey[]): FlightStatus => {
    let worst: FlightStatus = 'GO';
    for (const k of keys) {
      const found = verdict.checks.find((c) => c.key === k);
      if (!found) continue;
      if (found.status === 'NO_GO') return 'NO_GO';
      if (found.status === 'CAUTION') worst = 'CAUTION';
    }
    return worst;
  };

  const spread = dewPointSpreadC(hour.temperatureC, hour.dewPointC);
  const cloudTotal = hour.cloud.total != null ? Math.round(hour.cloud.total) : null;
  const cloudLow = hour.cloud.low != null ? Math.round(hour.cloud.low) : null;
  const cloudMid = hour.cloud.mid != null ? Math.round(hour.cloud.mid) : null;
  const cloudHigh = hour.cloud.high != null ? Math.round(hour.cloud.high) : null;

  const cloudSubtitle =
    cloudTotal == null
      ? 'Copertura totale'
      : cloudTotal <= 10
        ? 'Cielo sereno'
        : cloudLow != null && cloudLow >= 40
          ? `Nubi basse ${cloudLow}%`
          : cloudMid != null && cloudMid >= 35
            ? `Nubi medie ${cloudMid}%`
            : cloudHigh != null && cloudHigh >= 25
              ? `Nubi alte ${cloudHigh}%`
              : `Basse ${cloudLow ?? 0}% · Medie ${cloudMid ?? 0}%`;

  const cloudStatus: FlightStatus =
    cloudLow != null && cloudLow >= 80
      ? 'CAUTION'
      : 'GO';

  const dewSubtitle =
    spread == null
      ? 'Condensa / nebbia'
      : spread <= 2
        ? `Rischio nebbia (Δ ${spread.toFixed(1)}°C)`
        : spread <= 4
          ? `Umidità alta (Δ ${spread.toFixed(1)}°C)`
          : `Aria asciutta (Δ ${spread.toFixed(1)}°C)`;

  const daylightStatus = statusOf('daylight');

  return (
    <View style={styles.grid}>
      <MetricTile
        title="Indice Kp"
        value={kp != null ? kp.toFixed(1) : '—'}
        subtitle={
          kp == null
            ? 'NOAA non disponibile'
            : kp >= 5
              ? 'Tempesta geomagnetica'
              : kp >= 4
                ? 'Attività moderata'
                : 'Campo stabile'
        }
        symbol="waveform.path.ecg"
        status={statusOf('kp')}
      />
      <MetricTile
        title="Satelliti GNSS"
        value={`${gnss.total}`}
        subtitle={`${gnss.source === 'sgp4' ? 'Orbite SGP4' : 'Stima'} · maschera ${gnss.maskDeg}°`}
        symbol="antenna.radiowaves.left.and.right"
        status={statusOf('satellites')}
      />
      <MetricTile
        title="Precipitazioni"
        value={
          hour.precipitationProbabilityPct != null
            ? `${Math.round(hour.precipitationProbabilityPct)}%`
            : '—'
        }
        subtitle={
          hour.precipitationMm != null
            ? `${hour.precipitationMm.toFixed(1)} mm/h`
            : 'Nessun dato mm'
        }
        symbol="cloud.rain"
        status={statusOf('precipProb', 'precipMm', 'storm')}
      />
      <MetricTile
        title="Visibilità"
        value={formatVisibility(hour.visibilityM)}
        subtitle={
          hour.cloudBaseM != null
            ? `Base nubi ~${Math.round(hour.cloudBaseM)} m AGL`
            : `Nubi ${hour.cloud.total != null ? Math.round(hour.cloud.total) : '—'}%`
        }
        symbol="eye"
        status={statusOf('visibility', 'cloudBase')}
      />
      <MetricTile
        title="Nuvolosità"
        value={cloudTotal != null ? `${cloudTotal}%` : '—'}
        subtitle={cloudSubtitle}
        symbol="cloud.fill"
        status={cloudStatus}
      />
      <GlassCard style={styles.tile} contentStyle={styles.tileContent}>
        <View style={styles.tileHeader}>
          <SymbolView
            name={hour.isDay ? 'sunset.fill' : 'sunrise.fill'}
            size={15}
            tintColor={COLORS.secondaryLabel}
          />
          <Text style={styles.tileTitle} numberOfLines={1}>
            Sole
          </Text>
          <View
            style={[
              styles.statusDot,
              { backgroundColor: STATUS_COLORS[daylightStatus].solid },
            ]}
          />
        </View>
        {sun ? (
          <View style={styles.sunLines}>
            <View style={styles.sunRow}>
              <SymbolView name="sunrise.fill" size={12} tintColor="#FFD60A" />
              <Text style={styles.sunLabel}>Alba</Text>
              <Text style={styles.sunTime}>{formatHHMM(sun.sunrise)}</Text>
            </View>
            <View style={styles.sunRow}>
              <SymbolView name="sunset.fill" size={12} tintColor="#FF9F0A" />
              <Text style={styles.sunLabel}>Tramonto</Text>
              <Text style={styles.sunTime}>{formatHHMM(sun.sunset)}</Text>
            </View>
          </View>
        ) : (
          <Text style={styles.tileValue}>—</Text>
        )}
      </GlassCard>
      <MetricTile
        title="Temperatura"
        value={formatTemp(hour.temperatureC)}
        subtitle={
          hour.relativeHumidityPct != null
            ? `Umidità ${Math.round(hour.relativeHumidityPct)}%`
            : 'Batteria LiPo'
        }
        symbol="thermometer.medium"
        status={statusOf('tempLow', 'tempHigh', 'icing')}
      />
      <MetricTile
        title="Punto di rugiada"
        value={formatTemp(hour.dewPointC)}
        subtitle={dewSubtitle}
        symbol="drop.degreesign"
        status={statusOf('dewSpread')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
  },
  tile: {
    width: '48%',
    flexGrow: 1,
  },
  tileContent: {
    padding: SPACING.md,
    gap: 4,
  },
  tileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tileTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  tileValue: {
    ...TYPOGRAPHY.metricValue,
    color: COLORS.label,
    marginTop: 2,
  },
  tileSub: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
  sunLines: {
    gap: 4,
    marginTop: 4,
  },
  sunRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  sunLabel: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.secondaryLabel,
  },
  sunTime: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
});
