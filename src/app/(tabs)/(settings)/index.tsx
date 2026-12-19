import React from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { GlassCard } from '@/components/ui/GlassCard';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

export default function SettingsScreen() {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
    >
      <GlassCard>
        <Text style={styles.title}>Drone e soglie di volo</Text>
        <Text style={styles.body}>
          Catalogo ufficiale DJI, unità di misura, rugosità del terreno, maschera GNSS e cache offline.
        </Text>
      </GlassCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: SPACING.lg,
  },
  title: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
    marginBottom: SPACING.xs,
  },
  body: {
    ...TYPOGRAPHY.body,
    color: COLORS.secondaryLabel,
  },
});
