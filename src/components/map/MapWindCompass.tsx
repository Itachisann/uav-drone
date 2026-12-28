import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, {
  Circle,
  G,
  Line,
  Polygon,
  Text as SvgText,
} from 'react-native-svg';
import {
  isLiquidGlassSupported,
  LiquidGlassView,
} from '@callstack/liquid-glass';
import { degreesToCompass } from '@/domain';
import { useDeviceHeading } from '@/hooks/useDeviceHeading';

interface MapWindCompassProps {
  windFromDeg: number | null;
  windColor?: string;
  northUp?: boolean;
  isCalm?: boolean;
  onPress?: () => void;
}

const SIZE = 90;
const DIAL = 82;
const HALF = DIAL / 2;
const OUTER_R = HALF - 3;
const TICKS = Array.from({ length: 36 }, (_, i) => i * 10);

/**
 * Compact Callstack Liquid Glass wind compass overlay for the Map screen.
 * Mirrors WindCompassCard (live magnetometer rotation + wind origin/direction arrow),
 * with optional North-up lock to match the map orientation.
 */
export const MapWindCompass = React.memo(function MapWindCompass({
  windFromDeg,
  windColor = '#64D2FF',
  northUp = false,
  isCalm = false,
  onPress,
}: MapWindCompassProps) {
  const { unwrappedHeadingSV } = useDeviceHeading();

  const roseStyle = useAnimatedStyle(() => ({
    transform: [
      { rotate: `${northUp ? 0 : -unwrappedHeadingSV.get()}deg` },
    ],
  }));

  const compassLabel = isCalm
    ? 'CALMO'
    : windFromDeg != null
      ? degreesToCompass(windFromDeg)
      : '—';

  const content = (
    <Pressable onPress={onPress} style={styles.pressable}>
      {/* Fixed top lubber triangle (phone direction when live, North when locked) */}
      <View pointerEvents="none" style={styles.lubberWrap}>
        <View
          style={[
            styles.lubberTriangle,
            northUp && styles.lubberNorthLocked,
          ]}
        />
      </View>

      <Animated.View style={[styles.roseWrap, roseStyle]}>
        <Svg width={DIAL} height={DIAL}>
          <Circle
            cx={HALF}
            cy={HALF}
            r={OUTER_R}
            fill="rgba(10, 18, 32, 0.35)"
            stroke="rgba(255, 255, 255, 0.16)"
            strokeWidth={1}
          />

          {TICKS.map((deg) => {
            const isMajor = deg % 90 === 0;
            const isMid = deg % 30 === 0;
            const len = isMajor ? 5.5 : isMid ? 4 : 2.2;
            const rad = ((deg - 90) * Math.PI) / 180;
            const x1 = HALF + (OUTER_R - 1.5) * Math.cos(rad);
            const y1 = HALF + (OUTER_R - 1.5) * Math.sin(rad);
            const x2 = HALF + (OUTER_R - 1.5 - len) * Math.cos(rad);
            const y2 = HALF + (OUTER_R - 1.5 - len) * Math.sin(rad);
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
                strokeWidth={isMajor ? 1.5 : 0.8}
              />
            );
          })}

          <SvgText
            x={HALF}
            y={17}
            fill="#FF453A"
            fontSize={8.5}
            fontWeight="800"
            textAnchor="middle"
          >
            N
          </SvgText>
          <SvgText
            x={DIAL - 12}
            y={HALF + 3}
            fill="rgba(255,255,255,0.75)"
            fontSize={8}
            fontWeight="700"
            textAnchor="middle"
          >
            E
          </SvgText>
          <SvgText
            x={HALF}
            y={DIAL - 10}
            fill="rgba(255,255,255,0.75)"
            fontSize={8}
            fontWeight="700"
            textAnchor="middle"
          >
            S
          </SvgText>
          <SvgText
            x={12}
            y={HALF + 3}
            fill="rgba(255,255,255,0.75)"
            fontSize={8}
            fontWeight="700"
            textAnchor="middle"
          >
            O
          </SvgText>

          {windFromDeg != null && !isCalm && (
            <G rotation={windFromDeg} origin={`${HALF}, ${HALF}`}>
              <Line
                x1={HALF}
                y1={11}
                x2={HALF}
                y2={DIAL - 14}
                stroke={windColor}
                strokeWidth={2}
                strokeLinecap="round"
              />
              <Circle
                cx={HALF}
                cy={10.5}
                r={3}
                fill={windColor}
                stroke="#FFFFFF"
                strokeWidth={1}
              />
              <Polygon
                points={`${HALF},${DIAL - 8} ${HALF - 4},${DIAL - 16} ${HALF + 4},${DIAL - 16}`}
                fill={windColor}
              />
            </G>
          )}
        </Svg>
      </Animated.View>

      <View pointerEvents="none" style={styles.centerHub}>
        <Text
          style={[styles.hubText, isCalm && { fontSize: 7 }]}
          numberOfLines={1}
        >
          {compassLabel}
        </Text>
      </View>
    </Pressable>
  );

  if (isLiquidGlassSupported) {
    return (
      <LiquidGlassView
        interactive
        effect="regular"
        colorScheme="dark"
        style={styles.glassCircle}
      >
        {content}
      </LiquidGlassView>
    );
  }

  return <View style={styles.fallbackCircle}>{content}</View>;
});

const styles = StyleSheet.create({
  glassCircle: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    overflow: 'hidden',
  },
  fallbackCircle: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    backgroundColor: 'rgba(15, 22, 36, 0.82)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    overflow: 'hidden',
  },
  pressable: {
    width: SIZE,
    height: SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lubberWrap: {
    position: 'absolute',
    top: 3,
    zIndex: 3,
  },
  lubberTriangle: {
    width: 0,
    height: 0,
    borderLeftWidth: 3.5,
    borderRightWidth: 3.5,
    borderTopWidth: 5,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#FFFFFF',
  },
  lubberNorthLocked: {
    borderTopColor: '#FF453A',
  },
  roseWrap: {
    width: DIAL,
    height: DIAL,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerHub: {
    position: 'absolute',
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(10, 15, 26, 0.86)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hubText: {
    fontSize: 8.5,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
});
