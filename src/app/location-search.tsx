import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { searchLocationsItaly, type GeocodingResult } from '@/api';
import { GlassCard } from '@/components/ui/GlassCard';
import { formatCoords } from '@/domain';
import { useSpotsStore } from '@/store/spots';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '@/theme';

export default function LocationSearchModal() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodingResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const setActiveLocation = useSpotsStore((s) => s.setActiveLocation);
  const spots = useSpotsStore((s) => s.spots);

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
    }, 300);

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

  const handleUseGps = async () => {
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
          const city = place.city || place.subregion || place.name;
          const region = place.region;
          if (city) {
            label = region && region !== city ? `${city}, ${region}` : city;
          }
        }
      } catch {
        // Keep fallback label
      }

      setActiveLocation({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        elevationM: pos.coords.altitude ?? undefined,
        label,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch {
      setGpsError('Impossibile ottenere la posizione GPS attuale.');
    } finally {
      setGpsLoading(false);
    }
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.container}
    >
      <View style={styles.searchBox}>
        <SymbolView name="magnifyingglass" size={18} tintColor={COLORS.secondaryLabel} />
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={handleQueryChange}
          placeholder="Cerca comune o località in Italia..."
          placeholderTextColor={COLORS.tertiaryLabel as string}
          autoFocus
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        {searching && <ActivityIndicator size="small" />}
      </View>

      <Pressable onPress={handleUseGps} disabled={gpsLoading}>
        <GlassCard interactive>
          <View style={styles.row}>
            <SymbolView name="location.fill" size={20} tintColor={COLORS.accent} />
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Usa posizione GPS attuale</Text>
              <Text style={styles.rowSubtitle}>
                {gpsError ?? 'Rileva coordinate e quota del punto in cui ti trovi'}
              </Text>
            </View>
            {gpsLoading && <ActivityIndicator size="small" />}
          </View>
        </GlassCard>
      </Pressable>

      {results.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Risultati in Italia</Text>
          <GlassCard contentStyle={styles.listContent}>
            {results.map((item, idx) => (
              <Pressable
                key={item.id}
                onPress={() => {
                  setActiveLocation(item.point);
                  void Haptics.selectionAsync();
                  router.back();
                }}
                style={[styles.listRow, idx > 0 && styles.listDivider]}
              >
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{item.name}</Text>
                  <Text style={styles.rowSubtitle}>
                    {item.subtitle || formatCoords(item.point, 3)}
                  </Text>
                </View>
                <SymbolView
                  name="chevron.right"
                  size={14}
                  tintColor={COLORS.tertiaryLabel}
                />
              </Pressable>
            ))}
          </GlassCard>
        </View>
      )}

      {spots.length > 0 && results.length === 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>I tuoi spot salvati</Text>
          <GlassCard contentStyle={styles.listContent}>
            {spots.map((spot, idx) => (
              <Pressable
                key={spot.id}
                onPress={() => {
                  setActiveLocation({ ...spot.point, label: spot.name });
                  void Haptics.selectionAsync();
                  router.back();
                }}
                style={[styles.listRow, idx > 0 && styles.listDivider]}
              >
                <SymbolView name="mappin.circle.fill" size={20} tintColor={COLORS.teal} />
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{spot.name}</Text>
                  <Text style={styles.rowSubtitle}>{formatCoords(spot.point, 4)}</Text>
                </View>
              </Pressable>
            ))}
          </GlassCard>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: SPACING.lg,
    gap: SPACING.lg,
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
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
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
    color: COLORS.label,
  },
  rowSubtitle: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
});
