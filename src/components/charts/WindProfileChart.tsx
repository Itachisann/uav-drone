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
import { LiquidGlassButton } from '@/components/ui/LiquidGlassButton';
import {
  buildWindProfileExtended,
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

function interpolateRedToPurpleKmh(
  speedKmh: number,
  purpleStartKmh: number,
  purpleFullKmh: number,
  purpleDeepKmh: number
): string {
  const stops: readonly { spd: number; rgb: readonly [number, number, number] }[] = [
    { spd: purpleStartKmh, rgb: [255, 69, 58] }, // #FF453A red
    { spd: purpleFullKmh, rgb: [191, 90, 242] }, // #BF5AF2 vivid purple
    { spd: purpleDeepKmh, rgb: [157, 78, 221] }, // #9D4EDD deep violet
  ];
  const clamped = Math.max(purpleStartKmh, Math.min(purpleDeepKmh, speedKmh));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (clamped <= b.spd) {
      const t = (clamped - a.spd) / Math.max(0.0001, b.spd - a.spd);
      const r = Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t);
      const g = Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t);
      const bl = Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t);
      return `rgb(${r},${g},${bl})`;
    }
  }
  return '#9D4EDD';
}

/**
 * Clean aviation-style vertical wind profile card:
 * - Frosted pill legend for yellow (wind) & red (gust) limits
 * - Dual shared continuous vertical guide lines behind all rows
 * - Smooth gradient wind/gust capsules + compass pill + tabular V/R readout
 */
export const WindProfileChart = React.memo(function WindProfileChart({
  hour,
  selectedAltitude,
  limits,
  windUnit,
  droneName,
  onSelectAltitude,
}: WindProfileChartProps) {
  const terrain = useSettingsStore((s) => s.terrain);
  const conservativeGusts = useSettingsStore((s) => s.conservativeGusts);
  const [expanded, setExpanded] = useState(false);

  const allBands = useMemo(() => {
    const profile = buildWindProfileExtended(
      hour.wind,
      TERRAIN_Z0[terrain],
      conservativeGusts,
      hour.temperatureC,
      hour.relativeHumidityPct
    );
    return [...profile].reverse();
  }, [hour.wind, hour.temperatureC, hour.relativeHumidityPct, terrain, conservativeGusts]);

  const visibleBands = useMemo(
    () => (expanded ? allBands : allBands.filter((b) => b.isNativeLevel)),
    [allBands, expanded]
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
    ...visibleBands.map((b) => b.gustKmh),
    35
  );

  const windLimitPct = Math.min(94, Math.max(6, (limits.maxWindKmh / maxRef) * 100));
  const gustLimitPct = Math.min(96, Math.max(8, (limits.maxGustKmh / maxRef) * 100));

  return (
    <Animated.View layout={SMOOTH_LAYOUT}>
      <GlassCard contentStyle={styles.card}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <SymbolView name="wind" size={13} tintColor={COLORS.secondaryLabel} />
            <Text style={styles.headerTitle}>
              PROFILO VENTO · {hour.time.slice(11, 16)} · {windUnitLabel(windUnit)}
            </Text>
          </View>

          <LiquidGlassButton
            onPress={() => {
              setExpanded((v) => !v);
              void Haptics.selectionAsync();
            }}
            variant="subtle"
            borderRadius={999}
            contentStyle={styles.toggleBtn}
          >
            <Text style={styles.toggleText}>
              {expanded ? '4 quote' : 'Fino a 5 km'}
            </Text>
            <SymbolView
              name={expanded ? 'chevron.up' : 'chevron.down'}
              size={10}
              tintColor="#FFFFFF"
            />
          </LiquidGlassButton>
        </View>

        {/* Restored frosted pill legend */}
        <View style={styles.limitPillsRow}>
          <View style={[styles.limitPill, styles.limitPillYellow]}>
            <View style={[styles.limitDot, styles.dotYellow]} />
            <Text style={styles.limitPillText}>
              Vento {formatWind(limits.maxWindKmh, windUnit)}
            </Text>
          </View>
          <View style={[styles.limitPill, styles.limitPillRed]}>
            <View style={[styles.limitDot, styles.dotRed]} />
            <Text style={styles.limitPillText}>
              Raffiche {formatWind(limits.maxGustKmh, windUnit)}
            </Text>
          </View>
        </View>

        {/* Column headers */}
        <View style={styles.scaleRow}>
          <Text style={[styles.colLabel, styles.colAlt]}>QUOTA</Text>
          <View style={styles.scaleTrackArea} />
          <Text style={[styles.colLabel, styles.colVR]}>V / R</Text>
          <Text style={[styles.colLabel, styles.colDir]}>DIR</Text>
          <Text style={[styles.colLabel, styles.colTemp]}>°C</Text>
        </View>

        {/* Rows with BOTH yellow (wind) & red (gust) continuous vertical guide lines */}
        <Animated.View layout={SMOOTH_LAYOUT} style={styles.rowsContainer}>
          <View pointerEvents="none" style={styles.guideOverlay}>
            <View style={styles.colAlt} />
            <View style={styles.guideTrackArea}>
              <View
                style={[
                  styles.guideLine,
                  styles.guideLineYellow,
                  { left: `${windLimitPct}%` },
                ]}
              />
              <View
                style={[
                  styles.guideLine,
                  styles.guideLineRed,
                  { left: `${gustLimitPct}%` },
                ]}
              />
            </View>
            <View style={styles.colVR} />
            <View style={styles.colDir} />
            <View style={styles.colTemp} />
          </View>

          {visibleBands.map((band) => {
            const isSelected = band.altitudeM === selectedAltitude;
            const speedDisp = Math.round(convertWind(band.speedKmh, windUnit));
            const gustDisp = Math.round(convertWind(band.gustKmh, windUnit));

            const speedPct = Math.min(100, Math.max(5, (band.speedKmh / maxRef) * 100));
            const gustPct = Math.min(100, Math.max(speedPct, (band.gustKmh / maxRef) * 100));

            const purpleStartKmh = Math.max(48, limits.maxWindKmh * 1.4);
            const purpleFullKmh = Math.max(65, limits.maxWindKmh * 1.9);
            const purpleDeepKmh = Math.max(85, limits.maxWindKmh * 2.4);

            const isNoGo =
              band.gustKmh >= limits.maxGustKmh || band.speedKmh >= limits.maxWindKmh;
            const isCaution =
              !isNoGo &&
              (band.gustKmh >= limits.maxGustKmh * limits.cautionRatio ||
                band.speedKmh >= limits.maxWindKmh * limits.cautionRatio);

            // Mean bar starts fading red -> purple only when mean wind exceeds purpleStartKmh (~48-50+ km/h)
            const hasPurpleFade = band.speedKmh > purpleStartKmh;
            const tipPurple = hasPurpleFade
              ? interpolateRedToPurpleKmh(
                  band.speedKmh,
                  purpleStartKmh,
                  purpleFullKmh,
                  purpleDeepKmh
                )
              : STATUS_COLORS.NO_GO.solid;
            const redStop = Math.min(
              0.92,
              Math.max(0.22, purpleStartKmh / Math.max(band.speedKmh, purpleStartKmh))
            );

            const gradientColors: readonly [string, string, ...string[]] = hasPurpleFade
              ? ['#FF6961', '#FF453A', tipPurple]
              : isNoGo
                ? ['#FF6961', STATUS_COLORS.NO_GO.solid]
                : isCaution
                  ? ['#FFD60A', STATUS_COLORS.CAUTION.solid]
                  : ['#64D2FF', STATUS_COLORS.GO.solid];

            const gradientLocations: readonly [number, number, ...number[]] | undefined =
              hasPurpleFade ? [0, redStop, 1] : undefined;

            const gustPurpleStart = Math.max(60, limits.maxGustKmh * 1.45);
            const accentColor =
              band.gustKmh > gustPurpleStart
                ? interpolateRedToPurpleKmh(
                    band.gustKmh,
                    gustPurpleStart,
                    Math.max(80, limits.maxGustKmh * 1.95),
                    Math.max(105, limits.maxGustKmh * 2.45)
                  )
                : isNoGo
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
                    expanded && styles.rowCompact,
                    isSelected && styles.rowSelected,
                  ]}
                >
                  <View style={[styles.altCol, styles.colAlt]}>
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

                  <View style={styles.trackArea}>
                    <View style={[styles.track, expanded && styles.trackCompact]}>
                      <View
                        style={[
                          styles.gustTail,
                          { width: `${gustPct}%`, backgroundColor: accentColor },
                        ]}
                      />
                      <LinearGradient
                        colors={gradientColors}
                        locations={gradientLocations}
                        start={{ x: 0, y: 0.5 }}
                        end={{ x: 1, y: 0.5 }}
                        style={[styles.meanBar, { width: `${speedPct}%` }]}
                      />
                    </View>
                  </View>

                  <View style={[styles.vrCol, styles.colVR]}>
                    <Text style={styles.speedText} numberOfLines={1}>
                      {speedDisp}
                      <Text style={styles.gustText}>/{gustDisp}</Text>
                    </Text>
                  </View>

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

                  <Text
                    style={[
                      styles.tempText,
                      styles.colTemp,
                      band.temperatureC != null &&
                        band.temperatureC <= 0 &&
                        styles.tempFreezing,
                    ]}
                    numberOfLines={1}
                  >
                    {band.temperatureC != null
                      ? `${Math.round(band.temperatureC)}°`
                      : '—'}
                  </Text>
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
          <Text style={styles.safeAdvice} numberOfLines={1}>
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
});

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
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  toggleText: {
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
  dotYellow: {
    backgroundColor: '#FFD60A',
  },
  dotRed: {
    backgroundColor: '#FF453A',
  },
  limitPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.9)',
    fontVariant: ['tabular-nums'],
  },
  scaleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6,
    paddingTop: 2,
  },
  colLabel: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.tertiaryLabel,
  },
  colAlt: {
    width: 52,
  },
  colVR: {
    width: 44,
    textAlign: 'right',
  },
  colDir: {
    width: 42,
    textAlign: 'center',
  },
  colTemp: {
    width: 30,
    textAlign: 'right',
  },
  scaleTrackArea: {
    flex: 1,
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
    borderRadius: 1,
  },
  guideLineYellow: {
    backgroundColor: 'rgba(255, 214, 10, 0.55)',
  },
  guideLineRed: {
    backgroundColor: 'rgba(255, 69, 58, 0.55)',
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
  tempText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  tempFreezing: {
    color: '#64D2FF',
    fontWeight: '700',
  },
  adviceBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: RADIUS.md,
    paddingHorizontal: 11,
    paddingVertical: 8,
    marginTop: 2,
  },
  safeAdvice: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.label,
  },
});
