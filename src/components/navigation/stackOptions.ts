import type React from 'react';
import { Platform } from 'react-native';
import type { Stack } from 'expo-router';
import { COLORS } from '@/theme';

type StackScreenOptions = Exclude<
  React.ComponentProps<typeof Stack>['screenOptions'],
  ((...args: any[]) => any) | undefined
>;

export const iosLargeTitleStackOptions: StackScreenOptions = {
  headerLargeTitle: true,
  headerTransparent: Platform.OS === 'ios',
  headerShadowVisible: false,
  headerLargeTitleShadowVisible: false,
  headerLargeStyle: {
    backgroundColor: 'transparent',
  },
  contentStyle: {
    backgroundColor: COLORS.background as string,
  },
};
