import React from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

export default function LocationSearchModal() {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
    >
      <Text style={styles.subtitle}>
        Ricerca località Open-Meteo (IT) e posizione GPS in arrivo nello Step 4.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: SPACING.lg,
  },
  subtitle: {
    ...TYPOGRAPHY.body,
    color: COLORS.secondaryLabel,
  },
});
