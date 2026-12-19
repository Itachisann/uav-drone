import React from 'react';
import { StyleSheet, View } from 'react-native';
import MapView from 'react-native-maps';

const ITALY_CENTER = {
  latitude: 42.5,
  longitude: 12.5,
  latitudeDelta: 8.5,
  longitudeDelta: 8.5,
};

export default function MapScreen() {
  return (
    <View style={styles.container}>
      <MapView style={styles.map} initialRegion={ITALY_CENTER} showsUserLocation />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  map: {
    flex: 1,
  },
});
