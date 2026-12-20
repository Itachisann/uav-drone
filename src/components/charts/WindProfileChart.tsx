import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import { MODEL_SHORT_LABELS } from '@/api';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  buildWindProfile10m,
  convertWind,
  degreesToCompass,
  formatTemp,
  formatVisibility,
  formatWind,
  TERRAIN_Z0,
  windUnitLabel,
  wmoDescriptionIt,
  type AltitudeAGL,
  type FlightLimits,
  type FlightVerdict,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { useSettingsStore } from '@/store/settings';
import { COLORS, RADIUS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

interface WindProfileChartProps {
  hour: HourlyPoint;
  selectedAltitude: AltitudeAGL;
  limits: FlightLimits;
  windUnit: WindUnit;
  droneName: string;
  verdict?: FlightVerdict | null;
  onSelectAltitude?: (alt: AltitudeAGL) => void;
}

export function WindProfileChart({
  hour,
  selectedAltitude,
  limits,
  windUnit,
  droneName,
  verdict,
  onSelectAltitude,
}: WindProfileChartProps) {
  const terrain = useSettingsStore((s) => s.terrain);
  const conservativeGusts = useSettingsStore((s) => s.conservativeGusts);
  const [expanded10m, setExpanded10m] = useState(false);

  const allBands = useMemo(() => {
    const profile = buildWindProfile10m(
      hour.wind,
      TERRAIN_Z0[terrain],
      conservativeGusts
    );
    return [...profile].reverse(); // 180m down to 10m
  }, [hour.wind, terrain, conservativeGusts]);

  const visibleBands = useMemo(
    () => (expanded10m ? allBands : allBands.filter((b) => b.isNativeLevel)),
    [allBands, expanded10m]
  );

  // Compute highest safe altitude <= 120m for the active drone
  const maxSafeAlt = useMemo(() => {
    let highest = 0;
    for (const b of [...allBands].reverse()) {
      if (b.altitudeM > 120) continue;
      if (b.speedKmh < limits.maxWindKmh && b.gustKmh < limits.maxGustKmh) {
        highest = b.altitudeM;
      } else {
        break;
      }
    }
    return highest;
  }, [allBands, limits.maxWindKmh, limits.maxGustKmh]);

  const maxRef = Math.max(
    limits.maxGustKmh * 1.25,
    ...allBands.map((b) => b.gustKmh),
    35
  );

  const windLimitPct = Math.min(100, (limits.maxWindKmh / maxRef) * 100);
  const gustLimitPct = Math.min(100, (limits.maxGustKmh / maxRef) * 100);

  return (
    <GlassCard contentStyle={styles.card}>
      {/* Apple Weather style header */}
      <View style={styles.sectionHeader}>
        <View style={styles.sectionHeaderLeft}>
          <SymbolView name="wind" size={13} tintColor={COLORS.secondaryLabel} />
          <Text style={styles.sectionTitle}>
            PROFILO VENTO · {hour.time.slice(11, 16)}
          </Text>
        </View>
        <Pressable
          onPress={() => {
            setExpanded10m((v) => !v);
            void Haptics.selectionAsync();
          }}
          style={styles.expandBtn}
        >
          <Text style={styles.expandBtnText}>
            {expanded10m ? 'Vista 4 quote' : 'Ogni 10 m'}
          </Text>
          <SymbolView
            name={expanded10m ? 'chevron.up' : 'chevron.down'}
            size={11}
            tintColor={COLORS.accent}
          />
        </Pressable>
      </View>

      {/* Drone-specific altitude safety banner */}
      <Text style={styles.safeBanner}>
        {maxSafeAlt >= 120
          ? `${droneName}: vento entro soglia su tutte le quote legali (10–120 m)`
          : maxSafeAlt > 0
            ? `${droneName}: quota consigliata fino a ${maxSafeAlt} m (oltre ${maxSafeAlt} m raffiche/vento sopra soglia)`
            : `${droneName}: vento già oltre soglia al suolo (10 m)`}
      </Text>

      {/* Column labels */}
      <View style={styles.colHeader}>
        <Text style={[styles.colHeaderText, { width: 46 }]}>Quota</Text>
        <Text style={[styles.colHeaderText, { flex: 1 }]}>
          Vento medio (pieno) · Raffica (chiaro)
        </Text>
        <Text style={[styles.colHeaderText, { width: 88, textAlign: 'right' }]}>
          Vento / Raff.
        </Text>
      </View>

      {/* Clean non-overlapping rows */}
      <View style={styles.rows}>
        {visibleBands.map((band) => {
          const isSelected = band.altitudeM === selectedAltitude;
          const speedDisplay = Math.round(convertWind(band.speedKmh, windUnit));
          const gustDisplay = Math.round(convertWind(band.gustKmh, windUnit));

          const speedPct = Math.min(100, Math.max(4, (band.speedKmh / maxRef) * 100));
          const gustPct = Math.min(100, Math.max(speedPct, (band.gustKmh / maxRef) * 100));

          const barColor =
            band.gustKmh >= limits.maxGustKmh || band.speedKmh >= limits.maxWindKmh
              ? STATUS_COLORS.NO_GO.solid
              : band.gustKmh >= limits.maxGustKmh * limits.cautionRatio ||
                  band.speedKmh >= limits.maxWindKmh * limits.cautionRatio
                ? STATUS_COLORS.CAUTION.solid
                : STATUS_COLORS.GO.solid;

          const dir = band.directionDeg ?? 0;
          const isNative = band.isNativeLevel;

          return (
            <React.Fragment key={band.altitudeM}>
              {band.altitudeM === 120 && (
                <View style={styles.legalDivider}>
                  <View style={styles.legalLine} />
                  <Text style={styles.legalText}>LIMITE LEGALE OPEN 120 m</Text>
                  <View style={styles.legalLine} />
                </View>
              )}

              <Pressable
                disabled={!isNative}
                onPress={() => {
                  if (isNative) {
                    onSelectAltitude?.(band.altitudeM as AltitudeAGL);
                  }
                }}
                style={[
                  styles.row,
                  expanded10m && styles.rowCompact,
                  isSelected && styles.rowSelected,
                ]}
              >
                <Text
                  style={[
                    styles.altLabel,
                    !isNative && styles.altLabelSub,
                    isSelected && styles.altLabelSelected,
                  ]}
                >
                  {band.altitudeM} m
                </Text>

                <View style={styles.trackWrap}>
                  <View style={[styles.track, expanded10m && styles.trackCompact]}>
                    <View
                      style={[
                        styles.gustFill,
                        { width: `${gustPct}%`, backgroundColor: barColor },
                      ]}
                    />
                    <View
                      style={[
                        styles.meanFill,
                        { width: `${speedPct}%`, backgroundColor: barColor },
                      ]}
                    />
                    <View
                      style={[
                        styles.limitTick,
                        {
                          left: `${windLimitPct}%`,
                          backgroundColor: STATUS_COLORS.CAUTION.solid,
                        },
                      ]}
                    />
                    <View
                      style={[
                        styles.limitTick,
                        {
                          left: `${gustLimitPct}%`,
                          backgroundColor: STATUS_COLORS.NO_GO.solid,
                        },
                      ]}
                    />
                  </View>
                </View>

                <View style={styles.arrowWrap}>
                  <Svg width={14} height={14} viewBox="-8 -8 16 16">
                    <Polygon
                      points="0,-6 4.5,5 0,2.5 -4.5,5"
                      fill="#64D2FF"
                      rotation={(dir + 180) % 360}
                    />
                  </Svg>
                </View>

                <View style={styles.readout}>
                  <Text style={styles.speedText} numberOfLines={1}>
                    {speedDisplay}
                    <Text style={styles.gustText}> / {gustDisplay}</Text>
                    <Text style={styles.compassInline}>
                      {' '}
                      {degreesToCompass(band.directionDeg)}
                    </Text>
                  </Text>
                </View>
              </Pressable>
            </React.Fragment>
          );
        })}
      </View>

      {/* Footer */}
      <View style={styles.footer}>
        <Text style={styles.legend}>
          Unità: {windUnitLabel(windUnit)} · Limiti {droneName}:{' '}
          {formatWind(limits.maxWindKmh, windUnit)} (tacca arancio) · Raffiche{' '}
          {formatWind(limits.maxGustKmh, windUnit)} (tacca rossa)
        </Text>
        <Text style={styles.summary}>
          {MODEL_SHORT_LABELS[hour.source]} · {wmoDescriptionIt(hour.weatherCode)} ·{' '}
          {formatTemp(hour.temperatureC)} · Visibilità {formatVisibility(hour.visibilityM)} ·
          Base nubi {hour.cloudBaseM != null ? `${hour.cloudBaseM} m` : '—'}
        </Text>
        {verdict && verdict.blocking.length > 0 && (
          <View style={styles.warnings}>
            {verdict.blocking.slice(0, 2).map((b) => (
              <Text
                key={b.key}
                style={[styles.warningText, { color: STATUS_COLORS[b.status].solid }]}
              >
                • {b.message}
              </Text>
            ))}
          </View>
        )}
      </View>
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
    justifyContent: 'space-between',
    paddingBottom: SPACING.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.secondaryLabel,
  },
  expandBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(10, 132, 255, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  expandBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.accent,
  },
  safeBanner: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.label,
  },
  colHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  colHeaderText: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.tertiaryLabel,
  },
  rows: {
    gap: 4,
  },
  legalDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginVertical: 2,
  },
  legalLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: STATUS_COLORS.CAUTION.solid,
    opacity: 0.6,
  },
  legalText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
    color: STATUS_COLORS.CAUTION.solid,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
  },
  rowCompact: {
    paddingVertical: 4,
  },
  rowSelected: {
    backgroundColor: 'rgba(10, 132, 255, 0.15)',
  },
  altLabel: {
    width: 44,
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  altLabelSub: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.secondaryLabel,
  },
  altLabelSelected: {
    color: COLORS.accent,
  },
  trackWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  track: {
    height: 10,
    borderRadius: 5,
    backgroundColor: 'rgba(155, 166, 184, 0.18)',
    overflow: 'hidden',
    position: 'relative',
  },
  trackCompact: {
    height: 7,
    borderRadius: 4,
  },
  gustFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 5,
    opacity: 0.35,
  },
  meanFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 5,
  },
  limitTick: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    opacity: 0.9,
  },
  arrowWrap: {
    width: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  readout: {
    width: 88,
    alignItems: 'flex-end',
  },
  speedText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  gustText: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.secondaryLabel,
  },
  compassInline: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.tertiaryLabel,
  },
  footer: {
    paddingTop: SPACING.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
    gap: 4,
  },
  legend: {
    fontSize: 11,
    color: COLORS.tertiaryLabel,
  },
  summary: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
  warnings: {
    marginTop: 2,
    gap: 2,
  },
  warningText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
