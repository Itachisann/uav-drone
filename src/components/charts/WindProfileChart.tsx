import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeInDown,
  FadeOutUp,
  LinearTransition,
} from 'react-native-reanimated';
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

const ACCORDION_LAYOUT = LinearTransition.springify().damping(18).stiffness(170);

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

  const windLimitPct = Math.min(98, (limits.maxWindKmh / maxRef) * 100);
  const gustLimitPct = Math.min(98, (limits.maxGustKmh / maxRef) * 100);

  return (
    <Animated.View layout={ACCORDION_LAYOUT}>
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
              tintColor="#FFFFFF"
            />
          </Pressable>
        </View>

        {/* Column header */}
        <View style={styles.colHeader}>
          <Text style={[styles.colHeaderText, { width: 44 }]}>Quota</Text>
          <Text style={[styles.colHeaderText, { flex: 1 }]}>
            Vento · Raffica
          </Text>
          <Text style={[styles.colHeaderText, { width: 46, textAlign: 'center' }]}>
            Dir
          </Text>
          <Text style={[styles.colHeaderText, { width: 58, textAlign: 'right' }]}>
            V / R
          </Text>
        </View>

        {/* Animated accordion rows */}
        <Animated.View layout={ACCORDION_LAYOUT} style={styles.rows}>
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
              <Animated.View
                key={band.altitudeM}
                layout={ACCORDION_LAYOUT}
                entering={!isNative ? FadeInDown.duration(180) : undefined}
                exiting={!isNative ? FadeOutUp.duration(120) : undefined}
              >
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

                  {/* Track + high-contrast protruding threshold pins */}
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
                    </View>

                    {/* Protruding white/dark high-contrast markers (always visible over any color!) */}
                    <View
                      style={[
                        styles.markerPin,
                        { left: `${windLimitPct}%` },
                      ]}
                    >
                      <View
                        style={[
                          styles.markerCap,
                          { backgroundColor: STATUS_COLORS.CAUTION.solid },
                        ]}
                      />
                      <View style={styles.markerStem} />
                    </View>

                    <View
                      style={[
                        styles.markerPin,
                        { left: `${gustLimitPct}%` },
                      ]}
                    >
                      <View
                        style={[
                          styles.markerCap,
                          { backgroundColor: STATUS_COLORS.NO_GO.solid },
                        ]}
                      />
                      <View style={styles.markerStem} />
                    </View>
                  </View>

                  {/* Direction arrow + compass label together */}
                  <View style={styles.dirGroup}>
                    <Svg width={13} height={13} viewBox="-8 -8 16 16">
                      <Polygon
                        points="0,-6 4.5,5 0,2.5 -4.5,5"
                        fill="#64D2FF"
                        rotation={(dir + 180) % 360}
                      />
                    </Svg>
                    <Text style={styles.dirText} numberOfLines={1}>
                      {degreesToCompass(band.directionDeg)}
                    </Text>
                  </View>

                  {/* Clean numeric readout only */}
                  <View style={styles.readout}>
                    <Text style={styles.speedText} numberOfLines={1}>
                      {speedDisplay}
                      <Text style={styles.gustText}> / {gustDisplay}</Text>
                    </Text>
                  </View>
                </Pressable>
              </Animated.View>
            );
          })}
        </Animated.View>

        {/* Legend with matching pin icons + safe altitude advice */}
        <View style={styles.footer}>
          <View style={styles.legendRow}>
            <View style={styles.legendItem}>
              <View style={styles.legendPin}>
                <View
                  style={[
                    styles.legendPinDot,
                    { backgroundColor: STATUS_COLORS.CAUTION.solid },
                  ]}
                />
                <View style={styles.legendPinStem} />
              </View>
              <Text style={styles.legendText}>
                Vento max {formatWind(limits.maxWindKmh, windUnit)}
              </Text>
            </View>
            <View style={styles.legendItem}>
              <View style={styles.legendPin}>
                <View
                  style={[
                    styles.legendPinDot,
                    { backgroundColor: STATUS_COLORS.NO_GO.solid },
                  ]}
                />
                <View style={styles.legendPinStem} />
              </View>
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
    </Animated.View>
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
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  expandBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  colHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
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
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
  },
  rowCompact: {
    paddingVertical: 5,
  },
  rowSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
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
    height: 18,
    justifyContent: 'center',
    position: 'relative',
  },
  track: {
    height: 9,
    borderRadius: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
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
  markerPin: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 6,
    marginLeft: -3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markerCap: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    borderWidth: 1,
    borderColor: '#FFFFFF',
    marginBottom: 1,
  },
  markerStem: {
    width: 2,
    height: 11,
    borderRadius: 1,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOpacity: 0.85,
    shadowRadius: 1.5,
    shadowOffset: { width: 0, height: 0 },
  },
  dirGroup: {
    width: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  dirText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
  },
  readout: {
    width: 58,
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
  legendPin: {
    alignItems: 'center',
  },
  legendPinDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    borderWidth: 0.8,
    borderColor: '#FFFFFF',
    marginBottom: 1,
  },
  legendPinStem: {
    width: 2,
    height: 8,
    borderRadius: 1,
    backgroundColor: '#FFFFFF',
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
