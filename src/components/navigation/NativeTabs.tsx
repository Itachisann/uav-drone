import React from 'react';
import { withLayoutContext } from 'expo-router';
import {
  createNavigatorFactory,
  TabRouter,
  useNavigationBuilder,
  useTheme,
} from 'expo-router/react-navigation';
import {
  NativeBottomTabView,
  type NativeBottomTabNavigationEventMap,
  type NativeBottomTabNavigationOptions,
} from '@bottom-tabs/react-navigation';

/**
 * Bridges Callstack's NativeBottomTabView (react-native-bottom-tabs) onto
 * Expo Router v58's bundled React Navigation context (`expo-router/react-navigation`)
 * so `useTheme` and `useNavigationBuilder` read the exact same context tree as
 * Expo Router's NavigationContainer.
 */
function ExpoNativeBottomTabNavigator({
  id,
  initialRouteName,
  backBehavior,
  children,
  layout,
  screenListeners,
  screenOptions,
  screenLayout,
  tabBarActiveTintColor,
  tabBarInactiveTintColor,
  layoutDirection = 'locale',
  ...rest
}: any) {
  const { colors } = useTheme();
  const activeTintColor = tabBarActiveTintColor ?? colors.primary;
  const inactiveTintColor = tabBarInactiveTintColor ?? colors.text;

  const { state, descriptors, navigation, NavigationContent } =
    useNavigationBuilder(TabRouter, {
      id,
      initialRouteName,
      backBehavior,
      children,
      layout,
      screenListeners,
      screenOptions,
      screenLayout,
    });

  return (
    <NavigationContent>
      <NativeBottomTabView
        {...rest}
        layoutDirection={layoutDirection}
        tabBarActiveTintColor={activeTintColor}
        tabBarInactiveTintColor={inactiveTintColor}
        state={state as any}
        navigation={navigation as any}
        descriptors={descriptors as any}
      />
    </NavigationContent>
  );
}

const createExpoNativeBottomTabNavigator = createNavigatorFactory(
  ExpoNativeBottomTabNavigator
);
const BottomTabNavigator = createExpoNativeBottomTabNavigator().Navigator;

export const NativeTabs = withLayoutContext<
  NativeBottomTabNavigationOptions,
  typeof BottomTabNavigator,
  any,
  NativeBottomTabNavigationEventMap
>(BottomTabNavigator);
