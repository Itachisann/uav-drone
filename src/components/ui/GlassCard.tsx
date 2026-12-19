import React from 'react';
import {
  Platform,
  StyleSheet,
  useColorScheme,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import {
  isLiquidGlassSupported,
  LiquidGlassView,
  type LiquidGlassViewProps,
} from '@callstack/liquid-glass';
import { COLORS, RADIUS, SPACING } from '@/theme';

interface GlassCardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  effect?: LiquidGlassViewProps['effect'];
  interactive?: boolean;
  tintColor?: string;
}

export function GlassCard({
  children,
  style,
  contentStyle,
  effect = 'regular',
  interactive = false,
  tintColor,
}: GlassCardProps) {
  const scheme = useColorScheme();

  if (Platform.OS === 'ios' && isLiquidGlassSupported) {
    return (
      <LiquidGlassView
        effect={effect}
        interactive={interactive}
        tintColor={tintColor}
        style={[styles.base, style]}
      >
        <View style={[styles.content, contentStyle]}>{children}</View>
      </LiquidGlassView>
    );
  }

  if (Platform.OS === 'ios') {
    return (
      <BlurView
        intensity={48}
        tint={scheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
        style={[styles.base, styles.blurFallback, style]}
      >
        <View style={[styles.content, contentStyle]}>{children}</View>
      </BlurView>
    );
  }

  return (
    <View style={[styles.base, styles.solidFallback, style]}>
      <View style={[styles.content, contentStyle]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  blurFallback: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.separator,
  },
  solidFallback: {
    backgroundColor: COLORS.secondaryBackground,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.separator,
  },
  content: {
    padding: SPACING.lg,
  },
});
