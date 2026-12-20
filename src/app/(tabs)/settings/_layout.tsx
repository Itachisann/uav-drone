import React from 'react';
import { Stack } from 'expo-router';
import { iosLargeTitleStackOptions } from '@/components/navigation/stackOptions';

export default function SettingsStackLayout() {
  return (
    <Stack screenOptions={iosLargeTitleStackOptions}>
      <Stack.Screen name="index" options={{ title: 'Impostazioni' }} />
    </Stack>
  );
}
