import React, { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import { deriveLimits, type DroneSeries, type DroneSpec } from '@/domain';
import { useActiveDrone, useDroneCatalog } from '@/hooks';
import { useSettingsStore } from '@/store/settings';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '@/theme';

const SERIES_ORDER: readonly DroneSeries[] = [
  'MINI',
  'LITO',
  'NEO',
  'FLIP',
  'AIR',
  'MAVIC',
  'AVATA',
  'MATRICE',
  'OTHER',
];

const SERIES_LABEL: Record<DroneSeries, string> = {
  MINI: 'Serie Mini (Sub-250g)',
  LITO: 'Serie Lito',
  NEO: 'Serie Neo',
  FLIP: 'Serie Flip',
  AIR: 'Serie Air',
  MAVIC: 'Serie Mavic',
  AVATA: 'Serie Avata (FPV)',
  MATRICE: 'Serie Matrice (Enterprise)',
  OTHER: 'Altri modelli',
};

export default function DroneCatalogScreen() {
  const { data: catalog } = useDroneCatalog();
  const { spec: activeSpec } = useActiveDrone();
  const selectDroneSpec = useSettingsStore((s) => s.selectDroneSpec);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [query, setQuery] = useState('');

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (catalog?.drones ?? []).filter(
      (d) =>
        !q ||
        d.name.toLowerCase().includes(q) ||
        d.series.toLowerCase().includes(q) ||
        (d.uasClass ?? '').toLowerCase().includes(q)
    );

    const map = new Map<DroneSeries, DroneSpec[]>();
    for (const s of SERIES_ORDER) map.set(s, []);
    for (const d of list) {
      map.get(d.series)?.push(d);
    }

    return SERIES_ORDER.map((series) => ({
      series,
      drones: map.get(series) ?? [],
    })).filter((g) => g.drones.length > 0);
  }, [catalog?.drones, query]);

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
    >
      <View style={styles.searchBox}>
        <SymbolView name="magnifyingglass" size={16} tintColor={COLORS.secondaryLabel} />
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          placeholder="Cerca modello DJI (es. Mini 4, Lito 1, Air 3S)..."
          placeholderTextColor={COLORS.tertiaryLabel as string}
          clearButtonMode="while-editing"
        />
      </View>

      {grouped.map(({ series, drones }) => (
        <View key={series} style={styles.section}>
          <Text style={styles.sectionTitle}>{SERIES_LABEL[series]}</Text>
          <GlassCard contentStyle={styles.listContent}>
            {drones.map((drone, idx) => {
              const isSelected = activeSpec?.id === drone.id;
              const derived = deriveLimits(drone);

              return (
                <Pressable
                  key={drone.id}
                  onPress={() => {
                    selectDroneSpec(drone.id);
                    if (hapticsEnabled) void Haptics.selectionAsync();
                    router.push({
                      pathname: '/(tabs)/(settings)/drone/[specId]',
                      params: { specId: drone.id },
                    });
                  }}
                  style={[styles.row, idx > 0 && styles.divider]}
                >
                  <View style={styles.rowText}>
                    <View style={styles.titleLine}>
                      <Text style={styles.rowTitle}>{drone.name}</Text>
                      {drone.uasClass && (
                        <View style={styles.classBadge}>
                          <Text style={styles.classText}>{drone.uasClass}</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.rowSub}>
                      {drone.takeoffWeightG} g · Resistenza {drone.maxWindResistanceMs} m/s →
                      Soglie {derived.maxWindKmh}/{derived.maxGustKmh} km/h
                    </Text>
                  </View>

                  {isSelected ? (
                    <SymbolView
                      name="checkmark.circle.fill"
                      size={22}
                      tintColor="#30D158"
                    />
                  ) : (
                    <SymbolView
                      name="chevron.right"
                      size={14}
                      tintColor={COLORS.tertiaryLabel}
                    />
                  )}
                </Pressable>
              );
            })}
          </GlassCard>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: SPACING.lg,
    gap: SPACING.lg,
    paddingBottom: 48,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.secondaryBackground,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
  },
  input: {
    flex: 1,
    ...TYPOGRAPHY.body,
    color: COLORS.label,
  },
  section: {
    gap: SPACING.sm,
  },
  sectionTitle: {
    ...TYPOGRAPHY.sectionTitle,
    color: COLORS.secondaryLabel,
    marginLeft: SPACING.xs,
  },
  listContent: {
    padding: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  rowText: {
    flex: 1,
    gap: 3,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  rowTitle: {
    ...TYPOGRAPHY.cardTitle,
    fontSize: 16,
    color: COLORS.label,
  },
  classBadge: {
    backgroundColor: 'rgba(10, 132, 255, 0.18)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  classText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.accent,
  },
  rowSub: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
});
