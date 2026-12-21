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
  Marker,
  Polygon,
  UrlTile,
  type Region,
} from 'react-native-maps';
import {
  isLiquidGlassSupported,
  LiquidGlassContainerView,
  LiquidGlassView,
} from '@callstack/liquid-glass';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { WindMapOverlay } from '@/components/map/WindMapOverlay';
import { AnimatedAltitudeControl } from '@/components/ui/AnimatedAltitudeControl';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  computeRthPolygon,
  convertWind,
  degreesToCompass,
  formatCoords,
  formatWind,
  windUnitLabel,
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
  const setAutoGps = useSpotsStore((s) => s.setAutoGps);
  const addSpot = useSpotsStore((s) => s.addSpot);
  const removeSpot = useSpotsStore((s) => s.removeSpot);

  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [altitude, setAltitude] = useState<AltitudeAGL>(defaultAltitude);

  const {
    spec,
    verdict,
    currentHour,
    localStation,
    metar,
    limits,
  } = useFlightDashboard(altitude);

  const [rfEnabled, setRfEnabled] = useState(true);
  const [rthEnabled, setRthEnabled] = useState(true);
  const [windVectorsEnabled, setWindVectorsEnabled] = useState(true);
  const [radarEnabled, setRadarEnabled] = useState(false);
  const [hybridMap, setHybridMap] = useState(false);

  const [mapSize, setMapSize] = useState({ width: 390, height: 800 });
  const [mapRegion, setMapRegion] = useState<Region>({
    latitude: activeLocation.latitude,
    longitude: activeLocation.longitude,
    latitudeDelta: 0.06,
    longitudeDelta: 0.06,
  });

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
    const nextRegion: Region = {
      latitude: lat,
      longitude: lon,
      latitudeDelta: delta,
      longitudeDelta: delta,
    };
    setMapRegion(nextRegion);
    mapRef.current?.animateToRegion(nextRegion, 450);
  };

  // Automatically fly map camera when user picks a new location from Search or Home
  useEffect(() => {
    const key = `${activeLocation.latitude.toFixed(4)},${activeLocation.longitude.toFixed(4)}`;
    if (lastCameraKeyRef.current && lastCameraKeyRef.current !== key) {
      animateTo(activeLocation.latitude, activeLocation.longitude);
    }
    lastCameraKeyRef.current = key;
  }, [activeLocation.latitude, activeLocation.longitude]);

  const handleSelectCoord = async (
    latitude: number,
    longitude: number,
    opts?: { keepAutoGps?: boolean }
  ) => {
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
    setActiveLocation({ latitude, longitude, label }, opts);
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
      setAutoGps(true);
      await handleSelectCoord(pos.coords.latitude, pos.coords.longitude, {
        keepAutoGps: true,
      });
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

  // Project activeLocation + 1200 m radius to screen pixels (animated smoothly in WindMapOverlay)
  const windZoneScreen = useMemo(() => {
    const latDelta = Math.max(0.0005, mapRegion.latitudeDelta);
    const lonDelta = Math.max(0.0005, mapRegion.longitudeDelta);

    const relX =
      (activeLocation.longitude - (mapRegion.longitude - lonDelta / 2)) / lonDelta;
    const relY =
      (mapRegion.latitude + latDelta / 2 - activeLocation.latitude) / latDelta;

    const centerX = relX * mapSize.width;
    const centerY = relY * mapSize.height;

    const diameterDeg = 2400 / 111_320;
    const diameterPx = (diameterDeg / latDelta) * mapSize.height;

    return { centerX, centerY, diameterPx };
  }, [activeLocation, mapRegion, mapSize]);

  // Asymmetrical RTH upwind/downwind safe return envelope
  const rthEnvelope = useMemo(() => {
    if (!rthEnabled || wind?.directionDeg == null) return null;
    const maxSpeedKmh =
      spec?.maxHorizontalSpeedMs != null
        ? spec.maxHorizontalSpeedMs * 3.6
        : limits.maxHorizontalSpeedKmh ?? 55;
    const flightMin = spec?.maxFlightTimeMin ?? 30;
    return computeRthPolygon(
      activeLocation,
      wind.directionDeg,
      wind.speedKmh ?? 0,
      maxSpeedKmh,
      flightMin
    );
  }, [rthEnabled, wind, spec, limits.maxHorizontalSpeedKmh, activeLocation]);

  // Nearest live anemometer pin (localStation preferred, fallback to nearby METAR)
  const liveStationPin = useMemo(() => {
    if (
      localStation &&
      localStation.latitude != null &&
      localStation.longitude != null
    ) {
      return {
        latitude: localStation.latitude,
        longitude: localStation.longitude,
        title: `Anemometro · ${localStation.name}`,
        description: `${localStation.distanceKm} km · Vento ${formatWind(localStation.windKmh, windUnit)}${
          localStation.gustKmh != null
            ? ` / Raff. ${formatWind(localStation.gustKmh, windUnit)}`
            : ''
        }`,
      };
    }
    if (metar && metar.distanceKm <= 25) {
      const wKmh = metar.windKt != null ? metar.windKt * 1.852 : null;
      return {
        latitude: metar.station.latitude,
        longitude: metar.station.longitude,
        title: `METAR ${metar.station.icao} · ${metar.station.name}`,
        description: `${metar.distanceKm.toFixed(1)} km · Vento ${formatWind(wKmh, windUnit)}`,
      };
    }
    return null;
  }, [localStation, metar, windUnit]);

  const windSpeedDisp =
    wind?.speedKmh != null ? Math.round(convertWind(wind.speedKmh, windUnit)) : '—';

  return (
    <View
      style={styles.container}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0) setMapSize({ width, height });
      }}
    >
      <MapView
        ref={mapRef}
        style={styles.map}
        mapType={hybridMap ? 'hybrid' : 'standard'}
        showsUserLocation
        showsCompass
        initialRegion={mapRegion}
        onRegionChangeComplete={(reg) => setMapRegion(reg)}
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

        {/* 3D Terrain-aware Line-of-Sight Radio Coverage Polygon */}
        {rfEnabled && rfCoverage && rfCoverage.polygon.length >= 3 && (
          <Polygon
            coordinates={rfCoverage.polygon}
            strokeColor="rgba(48, 209, 88, 0.85)"
            fillColor="rgba(48, 209, 88, 0.13)"
            strokeWidth={2}
          />
        )}

        {/* Asymmetrical RTH Battery/Headwind Safe Return Envelope */}
        {rthEnvelope && rthEnvelope.polygon.length >= 3 && (
          <Polygon
            coordinates={rthEnvelope.polygon}
            strokeColor="rgba(255, 159, 10, 0.88)"
            fillColor="rgba(255, 159, 10, 0.08)"
            strokeWidth={1.8}
            lineDashPattern={[7, 5]}
          />
        )}

        {/* Live Weather Station / Anemometer Pin */}
        {liveStationPin && (
          <Marker
            coordinate={{
              latitude: liveStationPin.latitude,
              longitude: liveStationPin.longitude,
            }}
            title={liveStationPin.title}
            description={liveStationPin.description}
            pinColor="#FF9F0A"
          />
        )}

        {/* Active waypoint — Apple Weather circular wind pin lifted cleanly ABOVE the GPS dot */}
        <Marker
          coordinate={{
            latitude: activeLocation.latitude,
            longitude: activeLocation.longitude,
          }}
          anchor={{ x: 0.5, y: 1 }}
          centerOffset={{ x: 0, y: -38 }}
          tracksViewChanges={false}
        >
          <View style={styles.windPinWrap}>
            <View
              style={[
                styles.windPinBubble,
                { borderColor: '#FFFFFF', backgroundColor: statusColor as string },
              ]}
            >
              <Text style={styles.windPinDir}>
                {degreesToCompass(wind?.directionDeg ?? null)}
              </Text>
              <Text style={styles.windPinVal}>{windSpeedDisp}</Text>
              <Text style={styles.windPinUnit}>
                {windUnitLabel(windUnit).toUpperCase()}
              </Text>
            </View>
            <View style={styles.windPinPointer} />
          </View>
        </Marker>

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

      {/* Smoothly transitioning geographically anchored wind flow (no full-screen wash!) */}
      {windVectorsEnabled && wind?.directionDeg != null && (
        <WindMapOverlay
          windFromDeg={wind.directionDeg}
          windSpeedKmh={wind.speedKmh ?? 8}
          color={windColor}
          centerX={windZoneScreen.centerX}
          centerY={windZoneScreen.centerY}
          diameterPx={windZoneScreen.diameterPx}
        />
      )}

      {/* Native Callstack LiquidGlassContainerView: merges all 8 interactive LiquidGlassView buttons */}
      {isLiquidGlassSupported ? (
        <LiquidGlassContainerView spacing={16} style={styles.topControls}>
          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            style={styles.glassCircleBtn}
          >
            <Pressable
              onPress={() => router.push('/location-search')}
              style={styles.glassCirclePressable}
            >
              <SymbolView name="magnifyingglass" size={17} tintColor="#FFFFFF" />
            </Pressable>
          </LiquidGlassView>

          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            style={styles.glassCircleBtn}
          >
            <Pressable
              onPress={() => void handleCenterGps()}
              style={styles.glassCirclePressable}
            >
              <SymbolView name="location.fill" size={17} tintColor="#FFFFFF" />
            </Pressable>
          </LiquidGlassView>

          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            style={styles.glassCircleBtn}
          >
            <Pressable
              onPress={() => {
                setSpotName(activeLocation.label || '');
                setSaveModalVisible(true);
              }}
              style={styles.glassCirclePressable}
            >
              <SymbolView name="bookmark.fill" size={16} tintColor="#FFFFFF" />
            </Pressable>
          </LiquidGlassView>

          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            style={styles.glassCircleBtn}
          >
            <Pressable
              onPress={() => {
                setRfEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.glassCirclePressable}
            >
              <SymbolView
                name="antenna.radiowaves.left.and.right"
                size={16}
                tintColor={rfEnabled ? '#30D158' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
          </LiquidGlassView>

          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            style={styles.glassCircleBtn}
          >
            <Pressable
              onPress={() => {
                setRthEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.glassCirclePressable}
            >
              <SymbolView
                name="arrow.uturn.backward.circle.fill"
                size={16}
                tintColor={rthEnabled ? '#FF9F0A' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
          </LiquidGlassView>

          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            style={styles.glassCircleBtn}
          >
            <Pressable
              onPress={() => {
                setWindVectorsEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.glassCirclePressable}
            >
              <SymbolView
                name="wind"
                size={16}
                tintColor={windVectorsEnabled ? '#64D2FF' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
          </LiquidGlassView>

          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            style={styles.glassCircleBtn}
          >
            <Pressable
              onPress={() => {
                setRadarEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.glassCirclePressable}
            >
              <SymbolView
                name="cloud.rain.fill"
                size={16}
                tintColor={radarEnabled ? '#0A84FF' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
          </LiquidGlassView>

          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            style={styles.glassCircleBtn}
          >
            <Pressable
              onPress={() => {
                setHybridMap((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.glassCirclePressable}
            >
              <SymbolView
                name="globe.europe.africa.fill"
                size={16}
                tintColor={hybridMap ? '#64D2FF' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
          </LiquidGlassView>
        </LiquidGlassContainerView>
      ) : (
        <View style={styles.topControls}>
          <GlassCard style={styles.pillStack} contentStyle={styles.pillStackContent}>
            <Pressable
              onPress={() => router.push('/location-search')}
              style={styles.pillBtn}
            >
              <SymbolView name="magnifyingglass" size={17} tintColor="#FFFFFF" />
            </Pressable>
            <View style={styles.pillDivider} />
            <Pressable
              onPress={() => void handleCenterGps()}
              style={styles.pillBtn}
            >
              <SymbolView name="location.fill" size={17} tintColor="#FFFFFF" />
            </Pressable>
            <View style={styles.pillDivider} />
            <Pressable
              onPress={() => {
                setSpotName(activeLocation.label || '');
                setSaveModalVisible(true);
              }}
              style={styles.pillBtn}
            >
              <SymbolView name="bookmark.fill" size={16} tintColor="#FFFFFF" />
            </Pressable>
            <View style={styles.pillGroupDivider} />
            <Pressable
              onPress={() => {
                setRfEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="antenna.radiowaves.left.and.right"
                size={16}
                tintColor={rfEnabled ? '#30D158' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
            <View style={styles.pillDivider} />
            <Pressable
              onPress={() => {
                setRthEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="arrow.uturn.backward.circle.fill"
                size={16}
                tintColor={rthEnabled ? '#FF9F0A' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
            <View style={styles.pillDivider} />
            <Pressable
              onPress={() => {
                setWindVectorsEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="wind"
                size={16}
                tintColor={windVectorsEnabled ? '#64D2FF' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
            <View style={styles.pillDivider} />
            <Pressable
              onPress={() => {
                setRadarEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="cloud.rain.fill"
                size={16}
                tintColor={radarEnabled ? '#0A84FF' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
            <View style={styles.pillDivider} />
            <Pressable
              onPress={() => {
                setHybridMap((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="globe.europe.africa.fill"
                size={16}
                tintColor={hybridMap ? '#64D2FF' : 'rgba(255,255,255,0.45)'}
              />
            </Pressable>
          </GlassCard>
        </View>
      )}

      {toast && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      {/* Bottom floating telemetry card */}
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
                    ? 'Calcolo portata radio 3D...'
                    : rfCoverage
                      ? `Radio 3D: ${formatKm(rfCoverage.minRangeM)}–${formatKm(rfCoverage.maxRangeM)}${
                          rfCoverage.blockedDirectionsCount > 0
                            ? ` (${rfCoverage.blockedDirectionsCount} rilievi)`
                            : ' (libero)'
                        }`
                      : 'Radio 3D n/d'}
                </Text>
              )}

              {rthEnvelope && (
                <Text style={styles.rthLine}>
                  RTH sicuro: controvento {formatKm(rthEnvelope.upwindRangeM)} · a favore{' '}
                  {formatKm(rthEnvelope.downwindRangeM)}
                </Text>
              )}

              {radarEnabled && (
                <Text style={styles.radarLine}>
                  {radar
                    ? `Radar pioggia live · ${new Date(radar.updatedAtMs).toLocaleTimeString('it-IT', {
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
            Tieni premuto sulla mappa per spostare il punto · Verde = Radio 3D · Arancio = RTH sicuro.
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
  windPinWrap: {
    alignItems: 'center',
  },
  windPinBubble: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
  },
  windPinDir: {
    fontSize: 9,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.9)',
    lineHeight: 11,
  },
  windPinVal: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    lineHeight: 20,
  },
  windPinUnit: {
    fontSize: 7.5,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.88)',
    lineHeight: 9,
  },
  windPinPointer: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 7,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#FFFFFF',
    marginTop: -1,
  },
  topControls: {
    position: 'absolute',
    top: 58,
    right: SPACING.md,
    alignItems: 'flex-end',
    gap: 4,
  },
  glassCircleBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    overflow: 'hidden',
  },
  glassCirclePressable: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillStack: {
    borderRadius: 22,
  },
  pillStackContent: {
    padding: 0,
    width: 44,
    alignItems: 'center',
  },
  pillBtn: {
    width: 44,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillDivider: {
    width: 24,
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  pillGroupDivider: {
    width: 28,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.32)',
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
    gap: 7,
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
  rthLine: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FF9F0A',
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
