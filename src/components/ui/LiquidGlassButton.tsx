import React from 'react';
import {
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  isLiquidGlassSupported,
  LiquidGlassView,
} from '@callstack/liquid-glass';

export type LiquidGlassButtonVariant = 'primary' | 'secondary' | 'subtle';

export interface LiquidGlassButtonProps {
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  variant?: LiquidGlassButtonVariant;
  tintColor?: string;
  effect?: 'regular' | 'clear';
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

const VARIANT_TINT: Record<LiquidGlassButtonVariant, string | undefined> = {
  primary: 'rgba(10, 132, 255, 0.72)',
  secondary: undefined,
  subtle: 'rgba(255, 255, 255, 0.06)',
};

const VARIANT_FALLBACK_BG: Record<LiquidGlassButtonVariant, string> = {
  primary: '#0A84FF',
  secondary: 'rgba(255, 255, 255, 0.14)',
  subtle: 'rgba(255, 255, 255, 0.12)',
};

/**
 * Reusable interactive Callstack Liquid Glass button with automatic
 * graceful fallback on iOS versions below iOS 26.
 */
export function LiquidGlassButton({
  onPress,
  onLongPress,
  disabled = false,
  variant = 'secondary',
  tintColor,
  effect = 'regular',
  borderRadius = 999,
  style,
  contentStyle,
  children,
}: LiquidGlassButtonProps) {
  const resolvedTint =
    disabled && variant === 'primary'
      ? 'rgba(120, 120, 128, 0.28)'
      : tintColor ?? VARIANT_TINT[variant];

  if (isLiquidGlassSupported) {
    return (
      <LiquidGlassView
        interactive={!disabled}
        effect={effect}
        colorScheme="dark"
        tintColor={resolvedTint}
        style={[
          styles.base,
          { borderRadius },
          disabled && styles.disabled,
          style,
        ]}
      >
        <Pressable
          onPress={onPress}
          onLongPress={onLongPress}
          disabled={disabled}
          style={[styles.content, contentStyle]}
        >
          {children}
        </Pressable>
      </LiquidGlassView>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      style={[
        styles.base,
        styles.content,
        {
          borderRadius,
          backgroundColor: VARIANT_FALLBACK_BG[variant],
        },
        disabled && styles.disabled,
        style,
        contentStyle,
      ]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.55,
  },
});
