import type { ExpoConfig } from 'expo/config';
import pkg from './package.json';

const isDev = process.env.APP_VARIANT === 'dev';

const config: ExpoConfig = {
  name: isDev ? 'UAV Drone (Dev)' : 'UAV Drone',
  slug: 'uav-drone',
  scheme: isDev ? 'uavdrone-dev' : 'uavdrone',
  version: pkg.version,
  orientation: 'default',
  icon: './assets/icon.png',
  userInterfaceStyle: 'dark',
  ios: {
    bundleIdentifier: isDev ? 'it.vitor.uavdrone.dev' : 'it.vitor.uavdrone',
    supportsTablet: true,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        'La posizione serve per mostrare il meteo, il vento in quota e il giudizio di volo nel punto in cui ti trovi.',
      ITSAppUsesNonExemptEncryption: false,
      CADisableMinimumFrameDurationOnPhone: true,
    },
  },
  android: {
    package: isDev ? 'it.vitor.uavdrone.dev' : 'it.vitor.uavdrone',
    adaptiveIcon: {
      backgroundColor: '#0A0F1A',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    'expo-router',
    'react-native-bottom-tabs',
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'La posizione serve per mostrare il meteo del punto di volo.',
      },
    ],
    [
      'expo-build-properties',
      {
        ios: {
          deploymentTarget: '16.4',
        },
      },
    ],
    'expo-secure-store',
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        resizeMode: 'contain',
        backgroundColor: '#0A0F1A',
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
};

export default config;
