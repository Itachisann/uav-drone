import React, { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import {
  asyncStoragePersister,
  bindOnlineManager,
  queryClient,
} from '@/lib/queryClient';
import { COLORS } from '@/theme';

export default function RootLayout() {
  useEffect(() => {
    bindOnlineManager();
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <PersistQueryClientProvider
          client={queryClient}
          persistOptions={{ persister: asyncStoragePersister }}
        >
          <StatusBar style="auto" />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: COLORS.background as string },
            }}
          >
            <Stack.Screen name="(tabs)" />
            <Stack.Screen
              name="drone/[specId]"
              options={{
                headerShown: true,
                title: 'Specifiche & Soglie',
                headerBackTitle: 'Droni',
              }}
            />
            <Stack.Screen
              name="location-search"
              options={{
                presentation: 'formSheet',
                sheetAllowedDetents: [0.75, 1.0],
                sheetGrabberVisible: true,
                headerShown: true,
                title: 'Seleziona località',
                headerTintColor: '#FFFFFF',
                headerTitleStyle: { color: '#FFFFFF' },
                headerStyle: { backgroundColor: '#111827' },
              }}
            />
            <Stack.Screen
              name="drone-picker"
              options={{
                presentation: 'formSheet',
                sheetAllowedDetents: [0.75, 1.0],
                sheetGrabberVisible: true,
                headerShown: true,
                title: 'Scegli drone',
                headerTintColor: '#FFFFFF',
                headerTitleStyle: { color: '#FFFFFF' },
                headerStyle: { backgroundColor: '#111827' },
              }}
            />
          </Stack>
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
