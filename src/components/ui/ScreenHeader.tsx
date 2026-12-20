import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS, SPACING } from '@/theme';

interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  onSky?: boolean;
}

export function ScreenHeader({ title, subtitle, onSky = false }: ScreenHeaderProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.wrap, { paddingTop: insets.top + SPACING.sm }]}>
      <Text style={[styles.title, onSky && styles.titleOnSky]}>{title}</Text>
      {subtitle && (
        <Text style={[styles.subtitle, onSky && styles.subtitleOnSky]}>
          {subtitle}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingBottom: SPACING.xs,
    gap: 2,
  },
  title: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.5,
    color: COLORS.label,
  },
  titleOnSky: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.28)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  subtitle: {
    fontSize: 13,
    color: COLORS.secondaryLabel,
  },
  subtitleOnSky: {
    color: 'rgba(255,255,255,0.82)',
  },
});
