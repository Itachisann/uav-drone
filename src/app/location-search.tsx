import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { searchLocationsItaly, type GeocodingResult } from '@/api';
import { GlassCard } from '@/components/ui/GlassCard';
import { SwipeToDeleteCard } from '@/components/ui/SwipeToDeleteCard';
import { formatCoords } from '@/domain';
import { useSpotsStore } from '@/store/spots';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '@/theme';

const MODAL_BG = COLORS.background;

export default function LocationSearchModal() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const isRouteTargetMode = mode === 'routeTarget';

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodingResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const activeLocation = useSpotsStore((s) => s.activeLocation);
  const useAutoGps = useSpotsStore((s) => s.useAutoGps);
  const spots = useSpotsStore((s) => s.spots);
  const setActiveLocation = useSpotsStore((s) => s.setActiveLocation);
  const setAutoGps = useSpotsStore((s) => s.setAutoGps);
  const setRouteTarget = useSpotsStore((s) => s.setRouteTarget);
  const addSpot = useSpotsStore((s) => s.addSpot);
  const removeSpot = useSpotsStore((s) => s.removeSpot);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const list = await searchLocationsItaly(trimmed, controller.signal);
        setResults(list);
      } catch {
        // Ignore aborted or transient errors
      } finally {
        setSearching(false);
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const handleQueryChange = (text: string) => {
    setQuery(text);
    if (text.trim().length < 2) {
      setResults([]);
      setSearching(false);
    }
  };

  const handleEnableAutoGps = async () => {
    setGpsError(null);
    setGpsLoading(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setGpsError('Permesso posizione negato nelle impostazioni iOS.');
        return;
      }

      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      let label = 'Posizione attuale';
      try {
        const rev = await Location.reverseGeocodeAsync({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
        const place = rev[0];
        if (place) {
          const street = place.street
            ? place.streetNumber
              ? `${place.street} ${place.streetNumber}`
              : place.street
            : null;
          const city = place.city || place.subregion || place.name;
          if (street && city) {
            label = `${street}, ${city}`;
          } else if (city) {
            label =
              place.region && place.region !== city
                ? `${city}, ${place.region}`
                : city;
          }
        }
      } catch {
        // Keep fallback label
      }

      setAutoGps(true);
      setActiveLocation(
        {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          elevationM: pos.coords.altitude ?? undefined,
          label,
        },
        { keepAutoGps: true }
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch {
      setGpsError('Impossibile ottenere la posizione GPS attuale.');
    } finally {
      setGpsLoading(false);
    }
  };

  const isSavedPoint = (lat: number, lon: number) =>
    spots.some(
      (s) =>
        Math.abs(s.point.latitude - lat) < 0.0005 &&
        Math.abs(s.point.longitude - lon) < 0.0005
    );

  return (
    <>
      <Stack.Screen
        options={{
          title: isRouteTargetMode ? 'Cerca punto B' : 'Seleziona località',
          headerShadowVisible: false,
          headerTintColor: '#FFFFFF',
          headerTitleStyle: { color: '#FFFFFF' },
          headerStyle: { backgroundColor: MODAL_BG },
          contentStyle: { backgroundColor: MODAL_BG },
          headerSearchBarOptions: {
            placement: 'stacked',
            placeholder: isRouteTargetMode
              ? 'Destinazione punto B (via, comune, località)...'
              : 'Via, civico, comune o località...',
            textColor: '#ffffff',
            tintColor: '#64D2FF',
            headerIconColor: '#8e8e93',
            hintTextColor: '#8e8e93',
            hideWhenScrolling: false,
            onChangeText: (event) => handleQueryChange(event.nativeEvent.text),
            onCancelButtonPress: () => handleQueryChange(''),
          },
        }}
      />

      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.container}
      >
        {/* Auto-updating GPS card (only when picking Point A / active location) */}
        {!isRouteTargetMode && (
          <Pressable onPress={handleEnableAutoGps} disabled={gpsLoading}>
            <GlassCard interactive>
              <View style={styles.row}>
                <SymbolView
                  name="location.fill"
                  size={20}
                  tintColor={useAutoGps ? '#30D158' : COLORS.accent}
                />
                <View style={styles.rowText}>
                  <View style={styles.titleLine}>
                    <Text style={styles.rowTitle}>Posizione attuale</Text>
                    {useAutoGps && (
                      <View style={styles.activeBadge}>
                        <Text style={styles.activeBadgeText}>Auto</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.rowSubtitle}>
                    {gpsError ??
                      (useAutoGps
                        ? 'Si aggiorna ad ogni avvio e mentre ti sposti'
                        : 'Aggiorna GPS in automatico ad ogni avvio e spostamento')}
                  </Text>
                </View>
                {gpsLoading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : useAutoGps ? (
                  <SymbolView
                    name="checkmark.circle.fill"
                    size={20}
                    tintColor="#30D158"
                  />
                ) : null}
              </View>
            </GlassCard>
          </Pressable>
        )}

        {searching && (
          <View style={styles.searchingRow}>
            <ActivityIndicator size="small" color="#FFFFFF" />
            <Text style={styles.searchingText}>Cerco indirizzi e località...</Text>
          </View>
        )}

        {/* Search results with "+" save button like Apple Weather */}
        {results.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Risultati in Italia</Text>
            <GlassCard contentStyle={styles.listContent}>
              {results.map((item, idx) => {
                const saved = isSavedPoint(
                  item.point.latitude,
                  item.point.longitude
                );
                return (
                  <View
                    key={item.id}
                    style={[styles.listRow, idx > 0 && styles.listDivider]}
                  >
                    <Pressable
                      onPress={() => {
                        if (isRouteTargetMode) {
                          setRouteTarget(item.point);
                        } else {
                          setActiveLocation(item.point);
                        }
                        void Haptics.selectionAsync();
                        router.back();
                      }}
                      style={styles.resultMain}
                    >
                      <SymbolView
                        name="mappin.and.ellipse"
                        size={18}
                        tintColor="#64D2FF"
                      />
                      <View style={styles.rowText}>
                        <Text style={styles.rowTitle}>{item.name}</Text>
                        <Text style={styles.rowSubtitle} numberOfLines={2}>
                          {item.subtitle || formatCoords(item.point, 4)}
                        </Text>
                      </View>
                    </Pressable>

                    <Pressable
                      hitSlop={10}
                      onPress={() => {
                        if (!saved) {
                          addSpot(item.point.label || item.name, item.point);
                          void Haptics.notificationAsync(
                            Haptics.NotificationFeedbackType.Success
                          );
                        }
                      }}
                      style={styles.saveBtn}
                    >
                      <SymbolView
                        name={saved ? 'checkmark.circle.fill' : 'plus.circle.fill'}
                        size={22}
                        tintColor={saved ? '#30D158' : '#64D2FF'}
                      />
                    </Pressable>
                  </View>
                );
              })}
            </GlassCard>
          </View>
        )}

        {!searching && query.trim().length >= 3 && results.length === 0 && (
          <Text style={styles.emptyText}>
            Nessun indirizzo trovato. Prova con via, numero civico e comune (es. &quot;Via Roma 12, Amelia&quot;).
          </Text>
        )}

        {/* Saved locations (StudICI swipe-to-delete cards) */}
        {spots.length > 0 && results.length === 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Località salvate</Text>
            <View>
              {spots.map((spot) => {
                const isCurrent =
                  !isRouteTargetMode &&
                  !useAutoGps &&
                  Math.abs(activeLocation.latitude - spot.point.latitude) < 0.0005 &&
                  Math.abs(activeLocation.longitude - spot.point.longitude) < 0.0005;

                return (
                  <SwipeToDeleteCard
                    key={spot.id}
                    onPress={() => {
                      if (isRouteTargetMode) {
                        setRouteTarget({ ...spot.point, label: spot.name });
                      } else {
                        setActiveLocation({ ...spot.point, label: spot.name });
                      }
                      void Haptics.selectionAsync();
                      router.back();
                    }}
                    onDelete={() => removeSpot(spot.id)}
                  >
                    <GlassCard interactive>
                      <View style={styles.row}>
                        <SymbolView
                          name={
                            isCurrent ? 'checkmark.circle.fill' : 'mappin.circle.fill'
                          }
                          size={20}
                          tintColor={isCurrent ? '#30D158' : '#64D2FF'}
                        />
                        <View style={styles.rowText}>
                          <Text style={styles.rowTitle}>{spot.name}</Text>
                          <Text style={styles.rowSubtitle}>
                            {formatCoords(spot.point, 4)}
                          </Text>
                        </View>
                        <SymbolView
                          name="chevron.right"
                          size={13}
                          tintColor={COLORS.tertiaryLabel}
                        />
                      </View>
                    </GlassCard>
                  </SwipeToDeleteCard>
                );
              })}
            </View>
          </View>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: MODAL_BG,
  },
  container: {
    width: '100%',
    maxWidth: 700,
    alignSelf: 'center',
    padding: SPACING.lg,
    gap: SPACING.lg,
    paddingBottom: 40,
  },
  searchingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
  searchingText: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
  emptyText: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
    textAlign: 'center',
    paddingHorizontal: SPACING.md,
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
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  activeBadge: {
    backgroundColor: 'rgba(48, 209, 88, 0.2)',
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
  },
  activeBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#30D158',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  resultMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  saveBtn: {
    padding: 4,
  },
  listDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    ...TYPOGRAPHY.cardTitle,
    color: '#FFFFFF',
  },
  rowSubtitle: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
});
