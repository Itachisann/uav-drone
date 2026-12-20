import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  buildWindProfile10m,
  convertWind,
  degreesToCompass,
  formatWind,
  TERRAIN_Z0,
  type AltitudeAGL,
  type FlightLimits,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { useSettingsStore } from '@/store/settings';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

interface WindProfileChartProps {
  hour: HourlyPoint;
  selectedAltitude: AltitudeAGL;
  limits: FlightLimits;
  windUnit: WindUnit;
  droneName: string;
  onSelectAltitude?: (alt: AltitudeAGL) => void;
}

export function WindProfileChart({
  hour,
  selectedAltitude,
  limits,
  windUnit,
  droneName,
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
    return [...profile].reverse();
  }, [hour.wind, terrain, conservativeGusts]);

  const visibleBands = useMemo(
    () => (expanded10m ? allBands : allBands.filter((b) => b.isNativeLevel)),
    [allBands, expanded10m]
  );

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
      {/* Header */}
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

      {/* Column header */}
      <View style={styles.colHeader}>
        <Text style={[styles.colHeaderText, { width: 44 }]}>Quota</Text>
        <Text style={[styles.colHeaderText, { flex: 1 }]}>
          Vento (pieno) · Raffica (chiaro)
        </Text>
        <Text style={[styles.colHeaderText, { width: 88, textAlign: 'right' }]}>
          Vento / Raff.
        </Text>
      </View>

      {/* Rows */}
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
            <Pressable
              key={band.altitudeM}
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
          );
        })}
      </View>

      {/* Visual legend with real colored ticks + safe altitude advice below */}
      <View style={styles.footer}>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View
              style={[
                styles.legendTick,
                { backgroundColor: STATUS_COLORS.CAUTION.solid },
              ]}
            />
            <Text style={styles.legendText}>
              Vento max {formatWind(limits.maxWindKmh, windUnit)}
            </Text>
          </View>
          <View style={styles.legendItem}>
            <View
              style={[
                styles.legendTick,
                { backgroundColor: STATUS_COLORS.NO_GO.solid },
              ]}
            />
            <Text style={styles.legendText}>
              Raffiche max {formatWind(limits.maxGustKmh, windUnit)}
            </Text>
          </View>
        </View>

        <Text style={styles.safeAdvice}>
          {maxSafeAlt >= 120
            ? `${droneName}: quota consigliata fino a 120 m`
            : maxSafeAlt > 0
              ? `${droneName}: quota consigliata fino a ${maxSafeAlt} m`
              : `${droneName}: vento sopra soglia già a 10 m`}
        </Text>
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
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.24)',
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
    color: '#FFFFFF',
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
    paddingTop: SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
    gap: 6,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendTick: {
    width: 3,
    height: 12,
    borderRadius: 2,
  },
  legendText: {
    fontSize: 11,
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  safeAdvice: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.label,
  },
});
