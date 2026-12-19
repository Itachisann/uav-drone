import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Polygon, Rect, Text as SvgText } from 'react-native-svg';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  ALTITUDES,
  degreesToCompass,
  formatWind,
  type AltitudeAGL,
  type FlightLimits,
  type HourlyPoint,
  type WindUnit,
} from '@/domain';
import { COLORS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

interface WindProfileChartProps {
  hour: HourlyPoint;
  selectedAltitude: AltitudeAGL;
  limits: FlightLimits;
  windUnit: WindUnit;
}

const ORDERED_LEVELS: readonly AltitudeAGL[] = [...ALTITUDES].reverse();

export function WindProfileChart({
  hour,
  selectedAltitude,
  limits,
  windUnit,
}: WindProfileChartProps) {
  const maxRef = Math.max(
    limits.maxGustKmh * 1.25,
    ...ORDERED_LEVELS.map((a) => hour.wind[a]?.gustKmh ?? 0),
    35
  );

  const chartWidth = 310;
  const labelWidth = 44;
  const barAreaWidth = 178;
  const rowHeight = 42;
  const topPad = 14;
  const svgHeight = topPad + ORDERED_LEVELS.length * rowHeight + 12;

  const scaleX = (kmh: number) =>
    labelWidth + Math.min(1, Math.max(0, kmh / maxRef)) * barAreaWidth;

  const windLimitX = scaleX(limits.maxWindKmh);
  const gustLimitX = scaleX(limits.maxGustKmh);

  return (
    <GlassCard>
      <View style={styles.header}>
        <Text style={styles.title}>Profilo verticale del vento</Text>
        <Text style={styles.subtitle}>
          {hour.time.slice(11, 16)} · Media + Raffiche
        </Text>
      </View>

      <Svg width="100%" height={svgHeight} viewBox={`0 0 ${chartWidth} ${svgHeight}`}>
        {/* Reference vertical lines for drone wind and gust limits */}
        <Line
          x1={windLimitX}
          y1={topPad - 4}
          x2={windLimitX}
          y2={svgHeight - 8}
          stroke={STATUS_COLORS.CAUTION.solid}
          strokeWidth={1}
          strokeDasharray="3,3"
          opacity={0.75}
        />
        <Line
          x1={gustLimitX}
          y1={topPad - 4}
          x2={gustLimitX}
          y2={svgHeight - 8}
          stroke={STATUS_COLORS.NO_GO.solid}
          strokeWidth={1}
          strokeDasharray="3,3"
          opacity={0.75}
        />

        {ORDERED_LEVELS.map((alt, idx) => {
          const level = hour.wind[alt];
          const speed = level?.speedKmh ?? 0;
          const gust = level?.gustKmh ?? speed;
          const dir = level?.directionDeg ?? 0;
          const y = topPad + idx * rowHeight;
          const centerY = y + 16;
          const isSelected = alt === selectedAltitude;

          const barColor =
            gust >= limits.maxGustKmh || speed >= limits.maxWindKmh
              ? STATUS_COLORS.NO_GO.solid
              : gust >= limits.maxGustKmh * limits.cautionRatio ||
                  speed >= limits.maxWindKmh * limits.cautionRatio
                ? STATUS_COLORS.CAUTION.solid
                : STATUS_COLORS.GO.solid;

          const meanX = scaleX(speed);
          const gustX = scaleX(gust);

          return (
            <G key={alt}>
              {isSelected && (
                <Rect
                  x={0}
                  y={y - 2}
                  width={chartWidth}
                  height={36}
                  rx={8}
                  fill="rgba(10, 132, 255, 0.12)"
                />
              )}

              <SvgText
                x={6}
                y={centerY + 4}
                fontSize={12}
                fontWeight={isSelected ? '700' : '600'}
                fill="#9BA6B8"
              >
                {alt}m
              </SvgText>

              {/* Track */}
              <Rect
                x={labelWidth}
                y={centerY - 5}
                width={barAreaWidth}
                height={10}
                rx={5}
                fill="rgba(155, 166, 184, 0.16)"
              />

              {/* Gust whisker */}
              <Line
                x1={meanX}
                y1={centerY}
                x2={gustX}
                y2={centerY}
                stroke={barColor}
                strokeWidth={2}
                opacity={0.65}
              />
              <Circle cx={gustX} cy={centerY} r={3.5} fill={barColor} />

              {/* Mean wind bar */}
              <Rect
                x={labelWidth}
                y={centerY - 5}
                width={Math.max(4, meanX - labelWidth)}
                height={10}
                rx={5}
                fill={barColor}
              />

              {/* Direction arrow (points where wind is blowing TO: dir + 180) */}
              <G transform={`translate(${labelWidth + barAreaWidth + 16}, ${centerY}) rotate(${(dir + 180) % 360})`}>
                <Polygon points="0,-6 4,5 0,2 -4,5" fill="#64D2FF" />
              </G>

              {/* Speed / gust numeric readout */}
              <SvgText
                x={chartWidth - 4}
                y={centerY + 4}
                fontSize={11}
                fontWeight="600"
                fill="#9BA6B8"
                textAnchor="end"
              >
                {Math.round(speed)}/{Math.round(gust)} {degreesToCompass(level?.directionDeg ?? null)}
              </SvgText>
            </G>
          );
        })}
      </Svg>

      <View style={styles.legend}>
        <Text style={styles.legendText}>
          Limite vento {formatWind(limits.maxWindKmh, windUnit)} (giallo) · Raffiche{' '}
          {formatWind(limits.maxGustKmh, windUnit)} (rosso)
        </Text>
      </View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.xs,
  },
  title: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
  },
  subtitle: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
  legend: {
    marginTop: SPACING.xs,
  },
  legendText: {
    fontSize: 11,
    color: COLORS.tertiaryLabel,
  },
});
