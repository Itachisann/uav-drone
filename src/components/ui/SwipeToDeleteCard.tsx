import React, { useCallback, useMemo } from 'react';
import {
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';

interface SwipeToDeleteCardProps {
  children: React.ReactNode;
  onDelete: () => void;
  onPress?: () => void;
  marginBottom?: number;
}

const CIRCLE_SIZE = 46;
const LEADING_GAP = 12;
const SNAP_OPEN_X = -(CIRCLE_SIZE + LEADING_GAP);
const FULL_SWIPE_THRESHOLD = 132;

const SPRING_OPEN = { damping: 24, stiffness: 280, mass: 0.7 };
const SPRING_CLOSE = { damping: 26, stiffness: 300, mass: 0.7 };
const SPRING_PILL = { damping: 20, stiffness: 320, mass: 0.65 };

function triggerHaptic(kind: 'arm' | 'disarm') {
  if (kind === 'arm') {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } else {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }
}

/**
 * StudICI / Apple Mail–style progressive swipe-to-delete card:
 * - Partial left swipe reveals a circular red trash button (snaps open).
 * - Dragging past FULL_SWIPE_THRESHOLD fires medium haptic feedback and morphs
 *   the circular button into an elongated red pill; releasing collapses and deletes the card.
 */
export function SwipeToDeleteCard({
  children,
  onDelete,
  onPress,
  marginBottom = 10,
}: SwipeToDeleteCardProps) {
  const translateX = useSharedValue(0);
  const startX = useSharedValue(0);
  const measuredWidth = useSharedValue(340);
  const measuredHeight = useSharedValue(0);

  const isFullSwipeArmed = useSharedValue(false);
  const fullSwipeProgress = useSharedValue(0);

  const isCollapsing = useSharedValue(false);
  const rowHeight = useSharedValue(0);
  const rowMarginBottom = useSharedValue(marginBottom);
  const rowOpacity = useSharedValue(1);

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      if (isCollapsing.get()) return;
      const { width, height } = e.nativeEvent.layout;
      if (width > 0) measuredWidth.set(width);
      if (height > 0) {
        measuredHeight.set(height);
        rowHeight.set(height);
      }
    },
    [isCollapsing, measuredHeight, measuredWidth, rowHeight]
  );

  const runDeleteCallback = useCallback(() => {
    onDelete();
  }, [onDelete]);

  const runPressCallback = useCallback(() => {
    onPress?.();
  }, [onPress]);

  const collapseAndDelete = useCallback(() => {
    'worklet';
    if (isCollapsing.get()) return;
    isCollapsing.set(true);
    isFullSwipeArmed.set(false);

    if (measuredHeight.get() <= 0) {
      scheduleOnRN(runDeleteCallback);
      return;
    }

    translateX.set(
      withTiming(-measuredWidth.get() - 24, {
        duration: 180,
        easing: Easing.out(Easing.cubic),
      })
    );
    rowOpacity.set(
      withTiming(0, {
        duration: 180,
        easing: Easing.out(Easing.quad),
      })
    );
    rowMarginBottom.set(
      withTiming(0, {
        duration: 200,
        easing: Easing.out(Easing.cubic),
      })
    );
    rowHeight.set(
      withTiming(
        0,
        {
          duration: 200,
          easing: Easing.out(Easing.cubic),
        },
        (finished) => {
          if (finished) {
            scheduleOnRN(runDeleteCallback);
          }
        }
      )
    );
  }, [
    isCollapsing,
    isFullSwipeArmed,
    measuredHeight,
    measuredWidth,
    rowHeight,
    rowMarginBottom,
    rowOpacity,
    runDeleteCallback,
    translateX,
  ]);

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .activeOffsetX([-8, 8])
      .failOffsetY([-14, 14])
      .onStart(() => {
        'worklet';
        if (isCollapsing.get()) return;
        startX.set(translateX.get());
      })
      .onUpdate((e) => {
        'worklet';
        if (isCollapsing.get()) return;
        const raw = startX.get() + e.translationX;
        const next = raw > 0 ? raw * 0.14 : raw;
        translateX.set(next);

        const drag = Math.max(0, -next);
        const armedNow = drag >= FULL_SWIPE_THRESHOLD;
        if (armedNow && !isFullSwipeArmed.get()) {
          isFullSwipeArmed.set(true);
          fullSwipeProgress.set(withSpring(1, SPRING_PILL));
          scheduleOnRN(triggerHaptic, 'arm');
        } else if (!armedNow && isFullSwipeArmed.get()) {
          isFullSwipeArmed.set(false);
          fullSwipeProgress.set(withSpring(0, SPRING_PILL));
          scheduleOnRN(triggerHaptic, 'disarm');
        }
      })
      .onEnd((e) => {
        'worklet';
        if (isCollapsing.get()) return;
        const cur = translateX.get();
        const shouldDelete =
          isFullSwipeArmed.get() || (e.velocityX <= -750 && cur <= -64);

        if (shouldDelete) {
          collapseAndDelete();
          return;
        }

        if (cur <= SNAP_OPEN_X * 0.55 && e.velocityX <= 200) {
          translateX.set(withSpring(SNAP_OPEN_X, SPRING_OPEN));
        } else {
          translateX.set(withSpring(0, SPRING_CLOSE));
        }
      });

    const tap = Gesture.Tap()
      .maxDistance(8)
      .onEnd(() => {
        'worklet';
        if (isCollapsing.get()) return;
        if (Math.abs(translateX.get()) > 4) {
          translateX.set(withSpring(0, SPRING_CLOSE));
          return;
        }
        if (onPress) {
          scheduleOnRN(runPressCallback);
        }
      });

    return onPress ? Gesture.Exclusive(pan, tap) : pan;
  }, [
    collapseAndDelete,
    fullSwipeProgress,
    isCollapsing,
    isFullSwipeArmed,
    onPress,
    runPressCallback,
    startX,
    translateX,
  ]);

  const outerStyle = useAnimatedStyle(() => {
    if (!isCollapsing.get()) {
      return { marginBottom, opacity: 1 };
    }
    return {
      height: rowHeight.get(),
      marginBottom: rowMarginBottom.get(),
      opacity: rowOpacity.get(),
    };
  });

  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }],
  }));

  const pillStyle = useAnimatedStyle(() => {
    const drag = Math.max(0, -translateX.get());
    const progress = fullSwipeProgress.get();

    const revealOpacity = interpolate(
      drag,
      [0, 12, 34],
      [0, 0.5, 1],
      Extrapolation.CLAMP
    );
    const revealScale = interpolate(
      drag,
      [0, 26, Math.abs(SNAP_OPEN_X)],
      [0.45, 0.85, 1],
      Extrapolation.CLAMP
    );

    const expandedWidth = Math.max(CIRCLE_SIZE, drag - LEADING_GAP);
    const width = CIRCLE_SIZE + (expandedWidth - CIRCLE_SIZE) * progress;

    return {
      opacity: revealOpacity,
      width,
      transform: [{ scale: revealScale + progress * 0.04 }],
    };
  });

  const handleTrashPress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    collapseAndDelete();
  }, [collapseAndDelete]);

  return (
    <Animated.View style={[styles.outer, outerStyle]}>
      {/* Right-aligned circular-to-pill red delete action */}
      <View style={styles.actionLayer} pointerEvents="box-none">
        <Animated.View style={[styles.trashPill, pillStyle]}>
          <Pressable
            onPress={handleTrashPress}
            style={styles.trashHit}
            accessibilityRole="button"
            accessibilityLabel="Elimina località"
          >
            <SymbolView name="trash.fill" size={19} tintColor="#FFFFFF" />
          </Pressable>
        </Animated.View>
      </View>

      {/* Draggable foreground card */}
      <GestureDetector gesture={gesture}>
        <Animated.View onLayout={handleLayout} style={[styles.cardWrap, cardStyle]}>
          {children}
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  outer: {
    width: '100%',
    position: 'relative',
    justifyContent: 'center',
  },
  actionLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingRight: 2,
  },
  trashPill: {
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    backgroundColor: '#FF3B30',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  trashHit: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cardWrap: {
    width: '100%',
  },
});
