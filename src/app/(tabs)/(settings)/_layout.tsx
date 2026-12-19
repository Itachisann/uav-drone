import React from 'react';
import { Stack } from 'expo-router';
import { iosLargeTitleStackOptions } from '@/components/navigation/stackOptions';

export default function SettingsStackLayout() {
  return (
    <Stack screenOptions={iosLargeTitleStackOptions}>
      <Stack.Screen name="index" options={{ title: 'Impostazioni' }} />
      <Stack.Screen name="drone/index" options={{ title: 'Catalogo DJI' }} />
      <Stack.Screen
        name="drone/[specId]"
        options={{ title: 'Soglie Drone', headerLargeTitle: false }}
      />
    </Stack>
  );
}
