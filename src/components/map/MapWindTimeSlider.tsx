import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
  isLiquidGlassSupported,
  LiquidGlassView,
} from '@callstack/liquid-glass';
import * as Haptics from 'expo-haptics';
import { RADIUS } from '@/theme';

const MAX_OFFSET_MIN = 60;
const STEP_MIN = 5;
const THUMB_SIZE = 20;
const THUMB_GRAB_RADIUS = 26;
const TICK_MARKS = [0, 15, 30, 45, 60] as const;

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
 * Compact 1-row Liquid Glass wind forecast time scrubber (Ora -> +60 min).
 * Moves strictly when dragging the circular thumb; tap "Ora" to snap back to live.
 * Keeps 5-min preview local during drag and commits heavy map updates on 15-min ticks
 * and on finger release for zero-jank 120fps sliding.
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
      // Commit to heavy map tree only on 15-minute milestones while dragging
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
  }, [onDraggingChange]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-3, 3])
        .onBegin((e) => {
          'worklet';
          const w = Math.max(1, trackWidthSV.get());
          const thumbX = progressSV.get() * w;
          if (Math.abs(e.x - thumbX) <= THUMB_GRAB_RADIUS) {
            draggingThumbSV.set(true);
            startProgressSV.set(progressSV.get());
            scheduleOnRN(notifyDragStart);
          } else {
            draggingThumbSV.set(false);
          }
        })
        .onUpdate((e) => {
          'worklet';
          if (!draggingThumbSV.get()) return;
          const w = Math.max(1, trackWidthSV.get());
          const next = Math.max(
            0,
            Math.min(1, startProgressSV.get() + e.translationX / w)
          );
          progressSV.set(next);
          const snapped =
            Math.round((next * MAX_OFFSET_MIN) / STEP_MIN) * STEP_MIN;
          scheduleOnRN(handleDragPreview, snapped);
        })
        .onFinalize(() => {
          'worklet';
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
      { translateX: progressSV.get() * trackWidthSV.get() - THUMB_SIZE / 2 },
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

  const content = (
    <View style={styles.innerRow}>
      {/* Left: Live "Ora" indicator / quick reset button */}
      <Pressable
        onPress={() => {
          if (previewMin === 0 && offsetMin === 0) return;
          progressSV.set(0);
          handleDragEnd(0);
        }}
        hitSlop={6}
        style={[styles.livePill, isLive ? styles.livePillActive : styles.livePillReset]}
        accessibilityLabel="Torna al vento in tempo reale"
      >
        <View
          style={[
            styles.liveDot,
            { backgroundColor: isLive ? '#30D158' : '#64D2FF' },
          ]}
        />
        <Text
          style={[
            styles.livePillText,
            !isLive && styles.livePillTextReset,
          ]}
        >
          Ora
        </Text>
      </Pressable>

      {/* Center: Draggable thumb-only 0..60m scrubber */}
      <GestureDetector gesture={panGesture}>
        <View
          style={styles.trackTouchArea}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w > 20) trackWidthSV.set(w);
          }}
        >
          <View style={styles.trackBg}>
            <Animated.View
              style={[
                styles.trackFill,
                { backgroundColor: isLive ? '#64D2FF' : accentColor },
                fillStyle,
              ]}
            />
          </View>
          {/* Quarter-hour tick marks (0, 15, 30, 45, 60 min) */}
          <View style={styles.ticksRow} pointerEvents="none">
            {TICK_MARKS.map((m) => (
              <View
                key={m}
                style={[
                  styles.tickDot,
                  previewMin >= m && previewMin > 0 && styles.tickDotActive,
                ]}
              />
            ))}
          </View>
          <Animated.View style={[styles.thumb, thumbStyle]} pointerEvents="none">
            <View
              style={[
                styles.thumbCore,
                { backgroundColor: isLive ? '#30D158' : accentColor },
              ]}
            />
          </Animated.View>
        </View>
      </GestureDetector>

      {/* Right: Target time & offset readout */}
      <View style={styles.readoutCol}>
        <Text
          style={[
            styles.readoutText,
            !isLive && styles.readoutTextFuture,
          ]}
          numberOfLines={1}
        >
          {isLive ? targetTimeLabel : `+${previewMin}m · ${targetTimeLabel}`}
        </Text>
      </View>
    </View>
  );

  if (isLiquidGlassSupported) {
    return (
      <LiquidGlassView
        effect="regular"
        colorScheme="dark"
        interactive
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
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  fallbackPill: {
    backgroundColor: 'rgba(14, 21, 34, 0.86)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  innerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  livePillActive: {
    backgroundColor: 'rgba(48, 209, 88, 0.16)',
  },
  livePillReset: {
    backgroundColor: 'rgba(100, 210, 255, 0.18)',
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  livePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#EAF3FF',
  },
  livePillTextReset: {
    color: '#64D2FF',
  },
  trackTouchArea: {
    flex: 1,
    height: 28,
    justifyContent: 'center',
  },
  trackBg: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    overflow: 'hidden',
  },
  trackFill: {
    height: 4,
    borderRadius: 2,
  },
  ticksRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tickDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
  },
  tickDotActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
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
    shadowOpacity: 0.35,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  thumbCore: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  readoutCol: {
    minWidth: 52,
    alignItems: 'flex-end',
  },
  readoutText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.84)',
    fontVariant: ['tabular-nums'],
  },
  readoutTextFuture: {
    color: '#64D2FF',
  },
});
