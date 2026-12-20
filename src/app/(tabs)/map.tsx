import React, { useRef, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import MapView, { Circle, Marker, UrlTile } from 'react-native-maps';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import { formatCoords, formatWind } from '@/domain';
import { useFlightDashboard, useLiveRadar } from '@/hooks';
import { openDFlightForPoint } from '@/lib/links';
import { useSettingsStore } from '@/store/settings';
import { useSpotsStore } from '@/store/spots';
import { COLORS, RADIUS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

export default function MapScreen() {
  const mapRef = useRef<MapView>(null);
  const activeLocation = useSpotsStore((s) => s.activeLocation);
  const spots = useSpotsStore((s) => s.spots);
  const setActiveLocation = useSpotsStore((s) => s.setActiveLocation);
  const addSpot = useSpotsStore((s) => s.addSpot);
  const removeSpot = useSpotsStore((s) => s.removeSpot);

  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const { verdict, currentHour } = useFlightDashboard(defaultAltitude);

  const [radarEnabled, setRadarEnabled] = useState(true);
  const { data: radar } = useLiveRadar(radarEnabled);
  const [saveModalVisible, setSaveModalVisible] = useState(false);
  const [spotName, setSpotName] = useState('');
  const [spotNotes, setSpotNotes] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const animateTo = (lat: number, lon: number) => {
    mapRef.current?.animateToRegion(
      {
        latitude: lat,
        longitude: lon,
        latitudeDelta: 0.04,
        longitudeDelta: 0.04,
      },
      450
    );
  };

  const handleSelectCoord = async (latitude: number, longitude: number) => {
    let label = formatCoords({ latitude, longitude }, 4);
    try {
      const rev = await Location.reverseGeocodeAsync({ latitude, longitude });
      const p = rev[0];
      if (p) {
        const city = p.city || p.subregion || p.name;
        if (city) label = city;
      }
    } catch {
      // Keep coordinates label
    }
    setActiveLocation({ latitude, longitude, label });
    if (hapticsEnabled) void Haptics.selectionAsync();
  };

  const handleCenterGps = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permesso negato', 'Abilita la posizione nelle impostazioni iOS.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      animateTo(pos.coords.latitude, pos.coords.longitude);
      await handleSelectCoord(pos.coords.latitude, pos.coords.longitude);
    } catch {
      Alert.alert('GPS', 'Impossibile rilevare la posizione attuale.');
    }
  };

  const handleOpenDFlight = async () => {
    const coords = await openDFlightForPoint(activeLocation);
    showToast(`Coordinate copiate (${coords}) · Aperto D-Flight`);
  };

  const handleSaveSpot = () => {
    const trimmed = spotName.trim();
    if (!trimmed) return;
    addSpot(trimmed, activeLocation, spotNotes);
    setSpotName('');
    setSpotNotes('');
    setSaveModalVisible(false);
    if (hapticsEnabled) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    showToast(`Spot "${trimmed}" salvato`);
  };

  const statusColor = verdict ? STATUS_COLORS[verdict.status].solid : COLORS.accent;
  const wind = currentHour?.wind[defaultAltitude];

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={styles.map}
        showsUserLocation
        showsCompass
        initialRegion={{
          latitude: activeLocation.latitude,
          longitude: activeLocation.longitude,
          latitudeDelta: 0.08,
          longitudeDelta: 0.08,
        }}
        onLongPress={(e) => {
          const { latitude, longitude } = e.nativeEvent.coordinate;
          void handleSelectCoord(latitude, longitude);
        }}
      >
        {radarEnabled && radar && (
          <UrlTile
            urlTemplate={radar.tileUrlTemplate}
            maximumZ={7}
            flipY={false}
            opacity={0.62}
            zIndex={1}
          />
        )}

        <Circle
          center={{
            latitude: activeLocation.latitude,
            longitude: activeLocation.longitude,
          }}
          radius={500}
          strokeColor="rgba(10, 132, 255, 0.75)"
          fillColor="rgba(10, 132, 255, 0.14)"
          strokeWidth={1.5}
        />

        <Marker
          draggable
          coordinate={{
            latitude: activeLocation.latitude,
            longitude: activeLocation.longitude,
          }}
          title={activeLocation.label || 'Punto di volo'}
          description="Trascina per cambiare punto meteo"
          pinColor={statusColor as string}
          onDragEnd={(e) => {
            const { latitude, longitude } = e.nativeEvent.coordinate;
            void handleSelectCoord(latitude, longitude);
          }}
        />

        {spots.map((spot) => (
          <Marker
            key={spot.id}
            coordinate={{
              latitude: spot.point.latitude,
              longitude: spot.point.longitude,
            }}
            title={spot.name}
            description={spot.notes || formatCoords(spot.point, 4)}
            pinColor="#5E5CE6"
            onPress={() => {
              setActiveLocation({ ...spot.point, label: spot.name });
              if (hapticsEnabled) void Haptics.selectionAsync();
            }}
          />
        ))}
      </MapView>

      {/* Top right quick action buttons */}
      <View style={styles.topControls}>
        <Pressable
          onPress={() => router.push('/location-search')}
          style={styles.iconBtn}
        >
          <SymbolView name="magnifyingglass" size={18} tintColor="#FFFFFF" />
        </Pressable>
        <Pressable onPress={() => void handleCenterGps()} style={styles.iconBtn}>
          <SymbolView name="location.fill" size={18} tintColor="#FFFFFF" />
        </Pressable>
        <Pressable
          onPress={() => {
            setRadarEnabled((v) => !v);
            if (hapticsEnabled) void Haptics.selectionAsync();
          }}
          style={[styles.iconBtn, radarEnabled && styles.iconBtnActive]}
        >
          <SymbolView name="cloud.rain.fill" size={18} tintColor="#FFFFFF" />
        </Pressable>
        <Pressable
          onPress={() => {
            setSpotName(activeLocation.label || '');
            setSaveModalVisible(true);
          }}
          style={styles.iconBtn}
        >
          <SymbolView name="bookmark.fill" size={18} tintColor="#FFFFFF" />
        </Pressable>
      </View>

      {toast && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      {/* Bottom floating info card */}
      <View style={styles.bottomSheet}>
        <GlassCard contentStyle={styles.sheetContent}>
          <View style={styles.sheetTop}>
            <View style={styles.sheetInfo}>
              <View style={styles.titleRow}>
                <View style={[styles.dot, { backgroundColor: statusColor }]} />
                <Text style={styles.spotTitle} numberOfLines={1}>
                  {activeLocation.label || formatCoords(activeLocation, 4)}
                </Text>
              </View>
              <Text style={styles.coords}>
                {formatCoords(activeLocation, 5)} · Raggio 500 m VLOS
                {radarEnabled && radar
                  ? ` · Radar ${new Date(radar.updatedAtMs).toLocaleTimeString('it-IT', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}`
                  : ''}
              </Text>
              {wind && (
                <Text style={styles.quickMeteo}>
                  A {defaultAltitude} m: vento {formatWind(wind.speedKmh, windUnit)} ·
                  raffiche {formatWind(wind.gustKmh, windUnit)}
                </Text>
              )}
            </View>

            <Pressable
              onPress={() => void handleOpenDFlight()}
              style={styles.dflightBtn}
            >
              <SymbolView name="shield.checkered" size={16} tintColor="#FFFFFF" />
              <Text style={styles.dflightText}>D-Flight</Text>
            </Pressable>
          </View>

          {spots.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.spotsScroll}
            >
              {spots.map((spot) => (
                <Pressable
                  key={spot.id}
                  onPress={() => {
                    setActiveLocation({ ...spot.point, label: spot.name });
                    animateTo(spot.point.latitude, spot.point.longitude);
                    if (hapticsEnabled) void Haptics.selectionAsync();
                  }}
                  onLongPress={() => {
                    Alert.alert(
                      'Elimina spot',
                      `Vuoi rimuovere "${spot.name}" dagli spot salvati?`,
                      [
                        { text: 'Annulla', style: 'cancel' },
                        {
                          text: 'Elimina',
                          style: 'destructive',
                          onPress: () => removeSpot(spot.id),
                        },
                      ]
                    );
                  }}
                  style={styles.spotChip}
                >
                  <SymbolView name="mappin.circle.fill" size={14} tintColor={COLORS.teal} />
                  <Text style={styles.spotChipText}>{spot.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          <Text style={styles.disclaimer}>
            Tieni premuto sulla mappa o trascina il pin. Unico riferimento legale spazio aereo: ENAC / D-Flight.
          </Text>
        </GlassCard>
      </View>

      {/* Save spot modal */}
      <Modal
        visible={saveModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSaveModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <GlassCard style={styles.modalCard}>
            <Text style={styles.modalTitle}>Salva spot di volo</Text>
            <Text style={styles.modalCoords}>{formatCoords(activeLocation, 5)}</Text>

            <TextInput
              style={styles.modalInput}
              value={spotName}
              onChangeText={setSpotName}
              placeholder="Nome spot (es. Monte Cucco)"
              placeholderTextColor={COLORS.tertiaryLabel as string}
              autoFocus
            />
            <TextInput
              style={styles.modalInput}
              value={spotNotes}
              onChangeText={setSpotNotes}
              placeholder="Note opzionali (es. parcheggio, ostacoli)"
              placeholderTextColor={COLORS.tertiaryLabel as string}
            />

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setSaveModalVisible(false)}
                style={styles.modalCancel}
              >
                <Text style={styles.modalCancelText}>Annulla</Text>
              </Pressable>
              <Pressable onPress={handleSaveSpot} style={styles.modalSave}>
                <Text style={styles.modalSaveText}>Salva</Text>
              </Pressable>
            </View>
          </GlassCard>
        </View>
      </Modal>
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
  topControls: {
    position: 'absolute',
    top: 64,
    right: SPACING.md,
    gap: SPACING.sm,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(15, 22, 34, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnActive: {
    backgroundColor: '#0A84FF',
  },
  toast: {
    position: 'absolute',
    top: 66,
    left: SPACING.lg,
    right: 72,
    backgroundColor: 'rgba(15, 22, 34, 0.92)',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
  },
  toastText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  bottomSheet: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    bottom: 98,
  },
  sheetContent: {
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  sheetTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  sheetInfo: {
    flex: 1,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  spotTitle: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
    flex: 1,
  },
  coords: {
    fontSize: 11,
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
  },
  quickMeteo: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.label,
  },
  dflightBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#0A84FF',
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  dflightText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  spotsScroll: {
    gap: SPACING.xs,
  },
  spotChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(128,128,128,0.16)',
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  spotChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.label,
  },
  disclaimer: {
    fontSize: 10,
    color: COLORS.tertiaryLabel,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  modalCard: {
    width: '100%',
  },
  modalTitle: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
    marginBottom: 4,
  },
  modalCoords: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
    marginBottom: SPACING.md,
  },
  modalInput: {
    backgroundColor: COLORS.tertiaryBackground,
    color: COLORS.label,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    marginBottom: SPACING.sm,
    ...TYPOGRAPHY.body,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: SPACING.md,
    marginTop: SPACING.sm,
  },
  modalCancel: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  modalCancelText: {
    ...TYPOGRAPHY.body,
    color: COLORS.secondaryLabel,
  },
  modalSave: {
    backgroundColor: '#0A84FF',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.sm,
  },
  modalSaveText: {
    ...TYPOGRAPHY.body,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
