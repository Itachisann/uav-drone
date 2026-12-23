import React, { useEffect } from 'react';
import { Appearance, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { AppUpdateGate } from '@/components/ui/AppUpdateGate';
import { useAutoGpsLocation } from '@/hooks/useAutoGpsLocation';
import { useAutoTerrain } from '@/hooks/useAutoTerrain';
import {
  asyncStoragePersister,
  bindOnlineManager,
  queryClient,
} from '@/lib/queryClient';

const APP_BG = '#0A0F1A';
Appearance.setColorScheme('dark');
SystemUI.setBackgroundColorAsync(APP_BG).catch(() => {});

function AppBootstrap() {
  useAutoGpsLocation();
  useAutoTerrain();
  return null;
}

export default function RootLayout() {
  useEffect(() => {
    Appearance.setColorScheme('dark');
    bindOnlineManager();
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <PersistQueryClientProvider
          client={queryClient}
          persistOptions={{ persister: asyncStoragePersister }}
        >
          <AppBootstrap />
          <AppUpdateGate />
          <StatusBar style="light" />
          <ThemeProvider value={DarkTheme}>
            <Stack
              screenOptions={{
                headerShown: false,
                headerBackButtonDisplayMode: 'minimal',
                contentStyle: { backgroundColor: APP_BG },
              }}
            >
              <Stack.Screen
                name="(tabs)"
                options={{ headerShown: false, title: '' }}
              />
              <Stack.Screen
                name="drone/[specId]"
                options={{
                  presentation: 'card',
                  headerShown: true,
                  headerBackVisible: true,
                  headerBackButtonDisplayMode: 'minimal',
                  headerShadowVisible: false,
                  title: 'Specifiche & Soglie',
                  headerTintColor: '#FFFFFF',
                  headerTitleStyle: { color: '#FFFFFF' },
                  headerStyle: { backgroundColor: APP_BG },
                  contentStyle: { backgroundColor: APP_BG },
                }}
              />
              <Stack.Screen
                name="location-search"
                options={{
                  presentation: 'formSheet',
                  sheetAllowedDetents: [1.0],
                  sheetInitialDetentIndex: 0,
                  sheetGrabberVisible: true,
                  headerShown: true,
                  headerShadowVisible: false,
                  title: 'Seleziona località',
                  headerTintColor: '#FFFFFF',
                  headerTitleStyle: { color: '#FFFFFF' },
                  headerStyle: { backgroundColor: APP_BG },
                  contentStyle: { backgroundColor: APP_BG },
                }}
              />
              <Stack.Screen
                name="drone-picker"
                options={{
                  presentation: 'card',
                  headerShown: true,
                  headerBackVisible: true,
                  headerBackButtonDisplayMode: 'minimal',
                  headerShadowVisible: false,
                  title: 'Scegli drone',
                  headerTintColor: '#FFFFFF',
                  headerTitleStyle: { color: '#FFFFFF' },
                  headerStyle: { backgroundColor: APP_BG },
                  contentStyle: { backgroundColor: APP_BG },
                }}
              />
            </Stack>
          </ThemeProvider>
        </PersistQueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
