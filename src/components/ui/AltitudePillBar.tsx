import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { ALTITUDES, type AltitudeAGL } from '@/domain';
import { RADIUS, SPACING } from '@/theme';

interface AltitudePillBarProps {
  value: AltitudeAGL;
  onChange: (altitude: AltitudeAGL) => void;
  hapticsEnabled?: boolean;
}

export function AltitudePillBar({
  value,
  onChange,
  hapticsEnabled = true,
}: AltitudePillBarProps) {
  return (
    <View style={styles.track}>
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
            style={[styles.pill, selected && styles.pillSelected]}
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
    backgroundColor: 'rgba(15, 23, 38, 0.32)',
    borderRadius: RADIUS.pill,
    padding: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    gap: 2,
  },
  pill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  pillSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.72)',
    fontVariant: ['tabular-nums'],
    paddingHorizontal: SPACING.xs,
  },
  labelSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});
