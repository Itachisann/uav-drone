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
  headerBlurEffect: Platform.OS === 'ios' ? 'systemChromeMaterial' : undefined,
  headerShadowVisible: false,
  contentStyle: {
    backgroundColor: COLORS.background as string,
  },
};
