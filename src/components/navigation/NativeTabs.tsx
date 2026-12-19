import { withLayoutContext } from 'expo-router';
import {
  createNativeBottomTabNavigator,
  type NativeBottomTabNavigationEventMap,
  type NativeBottomTabNavigationOptions,
} from '@bottom-tabs/react-navigation';

const BottomTabNavigator = createNativeBottomTabNavigator().Navigator;

export const NativeTabs = withLayoutContext<
  NativeBottomTabNavigationOptions,
  typeof BottomTabNavigator,
  any,
  NativeBottomTabNavigationEventMap
>(BottomTabNavigator);
