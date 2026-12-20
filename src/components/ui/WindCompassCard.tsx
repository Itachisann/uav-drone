import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, {
  Circle,
  G,
  Line,
  Polygon,
  Text as SvgText,
} from 'react-native-svg';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  convertWind,
  degreesToCompass,
  formatWind,
  windUnitLabel,
  type AltitudeAGL,
  type FlightLimits,
  type WindLevel,
  type WindUnit,
} from '@/domain';
import { useDeviceHeading } from '@/hooks/useDeviceHeading';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

interface WindCompassCardProps {
  wind: WindLevel | null | undefined;
  altitude: AltitudeAGL;
  limits: FlightLimits;
  windUnit: WindUnit;
  timeLabel?: string;
}

const DIAL_SIZE = 136;
const HALF = DIAL_SIZE / 2;
const OUTER_R = HALF - 6;

function describeRelativeWind(
  windFromDeg: number | null,
  headingDeg: number | null
): { label: string; color: string } {
  if (windFromDeg == null || headingDeg == null) {
    return { label: 'Ruota il telefono', color: '#94A3B8' };
  }
  // Angle of wind origin relative to phone nose (0 = headwind, 180 = tailwind)
  const rel = ((windFromDeg - headingDeg) % 360 + 360) % 360;
  if (rel <= 45 || rel >= 315) {
    return { label: 'Vento frontale', color: STATUS_COLORS.GO.solid };
  }
  if (rel >= 135 && rel <= 225) {
    return { label: 'Vento in coda', color: STATUS_COLORS.CAUTION.solid };
  }
  if (rel > 45 && rel < 135) {
    return { label: 'Traverso da destra', color: '#64D2FF' };
  }
  return { label: 'Traverso da sinistra', color: '#64D2FF' };
}

const TICKS = Array.from({ length: 36 }, (_, i) => i * 10);

/**
 * Live Apple-style rotating aviation wind compass.
 * Rotates smoothly via hardware magnetometer (CoreLocation CLHeading) as you turn your iPhone,
 * showing exact wind origin, push vector, and relative headwind/tailwind/crosswind.
 */
export const WindCompassCard = React.memo(function WindCompassCard({
  wind,
  altitude,
  limits,
  windUnit,
  timeLabel,
}: WindCompassCardProps) {
  const { unwrappedHeadingSV, headingDeg, isLive } = useDeviceHeading();

  const roseStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${-unwrappedHeadingSV.get()}deg` }],
  }));

  const speedKmh = wind?.speedKmh ?? 0;
  const gustKmh = wind?.gustKmh ?? speedKmh;
  const windFromDeg = wind?.directionDeg ?? null;

  const speedDisp =
    wind?.speedKmh != null ? Math.round(convertWind(speedKmh, windUnit)) : '—';
  const gustStatus =
    gustKmh >= limits.maxGustKmh
      ? STATUS_COLORS.NO_GO.solid
      : gustKmh >= limits.maxGustKmh * limits.cautionRatio
        ? STATUS_COLORS.CAUTION.solid
        : STATUS_COLORS.GO.solid;

  const relative = describeRelativeWind(windFromDeg, headingDeg);

  return (
    <GlassCard contentStyle={styles.card}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <SymbolView name="safari" size={13} tintColor={COLORS.secondaryLabel} />
          <Text style={styles.headerTitle}>
            BUSSOLA VENTO · {altitude} m{timeLabel ? ` · ${timeLabel}` : ''}
          </Text>
        </View>

        <View style={styles.liveBadge}>
          <View
            style={[
              styles.liveDot,
              { backgroundColor: isLive ? '#64D2FF' : COLORS.tertiaryLabel },
            ]}
          />
          <Text style={styles.liveText}>
            {isLive ? 'Live' : 'Nord fisso'}
          </Text>
        </View>
      </View>

      {/* Main 2-column body */}
      <View style={styles.body}>
        {/* Rotating compass dial */}
        <View style={styles.dialContainer}>
          {/* Fixed top lubber mark (where the top of the iPhone points) */}
          <View pointerEvents="none" style={styles.lubberWrap}>
            <View style={styles.lubberTriangle} />
          </View>

          <Animated.View style={[styles.roseWrap, roseStyle]}>
            <Svg width={DIAL_SIZE} height={DIAL_SIZE}>
              {/* Outer subtle ring */}
              <Circle
                cx={HALF}
                cy={HALF}
                r={OUTER_R}
                fill="rgba(10, 18, 32, 0.45)"
                stroke="rgba(255, 255, 255, 0.18)"
                strokeWidth={1}
              />

              {/* 36 degree ticks */}
              {TICKS.map((deg) => {
                const isMajor = deg % 90 === 0;
                const isMid = deg % 30 === 0;
                const len = isMajor ? 8 : isMid ? 6 : 3.5;
                const rad = ((deg - 90) * Math.PI) / 180;
                const x1 = HALF + (OUTER_R - 2) * Math.cos(rad);
                const y1 = HALF + (OUTER_R - 2) * Math.sin(rad);
                const x2 = HALF + (OUTER_R - 2 - len) * Math.cos(rad);
                const y2 = HALF + (OUTER_R - 2 - len) * Math.sin(rad);
                return (
                  <Line
                    key={deg}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={
                      deg === 0
                        ? '#FF453A'
                        : isMid
                          ? 'rgba(255,255,255,0.62)'
                          : 'rgba(255,255,255,0.22)'
                    }
                    strokeWidth={isMajor ? 1.8 : 1}
                  />
                );
              })}

              {/* Cardinal letters (Italian: N, E, S, O) */}
              <SvgText
                x={HALF}
                y={24}
                fill="#FF453A"
                fontSize={11}
                fontWeight="800"
                textAnchor="middle"
              >
                N
              </SvgText>
              <SvgText
                x={DIAL_SIZE - 18}
                y={HALF + 4}
                fill="rgba(255,255,255,0.75)"
                fontSize={10}
                fontWeight="700"
                textAnchor="middle"
              >
                E
              </SvgText>
              <SvgText
                x={HALF}
                y={DIAL_SIZE - 14}
                fill="rgba(255,255,255,0.75)"
                fontSize={10}
                fontWeight="700"
                textAnchor="middle"
              >
                S
              </SvgText>
              <SvgText
                x={18}
                y={HALF + 4}
                fill="rgba(255,255,255,0.75)"
                fontSize={10}
                fontWeight="700"
                textAnchor="middle"
              >
                O
              </SvgText>

              {/* Wind vector: origin dot at windFromDeg, arrow pointing towards windFromDeg + 180 */}
              {windFromDeg != null && (
                <G rotation={windFromDeg} origin={`${HALF}, ${HALF}`}>
                  {/* Shaft from origin through center toward downwind */}
                  <Line
                    x1={HALF}
                    y1={16}
                    x2={HALF}
                    y2={DIAL_SIZE - 20}
                    stroke="#64D2FF"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                  />
                  {/* Origin dot (where wind blows FROM) */}
                  <Circle
                    cx={HALF}
                    cy={15}
                    r={4}
                    fill="#64D2FF"
                    stroke="#FFFFFF"
                    strokeWidth={1.2}
                  />
                  {/* Arrowhead (where wind blows TO) */}
                  <Polygon
                    points={`${HALF},${DIAL_SIZE - 12} ${HALF - 5},${DIAL_SIZE - 23} ${HALF + 5},${DIAL_SIZE - 23}`}
                    fill="#64D2FF"
                  />
                </G>
              )}
            </Svg>
          </Animated.View>

          {/* Center stationary frosted hub with wind speed */}
          <View pointerEvents="none" style={styles.centerHub}>
            <Text style={styles.hubSpeed}>{speedDisp}</Text>
            <Text style={styles.hubUnit}>{windUnitLabel(windUnit)}</Text>
          </View>
        </View>

        {/* Right telemetry details */}
        <View style={styles.infoCol}>
          <View style={styles.infoBlock}>
            <Text style={styles.infoLabel}>PROVENIENZA</Text>
            <Text style={styles.infoValue}>
              {windFromDeg != null
                ? `Da ${degreesToCompass(windFromDeg)} · ${Math.round(windFromDeg)}°`
                : '—'}
            </Text>
          </View>

          <View style={styles.infoBlock}>
            <Text style={styles.infoLabel}>RAFFICHE</Text>
            <Text style={[styles.infoValue, { color: gustStatus }]}>
              {wind?.gustKmh != null ? formatWind(gustKmh, windUnit) : '—'}
            </Text>
          </View>

          <View style={styles.infoBlock}>
            <Text style={styles.infoLabel}>RISPETTO AL TELEFONO</Text>
            <View style={styles.relPill}>
              <View style={[styles.relDot, { backgroundColor: relative.color }]} />
              <Text style={styles.relText} numberOfLines={1}>
                {relative.label}
              </Text>
            </View>
          </View>

          {headingDeg != null && (
            <Text style={styles.headingCaption}>
              Prua iPhone: {headingDeg}° {degreesToCompass(headingDeg)}
            </Text>
          )}
        </View>
      </View>
    </GlassCard>
  );
});

const styles = StyleSheet.create({
  card: {
    padding: SPACING.md,
    gap: SPACING.sm,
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
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  liveText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.85)',
  },
  body: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  dialContainer: {
    width: DIAL_SIZE,
    height: DIAL_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  lubberWrap: {
    position: 'absolute',
    top: -1,
    zIndex: 4,
    alignItems: 'center',
  },
  lubberTriangle: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 7,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#FFFFFF',
  },
  roseWrap: {
    width: DIAL_SIZE,
    height: DIAL_SIZE,
  },
  centerHub: {
    position: 'absolute',
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(14, 22, 38, 0.88)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
  },
  hubSpeed: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    lineHeight: 19,
  },
  hubUnit: {
    fontSize: 9,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
  },
  infoCol: {
    flex: 1,
    gap: 7,
  },
  infoBlock: {
    gap: 2,
  },
  infoLabel: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: COLORS.tertiaryLabel,
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  relPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: RADIUS.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  relDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  relText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  headingCaption: {
    fontSize: 10.5,
    fontWeight: '500',
    color: COLORS.tertiaryLabel,
    fontVariant: ['tabular-nums'],
  },
});
