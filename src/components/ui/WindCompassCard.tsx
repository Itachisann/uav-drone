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

const DIAL_SIZE = 138;
const HALF = DIAL_SIZE / 2;
const OUTER_R = HALF - 6;
const TICKS = Array.from({ length: 36 }, (_, i) => i * 10);

/**
 * Unified Apple Weather–style Wind + Gust + Live Rotating Compass card.
 * Rotates smoothly via hardware magnetometer (CoreLocation CLHeading) as you turn your iPhone.
 */
export const WindCompassCard = React.memo(function WindCompassCard({
  wind,
  altitude,
  limits,
  windUnit,
  timeLabel,
}: WindCompassCardProps) {
  const { unwrappedHeadingSV, isLive } = useDeviceHeading();

  const roseStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${-unwrappedHeadingSV.get()}deg` }],
  }));

  const speedKmh = wind?.speedKmh ?? 0;
  const gustKmh = wind?.gustKmh ?? speedKmh;
  const windFromDeg = wind?.directionDeg ?? null;

  const speedDisp =
    wind?.speedKmh != null ? Math.round(convertWind(speedKmh, windUnit)) : '—';
  const gustDisp =
    wind?.gustKmh != null ? Math.round(convertWind(gustKmh, windUnit)) : '—';
  const unit = windUnitLabel(windUnit);

  const windStatusColor =
    speedKmh >= limits.maxWindKmh
      ? STATUS_COLORS.NO_GO.solid
      : speedKmh >= limits.maxWindKmh * limits.cautionRatio
        ? STATUS_COLORS.CAUTION.solid
        : STATUS_COLORS.GO.solid;

  const gustStatusColor =
    gustKmh >= limits.maxGustKmh
      ? STATUS_COLORS.NO_GO.solid
      : gustKmh >= limits.maxGustKmh * limits.cautionRatio
        ? STATUS_COLORS.CAUTION.solid
        : STATUS_COLORS.GO.solid;

  return (
    <GlassCard contentStyle={styles.card}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <SymbolView name="wind" size={13} tintColor={COLORS.secondaryLabel} />
          <Text style={styles.headerTitle}>
            VENTO · {altitude} m{timeLabel ? ` · ${timeLabel}` : ''}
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
            {isLive ? 'Bussola live' : 'Nord fisso'}
          </Text>
        </View>
      </View>

      {/* Main 2-column body: crisp Wind & Gust typography on left, rotating compass on right */}
      <View style={styles.body}>
        <View style={styles.metricsCol}>
          {/* Vento */}
          <View style={styles.metricBlock}>
            <View style={styles.metricHeader}>
              <Text style={styles.metricLabel}>VENTO</Text>
              <View style={[styles.statusDot, { backgroundColor: windStatusColor }]} />
            </View>
            <View style={styles.valueRow}>
              <Text style={styles.bigValue}>{speedDisp}</Text>
              <Text style={styles.unitText}>{unit}</Text>
            </View>
            <Text style={styles.subText} numberOfLines={1}>
              {windFromDeg != null
                ? `Da ${degreesToCompass(windFromDeg)} · ${Math.round(windFromDeg)}°`
                : 'Direzione n/d'}
            </Text>
          </View>

          <View style={styles.divider} />

          {/* Raffiche */}
          <View style={styles.metricBlock}>
            <View style={styles.metricHeader}>
              <Text style={styles.metricLabel}>RAFFICHE</Text>
              <View style={[styles.statusDot, { backgroundColor: gustStatusColor }]} />
            </View>
            <View style={styles.valueRow}>
              <Text
                style={[
                  styles.bigValue,
                  gustKmh >= limits.maxGustKmh * limits.cautionRatio && {
                    color: gustStatusColor,
                  },
                ]}
              >
                {gustDisp}
              </Text>
              <Text style={styles.unitText}>{unit}</Text>
            </View>
            <Text style={styles.subText} numberOfLines={1}>
              {wind?.gustEstimated ? 'Stima profilo verticale' : 'Valore al suolo'}
            </Text>
          </View>
        </View>

        {/* Live rotating compass dial */}
        <View style={styles.dialContainer}>
          {/* Fixed top lubber triangle (phone direction) */}
          <View pointerEvents="none" style={styles.lubberWrap}>
            <View style={styles.lubberTriangle} />
          </View>

          <Animated.View style={[styles.roseWrap, roseStyle]}>
            <Svg width={DIAL_SIZE} height={DIAL_SIZE}>
              <Circle
                cx={HALF}
                cy={HALF}
                r={OUTER_R}
                fill="rgba(10, 18, 32, 0.45)"
                stroke="rgba(255, 255, 255, 0.18)"
                strokeWidth={1}
              />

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

              {windFromDeg != null && (
                <G rotation={windFromDeg} origin={`${HALF}, ${HALF}`}>
                  <Line
                    x1={HALF}
                    y1={16}
                    x2={HALF}
                    y2={DIAL_SIZE - 20}
                    stroke="#64D2FF"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                  />
                  <Circle
                    cx={HALF}
                    cy={15}
                    r={4}
                    fill="#64D2FF"
                    stroke="#FFFFFF"
                    strokeWidth={1.2}
                  />
                  <Polygon
                    points={`${HALF},${DIAL_SIZE - 12} ${HALF - 5},${DIAL_SIZE - 23} ${HALF + 5},${DIAL_SIZE - 23}`}
                    fill="#64D2FF"
                  />
                </G>
              )}
            </Svg>
          </Animated.View>

          <View pointerEvents="none" style={styles.centerHub}>
            <Text style={styles.hubSpeed}>{speedDisp}</Text>
            <Text style={styles.hubUnit}>{unit}</Text>
          </View>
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
  metricsCol: {
    flex: 1,
    gap: 8,
  },
  metricBlock: {
    gap: 1,
  },
  metricHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metricLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.5,
    color: COLORS.secondaryLabel,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  bigValue: {
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.6,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    lineHeight: 32,
  },
  unitText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
  },
  subText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: COLORS.tertiaryLabel,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.separator,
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
});
