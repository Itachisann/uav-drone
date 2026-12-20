import React from 'react';
import { NativeTabs } from '@/components/navigation/NativeTabs';

export default function TabsLayout() {
  return (
    <NativeTabs
      initialRouteName="home"
      hapticFeedbackEnabled
      screenOptions={{ lazy: false }}
    >
      <NativeTabs.Screen
        name="home"
        options={{
          title: 'Cruscotto',
          tabBarIcon: () => ({ sfSymbol: 'gauge.with.dots.needle.67percent' }),
        }}
      />
      <NativeTabs.Screen
        name="forecast"
        options={{
          title: 'Previsioni',
          tabBarIcon: () => ({ sfSymbol: 'wind' }),
        }}
      />
      <NativeTabs.Screen
        name="map"
        options={{
          title: 'Mappa',
          tabBarIcon: () => ({ sfSymbol: 'map' }),
        }}
      />
      <NativeTabs.Screen
        name="drones"
        options={{
          title: 'Droni',
          tabBarIcon: () => ({ sfSymbol: 'airplane' }),
        }}
      />
      <NativeTabs.Screen
        name="settings"
        options={{
          title: 'Impostazioni',
          tabBarIcon: () => ({ sfSymbol: 'gearshape' }),
        }}
      />
    </NativeTabs>
  );
}
