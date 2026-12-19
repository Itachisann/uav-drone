import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'UAV Drone',
  slug: 'uav-drone',
  scheme: 'uavdrone',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'it.vitor.uavdrone',
    supportsTablet: false,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        'La posizione serve per mostrare il meteo, il vento in quota e il giudizio di volo nel punto in cui ti trovi.',
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: 'it.vitor.uavdrone',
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
