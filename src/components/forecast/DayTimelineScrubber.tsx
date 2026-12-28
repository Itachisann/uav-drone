import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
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
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import { LiquidGlassButton } from '@/components/ui/LiquidGlassButton';
import {
  atmosphereAtAltitude,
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
  GO: 'CONSIGLIATO',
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
  onScrubbingChange?: (isScrubbing: boolean) => void;
  onScrubEpochMs?: (epochMs: number) => void;
  onChangeEpochMs: (epochMs: number) => void;
  onResetToNow?: () => void;
}

const CHART_HEIGHT = 112;
const CHART_PAD_TOP = 12;
const CHART_PAD_BOTTOM = 8;
const MINUTES_IN_DAY = 1439; // 00:00 .. 23:59
const CURVE_STEPS = 96; // every 15 minutes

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

interface DayCurveSvgProps {
  width: number;
  windLine: string;
  windArea: string;
  gustLine: string;
  gustArea: string;
  windLimitY: number;
  gustLimitY: number;
  baseY: number;
  usableH: number;
  nowX: number | null;
  rainBars: readonly { x: number; h: number }[];
}

/**
 * Memoized static 24h SVG chart — NEVER re-renders while scrubbing!
 */
const DayCurveSvg = React.memo(function DayCurveSvg({
  width,
  windLine,
  windArea,
  gustLine,
  gustArea,
  windLimitY,
  gustLimitY,
  baseY,
  nowX,
  rainBars,
}: DayCurveSvgProps) {
  const barW = Math.max(2, width / CURVE_STEPS);
  return (
    <Svg width={width} height={CHART_HEIGHT}>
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

      {[0.25, 0.5, 0.75].map((f) => (
        <Line
          key={f}
          x1={f * width}
          y1={CHART_PAD_TOP}
          x2={f * width}
          y2={baseY}
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={1}
        />
      ))}

      {rainBars.map((b, idx) => (
        <Rect
          key={idx}
          x={b.x - barW / 2}
          y={baseY - b.h}
          width={barW}
          height={b.h}
          rx={1}
          fill="rgba(100, 210, 255, 0.42)"
        />
      ))}

      <Path d={gustArea} fill="url(#gustGrad)" />
      <Path d={windArea} fill="url(#windGrad)" />
      <Path
        d={gustLine}
        fill="none"
        stroke="rgba(255, 159, 10, 0.78)"
        strokeWidth={1.5}
        strokeDasharray="4,3"
      />
      <Path d={windLine} fill="none" stroke="#64D2FF" strokeWidth={2} />

      {/* Yellow wind-limit line + detached dot */}
      <Line
        x1={0}
        y1={windLimitY}
        x2={width - 9}
        y2={windLimitY}
        stroke="#FFD60A"
        strokeOpacity={0.65}
        strokeWidth={1}
        strokeDasharray="3,3"
      />
      <Circle cx={width - 3} cy={windLimitY} r={2.2} fill="#FFD60A" />

      {/* Red gust-limit line + detached dot */}
      <Line
        x1={0}
        y1={gustLimitY}
        x2={width - 9}
        y2={gustLimitY}
        stroke="#FF453A"
        strokeOpacity={0.75}
        strokeWidth={1}
        strokeDasharray="3,3"
      />
      <Circle cx={width - 3} cy={gustLimitY} r={2.2} fill="#FF453A" />

      {nowX != null && (
        <Line
          x1={nowX}
          y1={CHART_PAD_TOP}
          x2={nowX}
          y2={baseY}
          stroke="rgba(255,255,255,0.35)"
          strokeWidth={1}
          strokeDasharray="2,2"
        />
      )}
    </Svg>
  );
});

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
  onScrubbingChange,
  onScrubEpochMs,
  onChangeEpochMs,
  onResetToNow,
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

  const externalMinute = Math.round(
    (Math.max(dayStartMs, Math.min(dayEndMs, selectedEpochMs)) - dayStartMs) / 60_000
  );

  // Local minute updates ONLY this card's lightweight readout while dragging
  const [localMinute, setLocalMinute] = useState(externalMinute);
  const [prevExternal, setPrevExternal] = useState({
    date: selectedDate,
    min: externalMinute,
  });
  if (
    prevExternal.date !== selectedDate ||
    prevExternal.min !== externalMinute
  ) {
    setPrevExternal({ date: selectedDate, min: externalMinute });
    setLocalMinute(externalMinute);
  }

  // UI-thread shared values for 120fps zero-lag thumb + playhead tracking
  const widthSV = useSharedValue(chartWidth);
  const progressSV = useSharedValue(externalMinute / MINUTES_IN_DAY);
  const lastMinuteSV = useSharedValue(externalMinute);
  const isScrubbingSV = useSharedValue(false);

  useEffect(() => {
    widthSV.set(chartWidth);
  }, [chartWidth, widthSV]);

  useEffect(() => {
    if (!isScrubbingSV.get()) {
      progressSV.set(externalMinute / MINUTES_IN_DAY);
      lastMinuteSV.set(externalMinute);
    }
  }, [externalMinute, progressSV, lastMinuteSV, isScrubbingSV]);

  // Sample 24h curve once per day/altitude
  const curve = useMemo(() => {
    const samples: {
      frac: number;
      windKmh: number;
      gustKmh: number;
      rainMm: number;
    }[] = [];

    let peak = Math.max(limits.maxGustKmh * 1.25, 35);

    for (let i = 0; i <= CURVE_STEPS; i++) {
      const frac = i / CURVE_STEPS;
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

  // Precompute SVG strings + UI-thread Y lookup arrays
  const svgData = useMemo(() => {
    const w = Math.max(120, chartWidth);
    const usableH = CHART_HEIGHT - CHART_PAD_TOP - CHART_PAD_BOTTOM;
    const baseY = CHART_PAD_TOP + usableH;
    const toX = (frac: number) => frac * w;
    const toY = (kmh: number) =>
      CHART_PAD_TOP + usableH * (1 - Math.min(1, Math.max(0, kmh / curve.maxKmh)));

    let windLine = '';
    let gustLine = '';
    const windYs: number[] = [];
    const gustYs: number[] = [];
    const rainBars: { x: number; h: number }[] = [];

    for (let i = 0; i < curve.samples.length; i++) {
      const s = curve.samples[i];
      const x = toX(s.frac);
      const wy = toY(s.windKmh);
      const gy = toY(s.gustKmh);
      windYs.push(wy);
      gustYs.push(gy);

      if (s.rainMm > 0.05) {
        rainBars.push({
          x,
          h: Math.min(usableH * 0.45, Math.max(4, s.rainMm * 8)),
        });
      }

      if (i === 0) {
        windLine = `M ${x.toFixed(1)} ${wy.toFixed(1)}`;
        gustLine = `M ${x.toFixed(1)} ${gy.toFixed(1)}`;
      } else {
        windLine += ` L ${x.toFixed(1)} ${wy.toFixed(1)}`;
        gustLine += ` L ${x.toFixed(1)} ${gy.toFixed(1)}`;
      }
    }

    return {
      windLine,
      windArea: `${windLine} L ${w.toFixed(1)} ${baseY.toFixed(1)} L 0 ${baseY.toFixed(1)} Z`,
      gustLine,
      gustArea: `${gustLine} L ${w.toFixed(1)} ${baseY.toFixed(1)} L 0 ${baseY.toFixed(1)} Z`,
      windLimitY: toY(limits.maxWindKmh),
      gustLimitY: toY(limits.maxGustKmh),
      baseY,
      usableH,
      windYs,
      gustYs,
      rainBars,
    };
  }, [chartWidth, curve, limits.maxWindKmh, limits.maxGustKmh]);

  const windYsSV = useSharedValue<number[]>(svgData.windYs);
  const gustYsSV = useSharedValue<number[]>(svgData.gustYs);
  useEffect(() => {
    windYsSV.set(svgData.windYs);
    gustYsSV.set(svgData.gustYs);
  }, [svgData.windYs, svgData.gustYs, windYsSV, gustYsSV]);

  const nowMsSV = useSharedValue(nowMs);
  useEffect(() => {
    nowMsSV.set(nowMs);
  }, [nowMs, nowMsSV]);

  const handleScrubStart = useCallback(() => {
    onScrubbingChange?.(true);
  }, [onScrubbingChange]);

  const handleMinuteTick = useCallback(
    (min: number, fireHaptic: boolean, emitLive: boolean) => {
      setLocalMinute(min);
      if (emitLive && onScrubEpochMs) {
        onScrubEpochMs(dayStartMs + min * 60_000);
      }
      if (hapticsEnabled && fireHaptic) {
        void Haptics.selectionAsync();
      }
    },
    [dayStartMs, hapticsEnabled, onScrubEpochMs]
  );

  const handleScrubEnd = useCallback(
    (min: number, latestNowMs: number) => {
      onScrubbingChange?.(false);
      setLocalMinute(min);
      const nextMs = dayStartMs + min * 60_000;
      if (isToday && onResetToNow && Math.abs(nextMs - latestNowMs) < 90_000) {
        onResetToNow();
      } else {
        onChangeEpochMs(nextMs);
      }
    },
    [dayStartMs, isToday, onScrubbingChange, onChangeEpochMs, onResetToNow]
  );

  useEffect(() => {
    return () => {
      onScrubbingChange?.(false);
    };
  }, [onScrubbingChange]);

  const grabOffsetSV = useSharedValue(0);
  const thumbScaleSV = useSharedValue(1);

  // Stable UI-thread pan gesture attached to the stationary full-width rail:
  // none of its dependencies change during scrubbing, and vertical drift never cancels it.
  const sliderPanGesture = useMemo(() => {
    return Gesture.Pan()
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .hitSlop({ top: 14, bottom: 14, left: 10, right: 10 })
      .onBegin((e) => {
        'worklet';
        isScrubbingSV.set(true);
        thumbScaleSV.set(withSpring(1.18, { damping: 16, stiffness: 320 }));
        scheduleOnRN(handleScrubStart);

        const w = Math.max(1, widthSV.get());
        const thumbX = progressSV.get() * w;
        const delta = thumbX - e.x;
        if (Math.abs(delta) <= 24) {
          // Grabbed near the thumb: preserve finger offset so it doesn't jump
          grabOffsetSV.set(delta);
        } else {
          // Tapped elsewhere on the rail: jump immediately to finger position and keep dragging
          grabOffsetSV.set(0);
          const frac = Math.max(0, Math.min(1, e.x / w));
          progressSV.set(frac);
          const min = Math.round(frac * MINUTES_IN_DAY);
          if (min !== lastMinuteSV.get()) {
            lastMinuteSV.set(min);
            scheduleOnRN(handleMinuteTick, min, true, true);
          }
        }
      })
      .onUpdate((e) => {
        'worklet';
        const w = Math.max(1, widthSV.get());
        const frac = Math.max(
          0,
          Math.min(1, (e.x + grabOffsetSV.get()) / w)
        );
        progressSV.set(frac);
        const min = Math.round(frac * MINUTES_IN_DAY);
        const prev = lastMinuteSV.get();
        if (min !== prev) {
          const prevQ = Math.floor(prev / 15);
          const nextQ = Math.floor(min / 15);
          lastMinuteSV.set(min);
          scheduleOnRN(
            handleMinuteTick,
            min,
            prevQ !== nextQ,
            prevQ !== nextQ
          );
        }
      })
      .onFinalize(() => {
        'worklet';
        isScrubbingSV.set(false);
        grabOffsetSV.set(0);
        thumbScaleSV.set(withSpring(1, { damping: 18, stiffness: 280 }));
        scheduleOnRN(handleScrubEnd, lastMinuteSV.get(), nowMsSV.get());
      });
  }, [
    isScrubbingSV,
    grabOffsetSV,
    thumbScaleSV,
    widthSV,
    progressSV,
    lastMinuteSV,
    nowMsSV,
    handleScrubStart,
    handleMinuteTick,
    handleScrubEnd,
  ]);

  // 120fps UI-thread animated styles
  const playheadStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: progressSV.value * widthSV.value }],
  }));

  const windDotStyle = useAnimatedStyle(() => {
    const ys = windYsSV.value;
    const len = ys.length;
    if (len < 2) return { opacity: 0 };
    const idxF = progressSV.value * (len - 1);
    const i0 = Math.min(len - 2, Math.max(0, Math.floor(idxF)));
    const t = idxF - i0;
    const y = ys[i0] + (ys[i0 + 1] - ys[i0]) * t;
    return {
      opacity: 1,
      transform: [
        { translateX: progressSV.value * widthSV.value - 4.5 },
        { translateY: y - 4.5 },
      ],
    };
  });

  const gustDotStyle = useAnimatedStyle(() => {
    const ys = gustYsSV.value;
    const len = ys.length;
    if (len < 2) return { opacity: 0 };
    const idxF = progressSV.value * (len - 1);
    const i0 = Math.min(len - 2, Math.max(0, Math.floor(idxF)));
    const t = idxF - i0;
    const y = ys[i0] + (ys[i0 + 1] - ys[i0]) * t;
    return {
      opacity: 1,
      transform: [
        { translateX: progressSV.value * widthSV.value - 4 },
        { translateY: y - 4 },
      ],
    };
  });

  const sliderFillStyle = useAnimatedStyle(() => ({
    width: progressSV.value * widthSV.value,
  }));

  const sliderThumbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: progressSV.value * widthSV.value - 18 },
      { scale: thumbScaleSV.value },
    ],
  }));

  // Live readout computed for localMinute
  const displayEpochMs = dayStartMs + localMinute * 60_000;
  const moment = useMemo(
    () => interpolateAtEpoch(displayEpochMs, hourly, minutely15, sun),
    [displayEpochMs, hourly, minutely15, sun]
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
  const atmoAtAlt = atmosphereAtAltitude(
    pt.temperatureC,
    pt.dewPointC,
    pt.relativeHumidityPct,
    altitude
  );
  const tempDisp =
    atmoAtAlt.tempAtAltC != null ? `${Math.round(atmoAtAlt.tempAtAltC)}°` : '—';
  const icon = wmoToSymbolAndColor(pt.weatherCode, pt.isDay);
  const status = verdict?.status ?? 'GO';
  const statusColors = STATUS_COLORS[status];

  const showNowButton = isToday && Math.abs(displayEpochMs - nowMs) > 2 * 60_000;
  const nowX = isToday
    ? Math.max(0, Math.min(1, (nowMs - dayStartMs) / (MINUTES_IN_DAY * 60_000))) *
      chartWidth
    : null;

  return (
    <GlassCard contentStyle={styles.card}>
      {/* Top header */}
      <View style={styles.sectionHeader}>
        <View style={styles.sectionHeaderLeft}>
          <SymbolView
            name="clock.arrow.circlepath"
            size={13}
            tintColor={COLORS.secondaryLabel}
          />
          <Text style={styles.sectionTitle}>
            {formatDayTitle(selectedDate, nowMs)} · {windUnitLabel(windUnit)}
          </Text>
        </View>

        {showNowButton && (
          <LiquidGlassButton
            onPress={() => {
              const nowMin = Math.round(
                (Math.max(dayStartMs, Math.min(dayEndMs, nowMs)) - dayStartMs) / 60_000
              );
              progressSV.set(nowMin / MINUTES_IN_DAY);
              lastMinuteSV.set(nowMin);
              setLocalMinute(nowMin);
              if (onResetToNow) {
                onResetToNow();
              } else {
                onChangeEpochMs(nowMs);
              }
              if (hapticsEnabled) void Haptics.selectionAsync();
            }}
            variant="subtle"
            borderRadius={999}
            contentStyle={styles.nowBtn}
          >
            <Text style={styles.nowBtnText}>Adesso</Text>
          </LiquidGlassButton>
        )}
      </View>

      {/* Live scrubbed readout */}
      <Animated.View
        key={selectedDate}
        entering={FadeIn.duration(180)}
        style={styles.readoutBlock}
      >
        <View style={styles.heroRow}>
          <View style={styles.clockGroup}>
            <Text style={styles.clockText}>{formatHHMM(displayEpochMs)}</Text>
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
            <Text style={styles.metricSub}>
              {degreesToCompass(wind?.directionDeg ?? null)}
            </Text>
          </View>

          <View style={styles.metricItem}>
            <SymbolView name="tornado" size={12} tintColor="#FF9F0A" />
            <Text style={styles.metricValue}>{gustDisp}</Text>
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
            <SymbolView
              name="thermometer.medium"
              size={12}
              tintColor={COLORS.secondaryLabel}
            />
            <Text style={styles.metricValue}>{tempDisp}</Text>
          </View>
        </View>
      </Animated.View>

      {/* 24h Curve + Thumb-Only 120fps UI-Thread Slider */}
      <View
        style={styles.interactiveArea}
        onLayout={(e) => {
          const w = Math.floor(e.nativeEvent.layout.width);
          if (w > 40 && Math.abs(w - chartWidth) > 1) setChartWidth(w);
        }}
      >
        <View style={styles.chartBox}>
          <DayCurveSvg
            width={chartWidth}
            windLine={svgData.windLine}
            windArea={svgData.windArea}
            gustLine={svgData.gustLine}
            gustArea={svgData.gustArea}
            windLimitY={svgData.windLimitY}
            gustLimitY={svgData.gustLimitY}
            baseY={svgData.baseY}
            usableH={svgData.usableH}
            nowX={nowX}
            rainBars={svgData.rainBars}
          />

          {/* 120fps UI-thread playhead + dots */}
          <Animated.View
            pointerEvents="none"
            style={[styles.playheadLine, playheadStyle]}
          />
          <Animated.View
            pointerEvents="none"
            style={[styles.gustDot, gustDotStyle]}
          />
          <Animated.View
            pointerEvents="none"
            style={[styles.windDot, windDotStyle]}
          />
        </View>

        {/* 120fps UI-thread full-rail continuous slider */}
        <GestureDetector gesture={sliderPanGesture}>
          <View collapsable={false} style={styles.sliderWrap}>
            <View pointerEvents="none" style={styles.sliderRail}>
              <Animated.View style={[styles.sliderFill, sliderFillStyle]} />
            </View>
            <Animated.View
              pointerEvents="none"
              style={[styles.sliderThumbHitArea, sliderThumbStyle]}
            >
              <View style={styles.sliderThumb} />
            </Animated.View>
          </View>
        </GestureDetector>

        <View style={styles.ticksRow}>
          <Text style={styles.tickText}>00</Text>
          <Text style={styles.tickText}>06</Text>
          <Text style={styles.tickText}>12</Text>
          <Text style={styles.tickText}>18</Text>
          <Text style={styles.tickText}>24</Text>
        </View>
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
  nowBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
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
  chartBox: {
    height: CHART_HEIGHT,
    position: 'relative',
  },
  playheadLine: {
    position: 'absolute',
    left: -0.85,
    top: 4,
    bottom: CHART_PAD_BOTTOM,
    width: 1.7,
    backgroundColor: '#FFFFFF',
    borderRadius: 1,
  },
  windDot: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#64D2FF',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  gustDot: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FF9F0A',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  sliderWrap: {
    height: 36,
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
    backgroundColor: 'rgba(100, 210, 255, 0.72)',
  },
  sliderThumbHitArea: {
    position: 'absolute',
    left: 0,
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sliderThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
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
