import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import MapView, {
  Circle,
  Marker,
  Polygon,
  UrlTile,
} from 'react-native-maps';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { WindMapOverlay } from '@/components/map/WindMapOverlay';
import { AnimatedAltitudeControl } from '@/components/ui/AnimatedAltitudeControl';
import { GlassCard } from '@/components/ui/GlassCard';
import IT_AIRPORTS from '@/data/it-metar-stations.json';
import {
  degreesToCompass,
  formatCoords,
  formatWind,
  haversineKm,
  type AltitudeAGL,
} from '@/domain';
import { useFlightDashboard, useLiveRadar, useTerrainRfRange } from '@/hooks';
import { openDFlightForPoint } from '@/lib/links';
import { useSettingsStore } from '@/store/settings';
import { useSpotsStore } from '@/store/spots';
import { COLORS, RADIUS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

function formatKm(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;
}

export default function MapScreen() {
  const mapRef = useRef<MapView>(null);
  const lastCameraKeyRef = useRef<string>('');

  const activeLocation = useSpotsStore((s) => s.activeLocation);
  const spots = useSpotsStore((s) => s.spots);
  const setActiveLocation = useSpotsStore((s) => s.setActiveLocation);
  const addSpot = useSpotsStore((s) => s.addSpot);
  const removeSpot = useSpotsStore((s) => s.removeSpot);

  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [altitude, setAltitude] = useState<AltitudeAGL>(defaultAltitude);

  const { verdict, currentHour, limits } = useFlightDashboard(altitude);

  const [rfEnabled, setRfEnabled] = useState(true);
  const [windVectorsEnabled, setWindVectorsEnabled] = useState(true);
  const [airportsEnabled, setAirportsEnabled] = useState(true);
  const [radarEnabled, setRadarEnabled] = useState(false);
  const [hybridMap, setHybridMap] = useState(false);

  const { data: radar } = useLiveRadar(radarEnabled);
  const { data: rfCoverage, isFetching: rfLoading } = useTerrainRfRange(
    activeLocation,
    altitude,
    rfEnabled
  );

  const [saveModalVisible, setSaveModalVisible] = useState(false);
  const [spotName, setSpotName] = useState('');
  const [spotNotes, setSpotNotes] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const animateTo = (lat: number, lon: number, delta = 0.055) => {
    mapRef.current?.animateToRegion(
      {
        latitude: lat,
        longitude: lon,
        latitudeDelta: delta,
        longitudeDelta: delta,
      },
      450
    );
  };

  // Automatically fly map camera when user picks a new location from Search or Home
  useEffect(() => {
    const key = `${activeLocation.latitude.toFixed(4)},${activeLocation.longitude.toFixed(4)}`;
    if (lastCameraKeyRef.current && lastCameraKeyRef.current !== key) {
      animateTo(activeLocation.latitude, activeLocation.longitude);
    }
    lastCameraKeyRef.current = key;
  }, [activeLocation.latitude, activeLocation.longitude]);

  const handleSelectCoord = async (latitude: number, longitude: number) => {
    let label = formatCoords({ latitude, longitude }, 4);
    try {
      const rev = await Location.reverseGeocodeAsync({ latitude, longitude });
      const p = rev[0];
      if (p) {
        const street = p.street
          ? p.streetNumber
            ? `${p.street} ${p.streetNumber}`
            : p.street
          : null;
        const city = p.city || p.subregion || p.name;
        if (street && city) label = `${street}, ${city}`;
        else if (city) label = city;
      }
    } catch {
      // Keep coordinates label
    }
    setActiveLocation({ latitude, longitude, label });
    if (hapticsEnabled) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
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
  const wind = currentHour?.wind[altitude];

  const windColor = useMemo(() => {
    if (!wind?.speedKmh) return '#64D2FF';
    const gst = wind.gustKmh ?? wind.speedKmh;
    if (gst >= limits.maxGustKmh || wind.speedKmh >= limits.maxWindKmh) {
      return STATUS_COLORS.NO_GO.solid;
    }
    if (
      gst >= limits.maxGustKmh * limits.cautionRatio ||
      wind.speedKmh >= limits.maxWindKmh * limits.cautionRatio
    ) {
      return STATUS_COLORS.CAUTION.solid;
    }
    return '#64D2FF';
  }, [wind, limits]);

  const nearbyAirports = useMemo(() => {
    if (!airportsEnabled) return [];
    return IT_AIRPORTS.filter(
      (a) =>
        haversineKm(activeLocation, {
          latitude: a.latitude,
          longitude: a.longitude,
        }) <= 45
    );
  }, [airportsEnabled, activeLocation]);

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={styles.map}
        mapType={hybridMap ? 'hybrid' : 'standard'}
        showsUserLocation
        showsCompass
        initialRegion={{
          latitude: activeLocation.latitude,
          longitude: activeLocation.longitude,
          latitudeDelta: 0.06,
          longitudeDelta: 0.06,
        }}
        onLongPress={(e) => {
          const { latitude, longitude } = e.nativeEvent.coordinate;
          void handleSelectCoord(latitude, longitude);
        }}
      >
        {radarEnabled && radar && (
          <UrlTile
            urlTemplate={radar.tileUrlTemplate}
            maximumNativeZ={7}
            maximumZ={18}
            tileSize={256}
            flipY={false}
            opacity={0.7}
            zIndex={1}
          />
        )}

        {/* 3D Terrain-aware Line-of-Sight Radio Coverage Polygon (clips on hills/mountains) */}
        {rfEnabled && rfCoverage && rfCoverage.polygon.length >= 3 && (
          <Polygon
            coordinates={rfCoverage.polygon}
            strokeColor="rgba(48, 209, 88, 0.85)"
            fillColor="rgba(48, 209, 88, 0.14)"
            strokeWidth={2}
          />
        )}

        {/* Nearby Italian airport 5 km ATZ awareness rings (reference only, check D-Flight) */}
        {nearbyAirports.map((airport) => (
          <React.Fragment key={airport.icao}>
            <Circle
              center={{
                latitude: airport.latitude,
                longitude: airport.longitude,
              }}
              radius={5000}
              strokeColor="rgba(255, 69, 58, 0.72)"
              fillColor="rgba(255, 69, 58, 0.12)"
              strokeWidth={1.5}
              lineDashPattern={[6, 4]}
            />
            <Marker
              coordinate={{
                latitude: airport.latitude,
                longitude: airport.longitude,
              }}
              title={`${airport.icao} · ${airport.name}`}
              description="Zona aeroportuale (ATZ 5 km) — verifica su D-Flight"
              pinColor="#FF453A"
            />
          </React.Fragment>
        ))}

        {/* Active waypoint pin — moved ONLY via long press on the map */}
        <Marker
          coordinate={{
            latitude: activeLocation.latitude,
            longitude: activeLocation.longitude,
          }}
          title={activeLocation.label || 'Punto di volo'}
          description="Tieni premuto sulla mappa per spostare"
          pinColor={statusColor as string}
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

      {/* Apple Weather–style animated flowing wind streamlines over the map */}
      {windVectorsEnabled && wind?.directionDeg != null && (
        <WindMapOverlay
          windFromDeg={wind.directionDeg}
          windSpeedKmh={wind.speedKmh ?? 8}
          color={windColor}
        />
      )}

      {/* Top right interactive layer controls */}
      <View style={styles.topControls}>
        <Pressable
          onPress={() => router.push('/location-search')}
          style={styles.iconBtn}
        >
          <SymbolView name="magnifyingglass" size={17} tintColor="#FFFFFF" />
        </Pressable>
        <Pressable onPress={() => void handleCenterGps()} style={styles.iconBtn}>
          <SymbolView name="location.fill" size={17} tintColor="#FFFFFF" />
        </Pressable>
        <Pressable
          onPress={() => {
            setRfEnabled((v) => !v);
            if (hapticsEnabled) void Haptics.selectionAsync();
          }}
          style={[styles.iconBtn, rfEnabled && styles.iconBtnRf]}
        >
          <SymbolView
            name="antenna.radiowaves.left.and.right"
            size={17}
            tintColor="#FFFFFF"
          />
        </Pressable>
        <Pressable
          onPress={() => {
            setWindVectorsEnabled((v) => !v);
            if (hapticsEnabled) void Haptics.selectionAsync();
          }}
          style={[styles.iconBtn, windVectorsEnabled && styles.iconBtnActive]}
        >
          <SymbolView name="wind" size={17} tintColor="#FFFFFF" />
        </Pressable>
        <Pressable
          onPress={() => {
            setRadarEnabled((v) => !v);
            if (hapticsEnabled) void Haptics.selectionAsync();
          }}
          style={[styles.iconBtn, radarEnabled && styles.iconBtnActive]}
        >
          <SymbolView name="cloud.rain.fill" size={17} tintColor="#FFFFFF" />
        </Pressable>
        <Pressable
          onPress={() => {
            setAirportsEnabled((v) => !v);
            if (hapticsEnabled) void Haptics.selectionAsync();
          }}
          style={[styles.iconBtn, airportsEnabled && styles.iconBtnAirport]}
        >
          <SymbolView name="airplane" size={16} tintColor="#FFFFFF" />
        </Pressable>
        <Pressable
          onPress={() => {
            setHybridMap((v) => !v);
            if (hapticsEnabled) void Haptics.selectionAsync();
          }}
          style={[styles.iconBtn, hybridMap && styles.iconBtnActive]}
        >
          <SymbolView name="globe.europe.africa.fill" size={17} tintColor="#FFFFFF" />
        </Pressable>
        <Pressable
          onPress={() => {
            setSpotName(activeLocation.label || '');
            setSaveModalVisible(true);
          }}
          style={styles.iconBtn}
        >
          <SymbolView name="bookmark.fill" size={17} tintColor="#FFFFFF" />
        </Pressable>
      </View>

      {toast && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      {/* Bottom floating telemetry + RF range card */}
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

              {wind && (
                <Text style={styles.quickMeteo}>
                  A {altitude} m: vento {formatWind(wind.speedKmh, windUnit)}{' '}
                  {degreesToCompass(wind.directionDeg)} · raffiche{' '}
                  {formatWind(wind.gustKmh, windUnit)}
                </Text>
              )}

              {rfEnabled && (
                <Text style={styles.rfLine}>
                  {rfLoading && !rfCoverage
                    ? 'Calcolo portata radio 3D sul terreno...'
                    : rfCoverage
                      ? `Portata radio 3D: ${formatKm(rfCoverage.minRangeM)} – ${formatKm(rfCoverage.maxRangeM)}${
                          rfCoverage.blockedDirectionsCount > 0
                            ? ` · ${rfCoverage.blockedDirectionsCount} direzioni schermate`
                            : ' · orizzonte libero'
                        }`
                      : 'Portata radio 3D non disponibile'}
                </Text>
              )}

              {radarEnabled && (
                <Text style={styles.radarLine}>
                  {radar
                    ? `Radar pioggia live · aggiornato alle ${new Date(radar.updatedAtMs).toLocaleTimeString('it-IT', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}`
                    : 'Carico radar pioggia live...'}
                </Text>
              )}
            </View>

            <Pressable
              onPress={() => void handleOpenDFlight()}
              style={styles.dflightBtn}
            >
              <SymbolView name="shield.checkered" size={15} tintColor="#FFFFFF" />
              <Text style={styles.dflightText}>D-Flight</Text>
            </Pressable>
          </View>

          <AnimatedAltitudeControl
            value={altitude}
            onChange={setAltitude}
            hapticsEnabled={hapticsEnabled}
          />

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
                  <SymbolView
                    name="mappin.circle.fill"
                    size={14}
                    tintColor={COLORS.teal}
                  />
                  <Text style={styles.spotChipText}>{spot.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          <Text style={styles.disclaimer}>
            Tieni premuto sulla mappa per spostare il punto · Area verde = portata radio 3D a {altitude} m.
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
    top: 60,
    right: SPACING.md,
    gap: 8,
  },
  iconBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(15, 22, 34, 0.84)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  iconBtnActive: {
    backgroundColor: '#0A84FF',
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  iconBtnRf: {
    backgroundColor: '#248A3D',
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  iconBtnAirport: {
    backgroundColor: '#C9342B',
    borderColor: 'rgba(255, 255, 255, 0.35)',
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
    gap: 3,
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
  quickMeteo: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  rfLine: {
    fontSize: 11,
    fontWeight: '600',
    color: '#30D158',
    fontVariant: ['tabular-nums'],
  },
  radarLine: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64D2FF',
    fontVariant: ['tabular-nums'],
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
    backgroundColor: 'rgba(128,128,128,0.18)',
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
