import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
  isLiquidGlassSupported,
  LiquidGlassView,
} from '@callstack/liquid-glass';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { RADIUS } from '@/theme';

const MAX_OFFSET_MIN = 60;
const STEP_MIN = 5;
const THUMB_SIZE = 22;
const THUMB_PAD = 14; // Keeps the thumb & touch target fully inside GestureDetector at 0m and +60m
const THUMB_GRAB_RADIUS = 34;
const INNER_TICKS = [0.25, 0.5, 0.75] as const;

interface MapWindTimeSliderProps {
  /** Forecast offset in minutes (0 = live now, 5..60 = future) */
  offsetMin: number;
  /** Anchor epoch ms for computing target clock readout */
  nowMs: number;
  /** Accent tint for active fill (matches current wind color) */
  accentColor: string;
  hapticsEnabled?: boolean;
  onChangeOffset: (nextMin: number) => void;
  onDraggingChange?: (dragging: boolean) => void;
}

/**
 * Refined 1-row iOS 26 Liquid Glass wind forecast time scrubber (Ora -> +60 min).
 * - Fixed-width left/right controls so the track never shifts while scrubbing.
 * - Padded touch region + generous grab radius so catching the thumb at 0m or +60m never misses.
 * - Local 5-min preview during drag with 15-min milestones + exact release commit for 120fps sliding.
 */
export const MapWindTimeSlider = React.memo(function MapWindTimeSlider({
  offsetMin,
  nowMs,
  accentColor,
  hapticsEnabled = true,
  onChangeOffset,
  onDraggingChange,
}: MapWindTimeSliderProps) {
  const [previewMin, setPreviewMin] = useState(offsetMin);
  const trackWidthSV = useSharedValue(180);
  const progressSV = useSharedValue(offsetMin / MAX_OFFSET_MIN);
  const draggingThumbSV = useSharedValue(false);
  const thumbScaleSV = useSharedValue(1);
  const startProgressSV = useSharedValue(0);
  const lastPreviewRef = useRef(offsetMin);
  const lastCommittedRef = useRef(offsetMin);

  useEffect(() => {
    lastCommittedRef.current = offsetMin;
    if (!draggingThumbSV.get()) {
      lastPreviewRef.current = offsetMin;
      setPreviewMin(offsetMin);
      progressSV.set(Math.max(0, Math.min(1, offsetMin / MAX_OFFSET_MIN)));
    }
  }, [offsetMin, progressSV, draggingThumbSV]);

  const handleDragPreview = useCallback(
    (nextMin: number) => {
      if (nextMin === lastPreviewRef.current) return;
      lastPreviewRef.current = nextMin;
      setPreviewMin(nextMin);
      if (nextMin % 15 === 0 && nextMin !== lastCommittedRef.current) {
        lastCommittedRef.current = nextMin;
        onChangeOffset(nextMin);
        if (hapticsEnabled) void Haptics.selectionAsync();
      }
    },
    [hapticsEnabled, onChangeOffset]
  );

  const handleDragEnd = useCallback(
    (finalMin: number) => {
      onDraggingChange?.(false);
      lastPreviewRef.current = finalMin;
      setPreviewMin(finalMin);
      if (finalMin !== lastCommittedRef.current) {
        lastCommittedRef.current = finalMin;
        onChangeOffset(finalMin);
        if (hapticsEnabled) void Haptics.selectionAsync();
      }
    },
    [hapticsEnabled, onChangeOffset, onDraggingChange]
  );

  const notifyDragStart = useCallback(() => {
    onDraggingChange?.(true);
    if (hapticsEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, [hapticsEnabled, onDraggingChange]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .hitSlop({ top: 12, bottom: 12, left: 10, right: 10 })
        .minDistance(1)
        .onBegin((e) => {
          'worklet';
          const usableW = Math.max(1, trackWidthSV.get());
          const thumbCenterX = THUMB_PAD + progressSV.get() * usableW;
          if (Math.abs(e.x - thumbCenterX) <= THUMB_GRAB_RADIUS) {
            draggingThumbSV.set(true);
            startProgressSV.set(progressSV.get());
            thumbScaleSV.set(withSpring(1.18, { damping: 16, stiffness: 320 }));
            scheduleOnRN(notifyDragStart);
          } else {
            draggingThumbSV.set(false);
          }
        })
        .onUpdate((e) => {
          'worklet';
          if (!draggingThumbSV.get()) return;
          const usableW = Math.max(1, trackWidthSV.get());
          const next = Math.max(
            0,
            Math.min(1, startProgressSV.get() + e.translationX / usableW)
          );
          progressSV.set(next);
          const snapped =
            Math.round((next * MAX_OFFSET_MIN) / STEP_MIN) * STEP_MIN;
          scheduleOnRN(handleDragPreview, snapped);
        })
        .onFinalize(() => {
          'worklet';
          thumbScaleSV.set(withSpring(1, { damping: 18, stiffness: 280 }));
          if (!draggingThumbSV.get()) return;
          draggingThumbSV.set(false);
          const snapped =
            Math.round((progressSV.get() * MAX_OFFSET_MIN) / STEP_MIN) *
            STEP_MIN;
          progressSV.set(snapped / MAX_OFFSET_MIN);
          scheduleOnRN(handleDragEnd, snapped);
        }),
    [
      trackWidthSV,
      progressSV,
      draggingThumbSV,
      thumbScaleSV,
      startProgressSV,
      notifyDragStart,
      handleDragPreview,
      handleDragEnd,
    ]
  );

  const fillStyle = useAnimatedStyle(() => ({
    width: progressSV.get() * trackWidthSV.get(),
  }));

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX:
          THUMB_PAD + progressSV.get() * trackWidthSV.get() - THUMB_SIZE / 2,
      },
      { scale: thumbScaleSV.get() },
    ],
  }));

  const targetTimeLabel = useMemo(() => {
    const d = new Date(nowMs + previewMin * 60_000);
    return d.toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [nowMs, previewMin]);

  const isLive = previewMin === 0;
  const activeTint = isLive ? '#30D158' : accentColor;

  const content = (
    <View style={styles.innerRow}>
      {/* Left: Live "Ora" pill / quick reset button */}
      <Pressable
        onPress={() => {
          if (previewMin === 0 && offsetMin === 0) return;
          progressSV.set(0);
          handleDragEnd(0);
        }}
        hitSlop={8}
        style={[
          styles.livePill,
          isLive ? styles.livePillActive : styles.livePillReset,
        ]}
        accessibilityLabel="Torna al vento in tempo reale"
      >
        {isLive ? (
          <View style={styles.liveDot} />
        ) : (
          <SymbolView
            name="arrow.counterclockwise"
            size={10}
            weight="bold"
            tintColor="#64D2FF"
          />
        )}
        <Text
          style={[
            styles.livePillText,
            !isLive && styles.livePillTextReset,
          ]}
        >
          Ora
        </Text>
      </Pressable>

      {/* Center: Padded thumb-only 0..60m scrubber */}
      <GestureDetector gesture={panGesture}>
        <View
          style={styles.trackTouchArea}
          onLayout={(e) => {
            const innerW = e.nativeEvent.layout.width - THUMB_PAD * 2;
            if (innerW > 20) trackWidthSV.set(innerW);
          }}
        >
          <View style={styles.trackRail}>
            <Animated.View
              style={[
                styles.trackFill,
                { backgroundColor: activeTint },
                fillStyle,
              ]}
            />
            {/* Subtle internal 15 / 30 / 45 min tick notches */}
            {INNER_TICKS.map((ratio) => {
              const tickMin = ratio * MAX_OFFSET_MIN;
              const passed = previewMin >= tickMin && !isLive;
              return (
                <View
                  key={ratio}
                  pointerEvents="none"
                  style={[
                    styles.tickNotch,
                    { left: `${ratio * 100}%` },
                    passed && styles.tickNotchActive,
                  ]}
                />
              );
            })}
          </View>

          <Animated.View style={[styles.thumb, thumbStyle]} pointerEvents="none">
            <View
              style={[styles.thumbCore, { backgroundColor: activeTint }]}
            />
          </Animated.View>
        </View>
      </GestureDetector>

      {/* Right: Fixed-width stacked time readout (zero track shift while dragging) */}
      <View style={styles.readoutCol}>
        <Text
          style={[
            styles.readoutPrimary,
            !isLive && { color: accentColor },
          ]}
          numberOfLines={1}
        >
          {isLive ? targetTimeLabel : `+${previewMin}m`}
        </Text>
        <Text
          style={[
            styles.readoutSecondary,
            isLive && styles.readoutSecondaryLive,
          ]}
          numberOfLines={1}
        >
          {isLive ? 'LIVE' : targetTimeLabel}
        </Text>
      </View>
    </View>
  );

  if (isLiquidGlassSupported) {
    return (
      <LiquidGlassView
        effect="regular"
        colorScheme="dark"
        style={styles.glassPill}
      >
        {content}
      </LiquidGlassView>
    );
  }

  return <View style={[styles.glassPill, styles.fallbackPill]}>{content}</View>;
});

const styles = StyleSheet.create({
  glassPill: {
    borderRadius: 22,
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  fallbackPill: {
    backgroundColor: 'rgba(14, 21, 34, 0.88)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  innerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  livePill: {
    width: 52,
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: RADIUS.pill,
  },
  livePillActive: {
    backgroundColor: 'rgba(48, 209, 88, 0.16)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(48, 209, 88, 0.36)',
  },
  livePillReset: {
    backgroundColor: 'rgba(100, 210, 255, 0.16)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(100, 210, 255, 0.36)',
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#30D158',
  },
  livePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#EAF3FF',
    letterSpacing: 0.2,
  },
  livePillTextReset: {
    color: '#64D2FF',
  },
  trackTouchArea: {
    flex: 1,
    height: 36,
    paddingHorizontal: THUMB_PAD,
    justifyContent: 'center',
  },
  trackRail: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
    justifyContent: 'center',
  },
  trackFill: {
    height: 6,
    borderRadius: 3,
  },
  tickNotch: {
    position: 'absolute',
    width: 2,
    height: 6,
    marginLeft: -1,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  tickNotchActive: {
    backgroundColor: 'rgba(10, 15, 26, 0.35)',
  },
  thumb: {
    position: 'absolute',
    left: 0,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.38,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
  },
  thumbCore: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  readoutCol: {
    width: 50,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  readoutPrimary: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    lineHeight: 15,
  },
  readoutSecondary: {
    fontSize: 9.5,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.68)',
    fontVariant: ['tabular-nums'],
    lineHeight: 12,
    letterSpacing: 0.3,
  },
  readoutSecondaryLive: {
    color: '#30D158',
    letterSpacing: 0.7,
  },
});
