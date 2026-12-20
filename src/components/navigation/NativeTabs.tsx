import React, { useMemo } from 'react';
import { useColorScheme } from 'react-native';
import { withLayoutContext } from 'expo-router';
import {
  createNativeBottomTabNavigator,
  type NativeBottomTabNavigationEventMap,
  type NativeBottomTabNavigationOptions,
} from '@bottom-tabs/react-navigation';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  NavigationIndependentTree,
} from '@react-navigation/native';

const { Navigator: BaseBottomTabNavigator, Screen: NativeTabScreen } =
  createNativeBottomTabNavigator();

function mapToNativeScreens(children: React.ReactNode): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (!React.isValidElement(child)) {
      return child;
    }
    const props = child.props as Record<string, any>;
    if (props && props.children) {
      return (
        <NativeTabScreen {...(props as any)} key={child.key ?? props.name}>
          {mapToNativeScreens(props.children)}
        </NativeTabScreen>
      );
    }
    return <NativeTabScreen {...(props as any)} key={child.key ?? props.name} />;
  });
}

const BottomTabNavigator: typeof BaseBottomTabNavigator = (props) => {
  const scheme = useColorScheme();
  const navTheme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: '#0A84FF',
      },
    };
  }, [scheme]);

  const children = useMemo(
    () => mapToNativeScreens(props.children),
    [props.children]
  );

  return (
    <NavigationIndependentTree>
      <NavigationContainer theme={navTheme}>
        <BaseBottomTabNavigator {...props}>{children}</BaseBottomTabNavigator>
      </NavigationContainer>
    </NavigationIndependentTree>
  );
};

export const NativeTabs = withLayoutContext<
  NativeBottomTabNavigationOptions,
  typeof BottomTabNavigator,
  any,
  NativeBottomTabNavigationEventMap
>(BottomTabNavigator);
