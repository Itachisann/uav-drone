import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn } from 'react-native-reanimated';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient as SvgLinearGradient,
  Path,
  Polygon,
  Rect,
  Stop,
} from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  computeVerdict,
  convertWind,
  degreesToCompass,
  formatHHMM,
  interpolateAtEpoch,
  windUnitLabel,
  wmoToSymbolAndColor,
  type AltitudeAGL,
  type DailySun,
  type FlightLimits,
  type HourlyPoint,
  type Minutely15Point,
  type WindUnit,
} from '@/domain';
import { COLORS, RADIUS, SPACING, STATUS_COLORS } from '@/theme';

const STATUS_LABEL = {
  GO: 'VOLO OK',
  CAUTION: 'ATTENZIONE',
  NO_GO: 'SCONSIGLIATO',
} as const;

interface DayTimelineScrubberProps {
  hourly: readonly HourlyPoint[];
  minutely15: readonly Minutely15Point[];
  sun: DailySun | null;
  altitude: AltitudeAGL;
  limits: FlightLimits;
  elevationM: number;
  kp: number | null;
  windUnit: WindUnit;
  selectedDate: string; // YYYY-MM-DD
  selectedEpochMs: number;
  nowMs: number;
  hapticsEnabled?: boolean;
  onChangeEpochMs: (epochMs: number) => void;
}

const CHART_HEIGHT = 112;
const CHART_PAD_TOP = 12;
const CHART_PAD_BOTTOM = 8;
const MINUTES_IN_DAY = 1439; // 00:00 .. 23:59

function localMidnightMs(dateIso: string): number {
  const parts = dateIso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0).getTime();
}

function formatDayTitle(dateIso: string, nowMs: number): string {
  const now = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (dateIso === todayIso) return 'OGGI';
  const d = new Date(`${dateIso}T12:00:00Z`);
  return d
    .toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })
    .toUpperCase();
}

export function DayTimelineScrubber({
  hourly,
  minutely15,
  sun,
  altitude,
  limits,
  elevationM,
  kp,
  windUnit,
  selectedDate,
  selectedEpochMs,
  nowMs,
  hapticsEnabled = true,
  onChangeEpochMs,
}: DayTimelineScrubberProps) {
  const [chartWidth, setChartWidth] = useState(300);

  const dayStartMs = useMemo(() => localMidnightMs(selectedDate), [selectedDate]);
  const dayEndMs = dayStartMs + MINUTES_IN_DAY * 60_000;

  const isToday = useMemo(() => {
    const now = new Date(nowMs);
    const pad = (n: number) => String(n).padStart(2, '0');
    const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    return selectedDate === todayIso;
  }, [selectedDate, nowMs]);

  const clampedEpochMs = Math.max(dayStartMs, Math.min(dayEndMs, selectedEpochMs));
  const minuteOfDay = Math.round((clampedEpochMs - dayStartMs) / 60_000);
  const progress = minuteOfDay / MINUTES_IN_DAY;

  const showNowButton = isToday && Math.abs(clampedEpochMs - nowMs) > 2 * 60_000;

  // Interpolated live moment at exact scrubbed minute
  const moment = useMemo(
    () => interpolateAtEpoch(clampedEpochMs, hourly, minutely15, sun),
    [clampedEpochMs, hourly, minutely15, sun]
  );

  const verdict = useMemo(() => {
    if (!moment) return null;
    return computeVerdict({
      hour: moment.point,
      altitude,
      limits,
      elevationM,
      kp,
      gnss: null,
      sun,
    });
  }, [moment, altitude, limits, elevationM, kp, sun]);

  // Sample 24h curve every 15 minutes (97 points: 00:00 .. 24:00)
  const curve = useMemo(() => {
    const samples: {
      frac: number;
      windKmh: number;
      gustKmh: number;
      rainMm: number;
    }[] = [];

    const steps = 96;
    let peak = Math.max(limits.maxGustKmh * 1.25, 35);

    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const ms = dayStartMs + Math.round(frac * MINUTES_IN_DAY) * 60_000;
      const m = interpolateAtEpoch(ms, hourly, minutely15, sun);
      const w = m?.point.wind[altitude];
      const windKmh = w?.speedKmh ?? 0;
      const gustKmh = w?.gustKmh ?? windKmh;
      const rainMm = m?.point.precipitationMm ?? 0;
      if (gustKmh > peak) peak = gustKmh;
      samples.push({ frac, windKmh, gustKmh, rainMm });
    }

    return { samples, maxKmh: peak * 1.08 };
  }, [dayStartMs, hourly, minutely15, sun, altitude, limits.maxGustKmh]);

  // Build SVG paths for wind & gust curves
  const svgPaths = useMemo(() => {
    const w = Math.max(120, chartWidth);
    const usableH = CHART_HEIGHT - CHART_PAD_TOP - CHART_PAD_BOTTOM;
    const toX = (frac: number) => frac * w;
    const toY = (kmh: number) =>
      CHART_PAD_TOP + usableH * (1 - Math.min(1, Math.max(0, kmh / curve.maxKmh)));

    let windLine = '';
    let gustLine = '';
    const baseY = CHART_PAD_TOP + usableH;

    for (let i = 0; i < curve.samples.length; i++) {
      const s = curve.samples[i];
      const x = toX(s.frac).toFixed(1);
      const wy = toY(s.windKmh).toFixed(1);
      const gy = toY(s.gustKmh).toFixed(1);
      if (i === 0) {
        windLine = `M ${x} ${wy}`;
        gustLine = `M ${x} ${gy}`;
      } else {
        windLine += ` L ${x} ${wy}`;
        gustLine += ` L ${x} ${gy}`;
      }
    }

    const windArea = `${windLine} L ${w.toFixed(1)} ${baseY.toFixed(1)} L 0 ${baseY.toFixed(1)} Z`;
    const gustArea = `${gustLine} L ${w.toFixed(1)} ${baseY.toFixed(1)} L 0 ${baseY.toFixed(1)} Z`;

    return {
      windLine,
      windArea,
      gustLine,
      gustArea,
      windLimitY: toY(limits.maxWindKmh),
      gustLimitY: toY(limits.maxGustKmh),
      toX,
      toY,
      baseY,
      usableH,
    };
  }, [chartWidth, curve, limits.maxWindKmh, limits.maxGustKmh]);

  const updateFromX = useCallback(
    (x: number, fireHaptic = false) => {
      const w = Math.max(1, chartWidth);
      const clampedFrac = Math.max(0, Math.min(1, x / w));
      const min = Math.round(clampedFrac * MINUTES_IN_DAY);
      const nextMs = dayStartMs + min * 60_000;
      onChangeEpochMs(nextMs);

      if (hapticsEnabled && (fireHaptic || min % 15 === 0)) {
        void Haptics.selectionAsync();
      }
    },
    [chartWidth, dayStartMs, hapticsEnabled, onChangeEpochMs]
  );

  const scrubGesture = useMemo(() => {
    const panGesture = Gesture.Pan()
      .runOnJS(true)
      .activeOffsetX([-5, 5])
      .failOffsetY([-18, 18])
      .onBegin((e) => updateFromX(e.x, true))
      .onUpdate((e) => updateFromX(e.x, false));

    const tapGesture = Gesture.Tap()
      .runOnJS(true)
      .onEnd((e) => updateFromX(e.x, true));

    return Gesture.Race(panGesture, tapGesture);
  }, [updateFromX]);

  if (!moment) return null;

  const pt = moment.point;
  const wind = pt.wind[altitude];
  const speedKmh = wind?.speedKmh ?? 0;
  const gustKmh = wind?.gustKmh ?? speedKmh;
  const speedDisp = Math.round(convertWind(speedKmh, windUnit));
  const gustDisp = Math.round(convertWind(gustKmh, windUnit));
  const dir = wind?.directionDeg ?? 0;
  const rainPct = Math.round(pt.precipitationProbabilityPct ?? 0);
  const rainMm = pt.precipitationMm ?? 0;
  const tempDisp = pt.temperatureC != null ? `${Math.round(pt.temperatureC)}°` : '—';
  const icon = wmoToSymbolAndColor(pt.weatherCode, pt.isDay);
  const status = verdict?.status ?? 'GO';
  const statusColors = STATUS_COLORS[status];

  const playheadX = svgPaths.toX(progress);
  const playheadWindY = svgPaths.toY(speedKmh);
  const playheadGustY = svgPaths.toY(gustKmh);
  const nowFrac = isToday
    ? Math.max(0, Math.min(1, (nowMs - dayStartMs) / (MINUTES_IN_DAY * 60_000)))
    : null;

  return (
    <GlassCard contentStyle={styles.card}>
      {/* Top header */}
      <View style={styles.sectionHeader}>
        <View style={styles.sectionHeaderLeft}>
          <SymbolView name="clock.arrow.circlepath" size={13} tintColor={COLORS.secondaryLabel} />
          <Text style={styles.sectionTitle}>
            {formatDayTitle(selectedDate, nowMs)} · {altitude} m
          </Text>
          {moment.resolution === '15min' && (
            <View style={styles.nowcastPill}>
              <Text style={styles.nowcastPillText}>15 min</Text>
            </View>
          )}
        </View>

        {showNowButton ? (
          <Pressable
            onPress={() => {
              onChangeEpochMs(nowMs);
              if (hapticsEnabled) void Haptics.selectionAsync();
            }}
            style={styles.nowBtn}
          >
            <Text style={styles.nowBtnText}>Adesso</Text>
          </Pressable>
        ) : (
          <Text style={styles.unitHint}>{windUnitLabel(windUnit)}</Text>
        )}
      </View>

      {/* Live scrubbed readout */}
      <Animated.View key={selectedDate} entering={FadeIn.duration(180)} style={styles.readoutBlock}>
        <View style={styles.heroRow}>
          <View style={styles.clockGroup}>
            <Text style={styles.clockText}>{formatHHMM(clampedEpochMs)}</Text>
            <SymbolView
              name={icon.name as SFSymbol}
              size={22}
              tintColor={icon.color}
            />
          </View>

          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: statusColors.soft,
                borderColor: statusColors.solid,
              },
            ]}
          >
            <View style={[styles.statusDot, { backgroundColor: statusColors.solid }]} />
            <Text style={[styles.statusText, { color: statusColors.solid }]}>
              {STATUS_LABEL[status]}
            </Text>
          </View>
        </View>

        {/* Compact live metrics row */}
        <View style={styles.metricsRow}>
          <View style={styles.metricItem}>
            <SymbolView name="wind" size={12} tintColor="#64D2FF" />
            <Text style={styles.metricValue}>{speedDisp}</Text>
            <Svg width={11} height={11} viewBox="-8 -8 16 16">
              <Polygon
                points="0,-6 4.5,5 0,2.5 -4.5,5"
                fill="#64D2FF"
                rotation={(dir + 180) % 360}
              />
            </Svg>
            <Text style={styles.metricSub}>{degreesToCompass(wind?.directionDeg ?? null)}</Text>
          </View>

          <View style={styles.metricItem}>
            <SymbolView name="tornado" size={12} tintColor="#FF9F0A" />
            <Text style={styles.metricValue}>{gustDisp}</Text>
            <Text style={styles.metricSub}>{windUnitLabel(windUnit)}</Text>
          </View>

          <View style={styles.metricItem}>
            <SymbolView
              name={rainMm > 0 || rainPct >= 20 ? 'drop.fill' : 'drop'}
              size={12}
              tintColor="#64D2FF"
            />
            <Text style={styles.metricValue}>{rainPct}%</Text>
            {rainMm > 0.05 && (
              <Text style={styles.metricSub}>{rainMm.toFixed(1)}mm</Text>
            )}
          </View>

          <View style={styles.metricItem}>
            <SymbolView name="thermometer.medium" size={12} tintColor={COLORS.secondaryLabel} />
            <Text style={styles.metricValue}>{tempDisp}</Text>
          </View>
        </View>
      </Animated.View>

      {/* Interactive 24h Curve + Tactile Slider */}
      <GestureDetector gesture={scrubGesture}>
        <View
          style={styles.interactiveArea}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (w > 40 && Math.abs(w - chartWidth) > 1) setChartWidth(w);
          }}
        >
          <Svg width={chartWidth} height={CHART_HEIGHT}>
            <Defs>
              <SvgLinearGradient id="windGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#64D2FF" stopOpacity="0.32" />
                <Stop offset="1" stopColor="#64D2FF" stopOpacity="0.02" />
              </SvgLinearGradient>
              <SvgLinearGradient id="gustGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#FF9F0A" stopOpacity="0.18" />
                <Stop offset="1" stopColor="#FF9F0A" stopOpacity="0.0" />
              </SvgLinearGradient>
            </Defs>

            {/* Vertical 6h grid guides */}
            {[0.25, 0.5, 0.75].map((f) => (
              <Line
                key={f}
                x1={svgPaths.toX(f)}
                y1={CHART_PAD_TOP}
                x2={svgPaths.toX(f)}
                y2={svgPaths.baseY}
                stroke="rgba(255,255,255,0.08)"
                strokeWidth={1}
              />
            ))}

            {/* Rain bars along bottom */}
            {curve.samples.map((s, idx) => {
              if (s.rainMm <= 0.05) return null;
              const h = Math.min(svgPaths.usableH * 0.45, Math.max(4, s.rainMm * 8));
              const barW = Math.max(2, chartWidth / 96);
              return (
                <Rect
                  key={idx}
                  x={svgPaths.toX(s.frac) - barW / 2}
                  y={svgPaths.baseY - h}
                  width={barW}
                  height={h}
                  rx={1}
                  fill="rgba(100, 210, 255, 0.42)"
                />
              );
            })}

            {/* Gust & Wind areas + curves */}
            <Path d={svgPaths.gustArea} fill="url(#gustGrad)" />
            <Path d={svgPaths.windArea} fill="url(#windGrad)" />
            <Path
              d={svgPaths.gustLine}
              fill="none"
              stroke="rgba(255, 159, 10, 0.78)"
              strokeWidth={1.5}
              strokeDasharray="4,3"
            />
            <Path
              d={svgPaths.windLine}
              fill="none"
              stroke="#64D2FF"
              strokeWidth={2}
            />

            {/* Yellow wind-limit line + dot */}
            <Line
              x1={0}
              y1={svgPaths.windLimitY}
              x2={chartWidth - 6}
              y2={svgPaths.windLimitY}
              stroke="#FFD60A"
              strokeOpacity={0.65}
              strokeWidth={1}
              strokeDasharray="3,3"
            />
            <Circle
              cx={chartWidth - 4}
              cy={svgPaths.windLimitY}
              r={3}
              fill="#FFD60A"
            />

            {/* Red gust-limit line + dot */}
            <Line
              x1={0}
              y1={svgPaths.gustLimitY}
              x2={chartWidth - 6}
              y2={svgPaths.gustLimitY}
              stroke="#FF453A"
              strokeOpacity={0.75}
              strokeWidth={1}
              strokeDasharray="3,3"
            />
            <Circle
              cx={chartWidth - 4}
              cy={svgPaths.gustLimitY}
              r={3}
              fill="#FF453A"
            />

            {/* Subtle live "Now" indicator on Today */}
            {nowFrac != null && (
              <Line
                x1={svgPaths.toX(nowFrac)}
                y1={CHART_PAD_TOP}
                x2={svgPaths.toX(nowFrac)}
                y2={svgPaths.baseY}
                stroke="rgba(255,255,255,0.35)"
                strokeWidth={1}
                strokeDasharray="2,2"
              />
            )}

            {/* Active scrubbed playhead */}
            <Line
              x1={playheadX}
              y1={4}
              x2={playheadX}
              y2={svgPaths.baseY}
              stroke="#FFFFFF"
              strokeWidth={1.75}
            />
            <Circle
              cx={playheadX}
              cy={playheadGustY}
              r={4}
              fill="#FF9F0A"
              stroke="#FFFFFF"
              strokeWidth={1.5}
            />
            <Circle
              cx={playheadX}
              cy={playheadWindY}
              r={4.5}
              fill="#64D2FF"
              stroke="#FFFFFF"
              strokeWidth={1.5}
            />
          </Svg>

          {/* Tactile iOS slider rail */}
          <View style={styles.sliderWrap}>
            <View style={styles.sliderRail}>
              <View
                style={[
                  styles.sliderFill,
                  { width: `${progress * 100}%` },
                ]}
              />
            </View>
            <View
              style={[
                styles.sliderThumb,
                { left: `${progress * 100}%` },
              ]}
            />
          </View>

          {/* Time axis ticks */}
          <View style={styles.ticksRow}>
            <Text style={styles.tickText}>00</Text>
            <Text style={styles.tickText}>06</Text>
            <Text style={styles.tickText}>12</Text>
            <Text style={styles.tickText}>18</Text>
            <Text style={styles.tickText}>24</Text>
          </View>
        </View>
      </GestureDetector>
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
  nowcastPill: {
    backgroundColor: 'rgba(100, 210, 255, 0.2)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
  },
  nowcastPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64D2FF',
  },
  nowBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  nowBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  unitHint: {
    fontSize: 11,
    color: COLORS.tertiaryLabel,
  },
  readoutBlock: {
    gap: 8,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clockGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  clockText: {
    fontSize: 28,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  metricItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metricValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  metricSub: {
    fontSize: 11,
    fontWeight: '500',
    color: COLORS.secondaryLabel,
  },
  interactiveArea: {
    gap: 4,
  },
  sliderWrap: {
    height: 24,
    justifyContent: 'center',
    position: 'relative',
  },
  sliderRail: {
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    overflow: 'hidden',
  },
  sliderFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: 'rgba(100, 210, 255, 0.7)',
  },
  sliderThumb: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderRadius: 10,
    marginLeft: -10,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  ticksRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  tickText: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.tertiaryLabel,
    fontVariant: ['tabular-nums'],
  },
});
