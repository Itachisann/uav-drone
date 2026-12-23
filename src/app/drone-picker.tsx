import React, { useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  deriveLimits,
  formatWind,
  type DroneSeries,
  type DroneSpec,
} from '@/domain';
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

const SCREEN_BG = COLORS.background;

/**
 * Screen for picking the active DJI drone.
 * Pulls the live dynamic DJI catalog (synced from dji.com via GitHub Actions)
 * with pull-to-refresh so newly released DJI models appear without an app rebuild.
 */
export default function DronePickerModal() {
  const { data: catalog, refetch } = useDroneCatalog();
  const { spec: activeSpec } = useActiveDrone();
  const selectDroneSpec = useSettingsStore((s) => s.selectDroneSpec);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [query, setQuery] = useState('');
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    try {
      await refetch();
    } finally {
      setManualRefreshing(false);
    }
  };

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
    <>
      <Stack.Screen
        options={{
          title: 'Scegli drone',
          headerShadowVisible: false,
          headerTintColor: '#FFFFFF',
          headerTitleStyle: { color: '#FFFFFF' },
          headerStyle: { backgroundColor: SCREEN_BG },
          contentStyle: { backgroundColor: SCREEN_BG },
        }}
      />

      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            tintColor="#FFFFFF"
            refreshing={manualRefreshing}
            onRefresh={() => void handleManualRefresh()}
          />
        }
      >
        <View style={styles.searchBar}>
          <SymbolView name="magnifyingglass" size={15} tintColor="#8E8E93" />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Cerca modello DJI (Mini, Air, Mavic, Lito...)"
            placeholderTextColor="#8E8E93"
            keyboardAppearance="dark"
            returnKeyType="search"
            autoCorrect={false}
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
                      if (hapticsEnabled) {
                        void Haptics.notificationAsync(
                          Haptics.NotificationFeedbackType.Success
                        );
                      }
                      router.back();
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
                        {drone.takeoffWeightG} g · Vento{' '}
                        {formatWind(derived.maxWindKmh, windUnit)} / Raffiche{' '}
                        {formatWind(derived.maxGustKmh, windUnit)}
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
                        name="circle"
                        size={20}
                        tintColor={COLORS.tertiaryLabel}
                      />
                    )}
                  </Pressable>
                );
              })}
            </GlassCard>
          </View>
        ))}

        {catalog?.updatedAt && (
          <Text style={styles.footerCaption}>
            Catalogo DJI aggiornato dinamicamente · {catalog.updatedAt.slice(0, 10)} · Trascina per aggiornare
          </Text>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: SCREEN_BG,
  },
  container: {
    width: '100%',
    maxWidth: 700,
    alignSelf: 'center',
    padding: SPACING.lg,
    gap: SPACING.lg,
    paddingBottom: 40,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: 12,
    height: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: '#FFFFFF',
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
    color: '#FFFFFF',
  },
  classBadge: {
    backgroundColor: 'rgba(10, 132, 255, 0.22)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  classText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64D2FF',
  },
  rowSub: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
  footerCaption: {
    ...TYPOGRAPHY.caption,
    color: COLORS.tertiaryLabel,
    textAlign: 'center',
  },
});
