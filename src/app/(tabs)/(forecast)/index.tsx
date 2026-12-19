import React from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { GlassCard } from '@/components/ui/GlassCard';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

export default function ForecastScreen() {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
    >
      <GlassCard>
        <Text style={styles.title}>Previsioni orarie 7 giorni</Text>
        <Text style={styles.body}>
          Timeline ICON-2I / ICON-D2 / ICON-EU / ECMWF, profilo verticale del vento e luce fotografica.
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
