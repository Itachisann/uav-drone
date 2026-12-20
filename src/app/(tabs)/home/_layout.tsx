import React from 'react';
import { Stack } from 'expo-router';
import { iosLargeTitleStackOptions } from '@/components/navigation/stackOptions';

export default function HomeStackLayout() {
  return (
    <Stack screenOptions={iosLargeTitleStackOptions}>
      <Stack.Screen name="index" options={{ title: 'UAV Drone' }} />
    </Stack>
  );
}
