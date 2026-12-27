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
import {
  useWeatherVisual,
  WeatherCardEdge,
} from '@/components/ui/WeatherSkyBackground';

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
  tintColor = 'rgba(16, 26, 44, 0.36)',
}: GlassCardProps) {
  const scheme = useColorScheme();
  const weather = useWeatherVisual();
  const hasEdgePrecip =
    weather != null &&
    (weather.kind === 'rain' || weather.kind === 'storm' || weather.kind === 'snow');

  let card: React.ReactNode;
  if (Platform.OS === 'ios' && isLiquidGlassSupported) {
    card = (
      <LiquidGlassView
        effect={effect}
        interactive={interactive}
        tintColor={tintColor}
        style={[styles.base, styles.glassBorder, !weather && style]}
      >
        <View style={[styles.content, contentStyle]}>{children}</View>
      </LiquidGlassView>
    );
  } else if (Platform.OS === 'ios') {
    card = (
      <BlurView
        intensity={42}
        tint={scheme === 'dark' ? 'systemThinMaterialDark' : 'systemThinMaterialDark'}
        style={[styles.base, styles.blurFallback, !weather && style]}
      >
        <View style={[styles.content, contentStyle]}>{children}</View>
      </BlurView>
    );
  } else {
    card = (
      <View style={[styles.base, styles.solidFallback, !weather && style]}>
        <View style={[styles.content, contentStyle]}>{children}</View>
      </View>
    );
  }

  if (!weather) {
    return card;
  }

  return (
    <View style={[styles.edgeWrap, style]}>
      {card}
      {hasEdgePrecip && (
        <WeatherCardEdge
          kind={weather.kind}
          intensity={weather.intensity}
          windX={weather.windX}
          gustFactor={weather.gustFactor}
          paused={weather.paused}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  edgeWrap: {
    width: '100%',
    overflow: 'visible',
  },
  base: {
    width: '100%',
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  glassBorder: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  blurFallback: {
    backgroundColor: 'rgba(16, 26, 44, 0.34)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.18)',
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
