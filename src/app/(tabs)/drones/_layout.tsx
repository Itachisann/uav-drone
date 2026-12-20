import React from 'react';
import { Stack } from 'expo-router';
import { iosLargeTitleStackOptions } from '@/components/navigation/stackOptions';

export default function DronesStackLayout() {
  return (
    <Stack screenOptions={iosLargeTitleStackOptions}>
      <Stack.Screen name="index" options={{ title: 'Droni' }} />
      <Stack.Screen
        name="[specId]"
        options={{ title: 'Specifiche & Soglie', headerLargeTitle: false }}
      />
    </Stack>
  );
}
