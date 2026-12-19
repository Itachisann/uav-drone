import { Platform, PlatformColor, type ColorValue } from 'react-native';

export type StatusColorKey = 'GO' | 'CAUTION' | 'NO_GO';

export const STATUS_COLORS: Record<
  StatusColorKey,
  { solid: string; soft: string; gradient: readonly [string, string] }
> = {
  GO: {
    solid: '#30D158',
    soft: 'rgba(48, 209, 88, 0.16)',
    gradient: ['#1E9E46', '#0D5E29'],
  },
  CAUTION: {
    solid: '#FF9F0A',
    soft: 'rgba(255, 159, 10, 0.18)',
    gradient: ['#D97706', '#8A4600'],
  },
  NO_GO: {
    solid: '#FF453A',
    soft: 'rgba(255, 69, 58, 0.18)',
    gradient: ['#D92D20', '#7A1410'],
  },
};

function iosColor(semanticName: string, fallback: string): ColorValue {
  return Platform.OS === 'ios' ? PlatformColor(semanticName) : fallback;
}

export const COLORS = {
  background: iosColor('systemGroupedBackground', '#0B0F17'),
  secondaryBackground: iosColor('secondarySystemGroupedBackground', '#151C28'),
  tertiaryBackground: iosColor('tertiarySystemGroupedBackground', '#1E2736'),
  label: iosColor('label', '#FFFFFF'),
  secondaryLabel: iosColor('secondaryLabel', '#9BA6B8'),
  tertiaryLabel: iosColor('tertiaryLabel', '#6B778C'),
  separator: iosColor('separator', 'rgba(255, 255, 255, 0.12)'),
  accent: iosColor('systemBlue', '#0A84FF'),
  teal: iosColor('systemTeal', '#64D2FF'),
  indigo: iosColor('systemIndigo', '#5E5CE6'),
} as const;
