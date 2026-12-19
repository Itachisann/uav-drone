import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { NativeSegmentedControl } from '@/components/ui/NativeSegmentedControl';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import { COLORS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

const ALTITUDE_LABELS = ['10 m', '80 m', '120 m', '180 m'];

export default function DashboardScreen() {
  const [selectedIndex, setSelectedIndex] = useState(2);

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
    >
      <GlassCard
        interactive
        tintColor={STATUS_COLORS.GO.soft}
        style={styles.heroCard}
      >
        <View style={styles.heroRow}>
          <SymbolView
            name="checkmark.seal.fill"
            tintColor={STATUS_COLORS.GO.solid}
            size={34}
          />
          <View style={styles.heroText}>
            <Text style={[styles.heroTitle, { color: STATUS_COLORS.GO.solid }]}>
              VOLO OK
            </Text>
            <Text style={styles.caption}>
              Shell nativo iOS pronto · ICON-2I + NOAA + METAR in arrivo nello Step 2–5
            </Text>
          </View>
        </View>
      </GlassCard>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Quota di volo AGL</Text>
        <NativeSegmentedControl
          values={ALTITUDE_LABELS}
          selectedIndex={selectedIndex}
          onChange={(event) => {
            setSelectedIndex(event.nativeEvent.selectedSegmentIndex);
            void Haptics.selectionAsync();
          }}
        />
      </View>

      <GlassCard>
        <Text style={styles.cardTitle}>Stato configurazione</Text>
        <Text style={styles.body}>
          Quota selezionata: {ALTITUDE_LABELS[selectedIndex]} AGL.
          Tab native Callstack, Liquid Glass (con fallback BlurView), Haptics e MapKit attivi senza certificati a pagamento.
        </Text>
      </GlassCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: SPACING.lg,
    gap: SPACING.lg,
  },
  heroCard: {
    marginTop: SPACING.xs,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  heroText: {
    flex: 1,
    gap: 2,
  },
  heroTitle: {
    ...TYPOGRAPHY.heroTitle,
  },
  section: {
    gap: SPACING.sm,
  },
  sectionTitle: {
    ...TYPOGRAPHY.sectionTitle,
    color: COLORS.secondaryLabel,
    marginLeft: SPACING.xs,
  },
  cardTitle: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
    marginBottom: SPACING.xs,
  },
  body: {
    ...TYPOGRAPHY.body,
    color: COLORS.secondaryLabel,
  },
  caption: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
});
