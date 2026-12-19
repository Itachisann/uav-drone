import React from 'react';
import { Platform } from 'react-native';
import { NativeTabs } from '@/components/navigation/NativeTabs';

export default function TabsLayout() {
  return (
    <NativeTabs hapticFeedbackEnabled>
      <NativeTabs.Screen
        name="(home)"
        options={{
          title: 'Cruscotto',
          tabBarIcon: () =>
            Platform.OS === 'ios'
              ? { sfSymbol: 'gauge.with.dots.needle.67percent' }
              : { sfSymbol: 'gauge.with.dots.needle.67percent' },
        }}
      />
      <NativeTabs.Screen
        name="(forecast)"
        options={{
          title: 'Previsioni',
          tabBarIcon: () => ({ sfSymbol: 'wind' }),
        }}
      />
      <NativeTabs.Screen
        name="(map)"
        options={{
          title: 'Mappa',
          tabBarIcon: () => ({ sfSymbol: 'map' }),
        }}
      />
      <NativeTabs.Screen
        name="(settings)"
        options={{
          title: 'Impostazioni',
          tabBarIcon: () => ({ sfSymbol: 'gearshape' }),
        }}
      />
    </NativeTabs>
  );
}
