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
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  buildWindProfile10m,
  convertWind,
  degreesToCompass,
  formatWind,
  TERRAIN_Z0,
  windUnitLabel,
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

const SMOOTH_LAYOUT = LinearTransition.duration(220).easing(
  Easing.out(Easing.cubic)
);

/**
 * Clean aviation-style vertical wind profile card:
 * - Single shared dashed limit guide spanning all rows (no per-row visual clutter)
 * - Smooth gradient wind/gust capsules
 * - Crisp compass pill + tabular V/R readout
 */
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

  const gustLimitPct = Math.min(94, Math.max(8, (limits.maxGustKmh / maxRef) * 100));
  const gustLimitLabel = Math.round(convertWind(limits.maxGustKmh, windUnit));

  return (
    <Animated.View layout={SMOOTH_LAYOUT}>
      <GlassCard contentStyle={styles.card}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <SymbolView name="wind" size={13} tintColor={COLORS.secondaryLabel} />
            <Text style={styles.headerTitle}>
              VENTO IN QUOTA · {hour.time.slice(11, 16)} · {windUnitLabel(windUnit)}
            </Text>
          </View>

          <Pressable
            onPress={() => {
              setExpanded10m((v) => !v);
              void Haptics.selectionAsync();
            }}
            style={styles.toggleBtn}
          >
            <Text style={styles.toggleText}>
              {expanded10m ? '4 quote' : 'Ogni 10 m'}
            </Text>
            <SymbolView
              name={expanded10m ? 'chevron.up' : 'chevron.down'}
              size={10}
              tintColor="#FFFFFF"
            />
          </Pressable>
        </View>

        {/* Minimal column headers + single limit callout aligned above the bar track */}
        <View style={styles.scaleRow}>
          <Text style={[styles.colLabel, styles.colAlt]}>QUOTA</Text>
          <View style={styles.scaleTrackArea}>
            <View style={[styles.limitTag, { left: `${gustLimitPct}%` }]}>
              <Text style={styles.limitTagText}>Max {gustLimitLabel}</Text>
            </View>
          </View>
          <Text style={[styles.colLabel, styles.colVR]}>V / R</Text>
          <Text style={[styles.colLabel, styles.colDir]}>DIR</Text>
        </View>

        {/* Rows with ONE clean shared vertical threshold line behind the bars */}
        <Animated.View layout={SMOOTH_LAYOUT} style={styles.rowsContainer}>
          {/* Shared continuous vertical limit line aligned to track column */}
          <View pointerEvents="none" style={styles.guideOverlay}>
            <View style={styles.colAlt} />
            <View style={styles.guideTrackArea}>
              <View style={[styles.guideLine, { left: `${gustLimitPct}%` }]} />
            </View>
            <View style={styles.colVR} />
            <View style={styles.colDir} />
          </View>

          {visibleBands.map((band) => {
            const isSelected = band.altitudeM === selectedAltitude;
            const speedDisp = Math.round(convertWind(band.speedKmh, windUnit));
            const gustDisp = Math.round(convertWind(band.gustKmh, windUnit));

            const speedPct = Math.min(100, Math.max(5, (band.speedKmh / maxRef) * 100));
            const gustPct = Math.min(100, Math.max(speedPct, (band.gustKmh / maxRef) * 100));

            const isNoGo =
              band.gustKmh >= limits.maxGustKmh || band.speedKmh >= limits.maxWindKmh;
            const isCaution =
              !isNoGo &&
              (band.gustKmh >= limits.maxGustKmh * limits.cautionRatio ||
                band.speedKmh >= limits.maxWindKmh * limits.cautionRatio);

            const gradientColors: readonly [string, string] = isNoGo
              ? ['#FF6961', STATUS_COLORS.NO_GO.solid]
              : isCaution
                ? ['#FFD60A', STATUS_COLORS.CAUTION.solid]
                : ['#64D2FF', STATUS_COLORS.GO.solid];

            const accentColor = isNoGo
              ? STATUS_COLORS.NO_GO.solid
              : isCaution
                ? STATUS_COLORS.CAUTION.solid
                : STATUS_COLORS.GO.solid;

            const dir = band.directionDeg ?? 0;
            const isNative = band.isNativeLevel;

            return (
              <Animated.View
                key={band.altitudeM}
                layout={SMOOTH_LAYOUT}
                entering={!isNative ? FadeIn.duration(160) : undefined}
                exiting={!isNative ? FadeOut.duration(110) : undefined}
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
                  {/* Altitude */}
                  <View style={[styles.altCol, styles.colAlt]}>
                    {isSelected && <View style={styles.selectedDot} />}
                    <Text
                      style={[
                        styles.altText,
                        !isNative && styles.altTextSub,
                        isSelected && styles.altTextSelected,
                      ]}
                    >
                      {band.altitudeM} m
                    </Text>
                  </View>

                  {/* Clean gradient capsule bar (mean = solid gradient, gust = soft tail) */}
                  <View style={styles.trackArea}>
                    <View style={[styles.track, expanded10m && styles.trackCompact]}>
                      <View
                        style={[
                          styles.gustTail,
                          { width: `${gustPct}%`, backgroundColor: accentColor },
                        ]}
                      />
                      <LinearGradient
                        colors={gradientColors}
                        start={{ x: 0, y: 0.5 }}
                        end={{ x: 1, y: 0.5 }}
                        style={[styles.meanBar, { width: `${speedPct}%` }]}
                      />
                    </View>
                  </View>

                  {/* V / R readout */}
                  <View style={[styles.vrCol, styles.colVR]}>
                    <Text style={styles.speedText} numberOfLines={1}>
                      {speedDisp}
                      <Text style={styles.gustText}>/{gustDisp}</Text>
                    </Text>
                  </View>

                  {/* Compass pill */}
                  <View style={[styles.dirPill, styles.colDir]}>
                    <Svg width={10} height={10} viewBox="-8 -8 16 16">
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
                </Pressable>
              </Animated.View>
            );
          })}
        </Animated.View>

        {/* Minimal single-line status footer */}
        <View style={styles.footerRow}>
          <View
            style={[
              styles.footerDot,
              {
                backgroundColor:
                  maxSafeAlt > 0
                    ? STATUS_COLORS.GO.solid
                    : STATUS_COLORS.NO_GO.solid,
              },
            ]}
          />
          <Text style={styles.footerText} numberOfLines={1}>
            {maxSafeAlt >= 120
              ? `${droneName}: fino a 120 m OK`
              : maxSafeAlt > 0
                ? `${droneName}: consigliato fino a ${maxSafeAlt} m`
                : `${droneName}: sopra soglia già a 10 m`}
            {` · Limite ${formatWind(limits.maxGustKmh, windUnit)}`}
          </Text>
        </View>
      </GlassCard>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: SPACING.md,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerTitle: {
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.secondaryLabel,
  },
  toggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  toggleText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  scaleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6,
    height: 16,
  },
  colLabel: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.tertiaryLabel,
  },
  colAlt: {
    width: 48,
  },
  colVR: {
    width: 46,
    textAlign: 'right',
  },
  colDir: {
    width: 46,
    textAlign: 'center',
  },
  scaleTrackArea: {
    flex: 1,
    height: 16,
    position: 'relative',
    justifyContent: 'center',
  },
  limitTag: {
    position: 'absolute',
    marginLeft: -22,
    width: 44,
    alignItems: 'center',
  },
  limitTagText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#FF6961',
    fontVariant: ['tabular-nums'],
  },
  rowsContainer: {
    position: 'relative',
    gap: 4,
  },
  guideOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 6,
    right: 6,
    flexDirection: 'row',
    gap: 8,
  },
  guideTrackArea: {
    flex: 1,
    position: 'relative',
  },
  guideLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1.5,
    marginLeft: -0.75,
    backgroundColor: 'rgba(255, 69, 58, 0.45)',
    borderRadius: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: RADIUS.md,
  },
  rowCompact: {
    paddingVertical: 4,
  },
  rowSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  altCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  selectedDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#64D2FF',
  },
  altText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  altTextSub: {
    fontSize: 11.5,
    fontWeight: '500',
    color: COLORS.secondaryLabel,
  },
  altTextSelected: {
    color: '#FFFFFF',
  },
  trackArea: {
    flex: 1,
    justifyContent: 'center',
  },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    overflow: 'hidden',
    position: 'relative',
  },
  trackCompact: {
    height: 6,
    borderRadius: 3,
  },
  gustTail: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 4,
    opacity: 0.32,
  },
  meanBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 4,
  },
  vrCol: {
    alignItems: 'flex-end',
  },
  speedText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  gustText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: COLORS.secondaryLabel,
  },
  dirPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingVertical: 3,
    paddingHorizontal: 5,
    borderRadius: RADIUS.pill,
  },
  dirText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: COLORS.secondaryLabel,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingTop: 4,
  },
  footerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  footerText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
});
