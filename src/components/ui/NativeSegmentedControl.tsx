import React from 'react';
import type { NativeSyntheticEvent, StyleProp, ViewStyle } from 'react-native';
import RawSegmentedControl from '@react-native-segmented-control/segmented-control';

export interface NativeSegmentedControlChangeEvent {
  selectedSegmentIndex: number;
  value: string;
}

export interface NativeSegmentedControlProps {
  values: string[];
  selectedIndex: number;
  onChange?: (event: NativeSyntheticEvent<NativeSegmentedControlChangeEvent>) => void;
  onValueChange?: (value: string) => void;
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

const TypedSegmentedControl =
  RawSegmentedControl as unknown as React.ComponentType<NativeSegmentedControlProps>;

export function NativeSegmentedControl(props: NativeSegmentedControlProps) {
  return <TypedSegmentedControl {...props} />;
}
