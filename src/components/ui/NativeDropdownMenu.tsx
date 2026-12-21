import React from 'react';
import {
  ActionSheetIOS,
  Platform,
  Pressable,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';

const isExpoGo =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const hasExpoUiNative =
  Platform.OS === 'ios' &&
  !isExpoGo &&
  requireOptionalNativeModule('ExpoUI') != null;

export interface NativeDropdownMenuProps {
  title?: string;
  actions: MenuAction[];
  onSelect: (actionId: string) => void;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Native Apple iOS UIMenu wrapper powered by @expo/ui (matching StudICI).
 * Gracefully falls back to native iOS ActionSheetIOS if running inside an older
 * Dev Client binary compiled before @expo/ui was added.
 */
export function NativeDropdownMenu({
  title,
  actions,
  onSelect,
  style,
  children,
}: NativeDropdownMenuProps) {
  if (hasExpoUiNative && actions.length > 0) {
    return (
      <MenuView
        title={title}
        actions={actions}
        onPressAction={({ nativeEvent }) => {
          onSelect(nativeEvent.event);
        }}
        style={style}
      >
        {children}
      </MenuView>
    );
  }

  const handleFallback = () => {
    const labels = actions.map(
      (a) => `${a.state === 'on' ? '✓ ' : '   '}${a.title}`
    );
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        options: [...labels, 'Chiudi'],
        cancelButtonIndex: labels.length,
        userInterfaceStyle: 'dark',
      },
      (idx) => {
        const chosen = actions[idx];
        if (chosen?.id) onSelect(chosen.id);
      }
    );
  };

  return (
    <Pressable onPress={handleFallback} style={style}>
      {children}
    </Pressable>
  );
}
