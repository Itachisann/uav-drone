import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import { LiquidGlassButton } from '@/components/ui/LiquidGlassButton';
import { deriveLimits, uasClassNotesIt, type FlightLimits } from '@/domain';
import { useActiveDrone, useDroneCatalog } from '@/hooks';
import { openOfficialSpecsUrl } from '@/lib/links';
import { useSettingsStore } from '@/store/settings';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '@/theme';

interface StepperRowProps {
  label: string;
  valueText: string;
  onDecrement: () => void;
  onIncrement: () => void;
}

function StepperRow({
  label,
  valueText,
  onDecrement,
  onIncrement,
}: StepperRowProps) {
  return (
    <View style={styles.stepperRow}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepperControls}>
        <LiquidGlassButton
          onPress={onDecrement}
          variant="secondary"
          borderRadius={16}
          style={styles.stepBtn}
          contentStyle={styles.stepBtnContent}
        >
          <Text style={styles.stepBtnText}>−</Text>
        </LiquidGlassButton>
        <Text style={styles.stepValue}>{valueText}</Text>
        <LiquidGlassButton
          onPress={onIncrement}
          variant="secondary"
          borderRadius={16}
          style={styles.stepBtn}
          contentStyle={styles.stepBtnContent}
        >
          <Text style={styles.stepBtnText}>+</Text>
        </LiquidGlassButton>
      </View>
    </View>
  );
}

export default function DroneDetailScreen() {
  const { specId } = useLocalSearchParams<{ specId: string }>();
  const { data: catalog } = useDroneCatalog();
  const { limits } = useActiveDrone();

  const updateActiveOverrides = useSettingsStore((s) => s.updateActiveOverrides);
  const resetActiveOverrides = useSettingsStore((s) => s.resetActiveOverrides);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const spec = catalog?.drones.find((d) => d.id === specId);
  if (!spec) {
    return (
      <View style={styles.center}>
        <Text style={styles.body}>Modello drone non trovato.</Text>
      </View>
    );
  }

  const derived = deriveLimits(spec);

  const nudge = (key: keyof FlightLimits, nextValue: number) => {
    updateActiveOverrides({ [key]: nextValue });
    if (hapticsEnabled) void Haptics.selectionAsync();
  };

  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
    >
      <GlassCard>
        <Text style={styles.title}>{spec.name}</Text>
        <Text style={styles.subtitle}>
          Specifiche ufficiali DJI · Verificate il {spec.verifiedAt}
        </Text>

        <View style={styles.specGrid}>
          <Text style={styles.specItem}>Peso decollo: {spec.takeoffWeightG} g</Text>
          <Text style={styles.specItem}>
            Resistenza vento: {spec.maxWindResistanceMs} m/s (
            {Math.round(spec.maxWindResistanceMs * 3.6)} km/h)
          </Text>
          <Text style={styles.specItem}>
            Temperatura: {spec.operatingTempC[0]}°C … {spec.operatingTempC[1]}°C
          </Text>
          <Text style={styles.specItem}>
            Tangenza max: {spec.maxServiceCeilingM ?? '—'} m MSL
          </Text>
          <Text style={styles.specItem}>GNSS: {spec.gnss.join(' · ')}</Text>
          <Text style={styles.specItem}>
            Protezione IP: {spec.ipRating ?? 'Nessuna'}
          </Text>
        </View>

        <LiquidGlassButton
          onPress={() => void openOfficialSpecsUrl(spec.sourceUrl)}
          variant="primary"
          borderRadius={RADIUS.pill}
          contentStyle={styles.officialBtnContent}
        >
          <SymbolView name="safari" size={16} tintColor="#FFFFFF" />
          <Text style={styles.officialBtnText}>Apri specifiche ufficiali su dji.com</Text>
        </LiquidGlassButton>
      </GlassCard>

      <GlassCard>
        <Text style={styles.cardHeading}>Normativa UE ({spec.uasClass ?? 'N/D'})</Text>
        <Text style={styles.body}>{uasClassNotesIt(spec.uasClass)}</Text>
      </GlassCard>

      <GlassCard>
        <View style={styles.editorHeader}>
          <Text style={styles.cardHeading}>Soglie di allerta attive</Text>
          <LiquidGlassButton
            onPress={() => {
              resetActiveOverrides();
              if (hapticsEnabled) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              }
            }}
            variant="subtle"
            borderRadius={RADIUS.pill}
            contentStyle={styles.resetBtnContent}
          >
            <Text style={styles.resetText}>Ripristina DJI</Text>
          </LiquidGlassButton>
        </View>
        <Text style={styles.subtitle}>
          Valori derivati DJI: vento {derived.maxWindKmh} km/h, raffiche{' '}
          {derived.maxGustKmh} km/h
        </Text>

        <View style={styles.steppers}>
          <StepperRow
            label="Vento max"
            valueText={`${limits.maxWindKmh} km/h`}
            onDecrement={() => nudge('maxWindKmh', Math.max(10, limits.maxWindKmh - 1))}
            onIncrement={() => nudge('maxWindKmh', Math.min(80, limits.maxWindKmh + 1))}
          />
          <StepperRow
            label="Raffiche max"
            valueText={`${limits.maxGustKmh} km/h`}
            onDecrement={() => nudge('maxGustKmh', Math.max(15, limits.maxGustKmh - 1))}
            onIncrement={() => nudge('maxGustKmh', Math.min(100, limits.maxGustKmh + 1))}
          />
          <StepperRow
            label="Indice Kp max"
            valueText={`${limits.maxKp}`}
            onDecrement={() => nudge('maxKp', Math.max(2, limits.maxKp - 1))}
            onIncrement={() => nudge('maxKp', Math.min(8, limits.maxKp + 1))}
          />
          <StepperRow
            label="Prob. pioggia max"
            valueText={`${limits.maxPrecipProbabilityPct}%`}
            onDecrement={() =>
              nudge(
                'maxPrecipProbabilityPct',
                Math.max(0, limits.maxPrecipProbabilityPct - 5)
              )
            }
            onIncrement={() =>
              nudge(
                'maxPrecipProbabilityPct',
                Math.min(100, limits.maxPrecipProbabilityPct + 5)
              )
            }
          />
          <StepperRow
            label="Visibilità minima"
            valueText={`${(limits.minVisibilityM / 1000).toFixed(1)} km`}
            onDecrement={() =>
              nudge('minVisibilityM', Math.max(500, limits.minVisibilityM - 500))
            }
            onIncrement={() =>
              nudge('minVisibilityM', Math.min(10000, limits.minVisibilityM + 500))
            }
          />
          <StepperRow
            label="Satelliti minimi"
            valueText={`${limits.minSatellites}`}
            onDecrement={() =>
              nudge('minSatellites', Math.max(4, limits.minSatellites - 1))
            }
            onIncrement={() =>
              nudge('minSatellites', Math.min(20, limits.minSatellites + 1))
            }
          />
        </View>
      </GlassCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  container: {
    width: '100%',
    maxWidth: 700,
    alignSelf: 'center',
    padding: SPACING.lg,
    gap: SPACING.lg,
    paddingBottom: 48,
  },
  center: {
    flex: 1,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  title: {
    ...TYPOGRAPHY.heroTitle,
    fontSize: 24,
    color: COLORS.label,
  },
  subtitle: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
    marginTop: 2,
    marginBottom: SPACING.md,
  },
  cardHeading: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
    marginBottom: SPACING.xs,
  },
  body: {
    ...TYPOGRAPHY.body,
    color: COLORS.secondaryLabel,
  },
  specGrid: {
    gap: 6,
    marginBottom: SPACING.md,
  },
  specItem: {
    ...TYPOGRAPHY.body,
    color: COLORS.label,
  },
  officialBtnContent: {
    gap: SPACING.sm,
    paddingVertical: 12,
    paddingHorizontal: SPACING.lg,
  },
  officialBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  editorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  resetBtnContent: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  resetText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.accent,
  },
  steppers: {
    gap: SPACING.sm,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  stepperLabel: {
    ...TYPOGRAPHY.body,
    color: COLORS.label,
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  stepBtn: {
    width: 32,
    height: 32,
  },
  stepBtnContent: {
    width: 32,
    height: 32,
  },
  stepBtnText: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.label,
  },
  stepValue: {
    width: 72,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
});
