import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  atmosphereAtAltitude,
  formatHHMM,
  formatTemp,
  formatVisibility,
  metarCloudBaseM,
  type AltitudeAGL,
  type CheckKey,
  type DailySun,
  type FlightStatus,
  type FlightVerdict,
  type GnssEstimate,
  type HourlyPoint,
  type Metar,
} from '@/domain';
import { useResponsiveLayout } from '@/hooks/useResponsiveLayout';
import { COLORS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

interface TileProps {
  title: string;
  value: string;
  subtitle: string;
  symbol: SFSymbol;
  status?: FlightStatus;
  columns?: 2 | 4;
}

function MetricTile({
  title,
  value,
  subtitle,
  symbol,
  status = 'GO',
  columns = 2,
}: TileProps) {
  const dotColor = STATUS_COLORS[status].solid;

  return (
    <GlassCard
      style={columns === 4 ? styles.tileFourCol : styles.tile}
      contentStyle={styles.tileContent}
    >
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
  kp: number | null;
  gnss: GnssEstimate;
  sun: DailySun | null;
  metar?: Metar | null;
}

export function MetricGrid({
  hour,
  altitude,
  verdict,
  kp,
  gnss,
  sun,
  metar,
}: MetricGridProps) {
  const { metricColumns } = useResponsiveLayout();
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

  const atmo = atmosphereAtAltitude(
    hour.temperatureC,
    hour.dewPointC,
    hour.relativeHumidityPct,
    altitude
  );
  const spread = atmo.spreadAtAltC;
  const realMetarBaseM = metarCloudBaseM(metar);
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
        columns={metricColumns}
      />
      <MetricTile
        title="Satelliti GNSS"
        value={`${gnss.total}`}
        subtitle={`${
          gnss.quality === 'EXCELLENT'
            ? 'Segnale ottimo'
            : gnss.quality === 'GOOD'
              ? 'Segnale buono'
              : gnss.quality === 'FAIR'
                ? 'Discreto'
                : 'Scarso'
        } (${gnss.maskDeg}°)`}
        symbol="antenna.radiowaves.left.and.right"
        status={statusOf('satellites')}
        columns={metricColumns}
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
        columns={metricColumns}
      />
      <MetricTile
        title="Visibilità"
        value={formatVisibility(
          metar?.visibilityM != null && metar.visibilityM < 10000
            ? metar.visibilityM
            : hour.visibilityM
        )}
        subtitle={
          realMetarBaseM != null
            ? `Base nubi ${realMetarBaseM} m (METAR)`
            : hour.cloudBaseM == null
              ? 'Cielo sereno'
              : hour.cloudBaseM <= 50
                ? 'Nebbia al suolo'
                : hour.cloudBaseM >= 6000
                  ? 'Nubi alte (> 6 km)'
                  : `Base nubi ~${Math.round(hour.cloudBaseM)} m AGL`
        }
        symbol="eye"
        status={statusOf('visibility', 'cloudBase')}
        columns={metricColumns}
      />
      <MetricTile
        title="Nuvolosità"
        value={cloudTotal != null ? `${cloudTotal}%` : '—'}
        subtitle={cloudSubtitle}
        symbol="cloud.fill"
        status={cloudStatus}
        columns={metricColumns}
      />
      <MetricTile
        title={hour.isDay ? 'Tramonto' : 'Alba'}
        value={
          sun
            ? formatHHMM(hour.isDay ? sun.sunset : sun.sunrise)
            : '—'
        }
        subtitle={
          sun
            ? hour.isDay
              ? `Alba: ${formatHHMM(sun.sunrise)}`
              : `Tramonto: ${formatHHMM(sun.sunset)}`
            : 'Effemeridi solari'
        }
        symbol={hour.isDay ? 'sunset.fill' : 'sunrise.fill'}
        status={daylightStatus}
        columns={metricColumns}
      />
      <MetricTile
        title="Temperatura"
        value={formatTemp(atmo.tempAtAltC)}
        subtitle={
          atmo.rhAtAltPct != null
            ? `Umidità ${atmo.rhAtAltPct}%`
            : 'Batteria LiPo'
        }
        symbol="thermometer.medium"
        status={statusOf('tempLow', 'tempHigh', 'icing')}
        columns={metricColumns}
      />
      <MetricTile
        title="Punto di rugiada"
        value={formatTemp(atmo.dewPointAtAltC)}
        subtitle={dewSubtitle}
        symbol="drop.degreesign"
        status={statusOf('dewSpread')}
        columns={metricColumns}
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
  tileFourCol: {
    width: '23%',
    minWidth: 148,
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
