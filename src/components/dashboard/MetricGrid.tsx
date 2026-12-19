import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  degreesToCompass,
  dewPointSpreadC,
  formatTemp,
  formatVisibility,
  formatWind,
  type AltitudeAGL,
  type CheckKey,
  type FlightStatus,
  type FlightVerdict,
  type GnssEstimate,
  type HourlyPoint,
  type WindUnit,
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
  altitude: AltitudeAGL;
  verdict: FlightVerdict;
  windUnit: WindUnit;
  kp: number | null;
  gnss: GnssEstimate;
}

export function MetricGrid({
  hour,
  altitude,
  verdict,
  windUnit,
  kp,
  gnss,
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

  const wind = hour.wind[altitude];
  const spread = dewPointSpreadC(hour.temperatureC, hour.dewPointC);

  return (
    <View style={styles.grid}>
      <MetricTile
        title={`Vento ${altitude} m`}
        value={formatWind(wind?.speedKmh ?? null, windUnit)}
        subtitle={`Dir ${degreesToCompass(wind?.directionDeg ?? null)}${
          wind?.directionDeg != null ? ` (${Math.round(wind.directionDeg)}°)` : ''
        }`}
        symbol="wind"
        status={statusOf('wind', 'rthMargin')}
      />
      <MetricTile
        title={`Raffiche ${altitude} m`}
        value={formatWind(wind?.gustKmh ?? null, windUnit)}
        subtitle={wind?.gustEstimated ? 'Stima profilo verticale' : 'Valore al suolo'}
        symbol="tornado"
        status={statusOf('gust')}
      />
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
            ? `Base nubi ~${hour.cloudBaseM} m`
            : `Nubi ${hour.cloud.total ?? '—'}%`
        }
        symbol="eye"
        status={statusOf('visibility', 'cloudBase')}
      />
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
        subtitle={
          spread != null ? `Spread T−Td ${spread.toFixed(1)}°C` : 'Condensa / nebbia'
        }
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
});
