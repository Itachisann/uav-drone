import React from 'react';
import { Stack } from 'expo-router';
import { iosLargeTitleStackOptions } from '@/components/navigation/stackOptions';

export default function ForecastStackLayout() {
  return (
    <Stack screenOptions={iosLargeTitleStackOptions}>
      <Stack.Screen name="index" options={{ title: 'Previsioni' }} />
    </Stack>
  );
}
