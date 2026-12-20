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

/**
 * Apple Weather-style frosted glass card: opaque enough for effortless text legibility
 * over bright skies or falling rain, while keeping soft iOS depth and hairline edges.
 */
export function GlassCard({
  children,
  style,
  contentStyle,
  effect = 'regular',
  interactive = false,
  tintColor = 'rgba(15, 24, 39, 0.58)',
}: GlassCardProps) {
  const scheme = useColorScheme();

  if (Platform.OS === 'ios' && isLiquidGlassSupported) {
    return (
      <LiquidGlassView
        effect={effect}
        interactive={interactive}
        tintColor={tintColor}
        style={[styles.base, styles.glassBorder, style]}
      >
        <View style={[styles.content, contentStyle]}>{children}</View>
      </LiquidGlassView>
    );
  }

  if (Platform.OS === 'ios') {
    return (
      <BlurView
        intensity={58}
        tint={scheme === 'dark' ? 'systemMaterialDark' : 'systemMaterialDark'}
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
  glassBorder: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  blurFallback: {
    backgroundColor: 'rgba(15, 24, 39, 0.56)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.16)',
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
