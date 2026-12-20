import React from 'react';
import { StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';
import { NativeSegmentedControl } from '@/components/ui/NativeSegmentedControl';
import { ALTITUDES, type AltitudeAGL } from '@/domain';

interface AnimatedAltitudeControlProps {
  value: AltitudeAGL;
  onChange: (altitude: AltitudeAGL) => void;
  hapticsEnabled?: boolean;
}

const LABELS = ALTITUDES.map((a) => `${a} m`);

/**
 * Native Apple UISegmentedControl for selecting flight altitude AGL (10/80/120/180 m).
 */
export function AnimatedAltitudeControl({
  value,
  onChange,
  hapticsEnabled = true,
}: AnimatedAltitudeControlProps) {
  const selectedIndex = Math.max(0, ALTITUDES.indexOf(value));

  return (
    <NativeSegmentedControl
      values={LABELS}
      selectedIndex={selectedIndex}
      appearance="dark"
      style={styles.control}
      fontStyle={styles.font}
      activeFontStyle={styles.activeFont}
      onChange={(event) => {
        const idx = event.nativeEvent.selectedSegmentIndex;
        const next = ALTITUDES[idx];
        if (next != null && next !== value) {
          onChange(next);
          if (hapticsEnabled) void Haptics.selectionAsync();
        }
      }}
    />
  );
}

const styles = StyleSheet.create({
  control: {
    height: 36,
  },
  font: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.82)',
  },
  activeFont: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
