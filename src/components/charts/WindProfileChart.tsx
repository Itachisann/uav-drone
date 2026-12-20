import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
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

// Smooth ease-out transition with ZERO bounce
const SMOOTH_LAYOUT = LinearTransition.duration(220).easing(
  Easing.out(Easing.cubic)
);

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

  const windLimitPct = Math.min(97, Math.max(3, (limits.maxWindKmh / maxRef) * 100));
  const gustLimitPct = Math.min(97, Math.max(3, (limits.maxGustKmh / maxRef) * 100));

  return (
    <Animated.View layout={SMOOTH_LAYOUT}>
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

        {/* Threshold pills (clean, top-mounted before the bars) */}
        <View style={styles.limitPillsRow}>
          <View style={[styles.limitPill, styles.limitPillYellow]}>
            <View style={[styles.limitDot, styles.pinDotYellow]} />
            <Text style={styles.limitPillText}>
              Vento {formatWind(limits.maxWindKmh, windUnit)}
            </Text>
          </View>
          <View style={[styles.limitPill, styles.limitPillRed]}>
            <View style={[styles.limitDot, styles.pinDotRed]} />
            <Text style={styles.limitPillText}>
              Raffiche {formatWind(limits.maxGustKmh, windUnit)}
            </Text>
          </View>
        </View>

        {/* Aligned column headers: Quota · Direzione · V / R */}
        <View style={styles.colHeaderRow}>
          <Text style={[styles.colHeaderText, styles.colHeaderAlt]}>QUOTA</Text>
          <View style={styles.colHeaderSpacer} />
          <Text style={[styles.colHeaderText, styles.colHeaderDir]}>DIREZ.</Text>
          <Text style={[styles.colHeaderText, styles.colHeaderVR]}>V / R</Text>
        </View>

        {/* Smooth non-bouncing rows */}
        <Animated.View layout={SMOOTH_LAYOUT} style={styles.rows}>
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
                layout={SMOOTH_LAYOUT}
                entering={!isNative ? FadeIn.duration(180) : undefined}
                exiting={!isNative ? FadeOut.duration(120) : undefined}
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

                  {/* Track with yellow (wind) & red (gust) vertical bar + floating dot above */}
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

                    {/* Yellow wind-limit line + dot above bar */}
                    <View
                      pointerEvents="none"
                      style={[styles.pinContainer, { left: `${windLimitPct}%` }]}
                    >
                      <View style={[styles.pinDot, styles.pinDotYellow]} />
                      <View style={[styles.pinStem, styles.pinStemYellow]} />
                    </View>

                    {/* Red gust-limit line + dot above bar */}
                    <View
                      pointerEvents="none"
                      style={[styles.pinContainer, { left: `${gustLimitPct}%` }]}
                    >
                      <View style={[styles.pinDot, styles.pinDotRed]} />
                      <View style={[styles.pinStem, styles.pinStemRed]} />
                    </View>
                  </View>

                  {/* Direction arrow + compass label */}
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

                  {/* Clean numeric readout */}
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

        {/* Clean inset advice pill */}
        <View style={styles.adviceBox}>
          <SymbolView
            name={
              maxSafeAlt > 0
                ? 'checkmark.shield.fill'
                : 'exclamationmark.triangle.fill'
            }
            size={14}
            tintColor={
              maxSafeAlt > 0 ? STATUS_COLORS.GO.solid : STATUS_COLORS.NO_GO.solid
            }
          />
          <Text style={styles.safeAdvice} numberOfLines={2}>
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
  limitPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  limitPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  limitPillYellow: {
    backgroundColor: 'rgba(255, 214, 10, 0.14)',
    borderColor: 'rgba(255, 214, 10, 0.34)',
  },
  limitPillRed: {
    backgroundColor: 'rgba(255, 69, 58, 0.14)',
    borderColor: 'rgba(255, 69, 58, 0.34)',
  },
  limitDot: {
    width: 5.5,
    height: 5.5,
    borderRadius: 3,
  },
  limitPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.88)',
    fontVariant: ['tabular-nums'],
  },
  colHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: 8,
    paddingTop: 2,
  },
  colHeaderText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.tertiaryLabel,
  },
  colHeaderAlt: {
    width: 44,
  },
  colHeaderSpacer: {
    flex: 1,
  },
  colHeaderDir: {
    width: 46,
    textAlign: 'center',
  },
  colHeaderVR: {
    width: 58,
    textAlign: 'right',
  },
  rows: {
    gap: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: RADIUS.md,
  },
  rowCompact: {
    paddingVertical: 5,
  },
  rowSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.13)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.22)',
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
    paddingTop: 8,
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
  pinContainer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 6,
    marginLeft: -3,
    alignItems: 'center',
    gap: 2.5,
  },
  pinDot: {
    width: 4.5,
    height: 4.5,
    borderRadius: 2.5,
  },
  pinDotYellow: {
    backgroundColor: '#FFD60A',
  },
  pinDotRed: {
    backgroundColor: '#FF453A',
  },
  pinStem: {
    width: 2,
    flex: 1,
    borderRadius: 1,
  },
  pinStemYellow: {
    backgroundColor: '#FFD60A',
  },
  pinStemRed: {
    backgroundColor: '#FF453A',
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
  adviceBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: RADIUS.md,
    paddingHorizontal: 11,
    paddingVertical: 9,
    marginTop: 2,
  },
  safeAdvice: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.label,
  },
});
