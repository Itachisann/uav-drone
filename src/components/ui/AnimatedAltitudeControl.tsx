import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { ALTITUDES, type AltitudeAGL } from '@/domain';
import { RADIUS } from '@/theme';

interface AnimatedAltitudeControlProps {
  value: AltitudeAGL;
  onChange: (altitude: AltitudeAGL) => void;
  hapticsEnabled?: boolean;
}

const PAD = 3;

/**
 * Rounded iOS-style segmented control with a smooth Reanimated spring sliding thumb.
 */
export function AnimatedAltitudeControl({
  value,
  onChange,
  hapticsEnabled = true,
}: AnimatedAltitudeControlProps) {
  const [trackWidth, setTrackWidth] = useState(0);
  const selectedIndex = Math.max(0, ALTITUDES.indexOf(value));
  const translateX = useSharedValue(0);
  const initialized = React.useRef(false);

  const segmentWidth =
    trackWidth > 0 ? (trackWidth - PAD * 2) / ALTITUDES.length : 0;

  useEffect(() => {
    if (segmentWidth <= 0) return;
    const target = selectedIndex * segmentWidth;
    if (!initialized.current) {
      initialized.current = true;
      translateX.value = target;
      return;
    }
    translateX.value = withSpring(target, {
      damping: 20,
      stiffness: 240,
      mass: 0.7,
    });
  }, [selectedIndex, segmentWidth, translateX]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const handleLayout = (e: LayoutChangeEvent) => {
    setTrackWidth(e.nativeEvent.layout.width);
  };

  return (
    <View style={styles.track} onLayout={handleLayout}>
      {segmentWidth > 0 && (
        <Animated.View
          style={[
            styles.thumb,
            { width: segmentWidth },
            thumbStyle,
          ]}
        />
      )}

      {ALTITUDES.map((alt) => {
        const selected = alt === value;
        return (
          <Pressable
            key={alt}
            onPress={() => {
              if (alt !== value) {
                onChange(alt);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }
            }}
            style={styles.segment}
          >
            <Text style={[styles.label, selected && styles.labelSelected]}>
              {alt} m
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 24, 39, 0.56)',
    borderRadius: RADIUS.pill,
    padding: PAD,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    position: 'relative',
  },
  thumb: {
    position: 'absolute',
    left: PAD,
    top: PAD,
    bottom: PAD,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.34)',
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    zIndex: 1,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.72)',
    fontVariant: ['tabular-nums'],
  },
  labelSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});
