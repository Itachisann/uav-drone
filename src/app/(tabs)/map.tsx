import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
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
  Polyline,
  UrlTile,
  type Region,
} from 'react-native-maps';
import Svg, {
  Circle as SvgCircle,
  Defs,
  LinearGradient as SvgLinearGradient,
  Path,
  Stop,
} from 'react-native-svg';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import {
  isLiquidGlassSupported,
  LiquidGlassContainerView,
  LiquidGlassView,
} from '@callstack/liquid-glass';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { MapWindCompass } from '@/components/map/MapWindCompass';
import {
  WindMapOverlay,
  windSpeedToColor,
} from '@/components/map/WindMapOverlay';
import { AnimatedAltitudeControl } from '@/components/ui/AnimatedAltitudeControl';
import { GlassCard } from '@/components/ui/GlassCard';
import { LiquidGlassButton } from '@/components/ui/LiquidGlassButton';
import {
  computeDailySun,
  computeRthPolygon,
  convertWind,
  degreesToCompass,
  destinationPoint,
  formatCoords,
  formatLocalIsoMinute,
  formatWind,
  solarAzimuthDeg,
  solarElevationDeg,
  windUnitLabel,
  type AltitudeAGL,
} from '@/domain';
import { useFlightDashboard, useLiveRadar, useTerrainRfRange } from '@/hooks';
import { useDeviceHeading } from '@/hooks/useDeviceHeading';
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
    nowMs,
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
  const [sunOverlayEnabled, setSunOverlayEnabled] = useState(true);
  const [radarEnabled, setRadarEnabled] = useState(false);
  const [hybridMap, setHybridMap] = useState(false);
  const [compassNorthUp, setCompassNorthUp] = useState(false);
  const [userCoords, setUserCoords] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const { headingDeg, unwrappedHeadingSV } = useDeviceHeading();
  const mapHeadingSV = useSharedValue(0);

  useEffect(() => {
    let active = true;
    let sub: Location.LocationSubscription | null = null;

    async function startWatch() {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted' || !active) return;

        const last = await Location.getLastKnownPositionAsync();
        if (active && last) {
          setUserCoords((prev) =>
            prev ?? {
              latitude: last.coords.latitude,
              longitude: last.coords.longitude,
            }
          );
        }

        sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 3,
            timeInterval: 2000,
          },
          (pos) => {
            if (!active) return;
            setUserCoords({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            });
          }
        );
      } catch {
        // Ignore GPS errors gracefully
      }
    }

    void startWatch();

    return () => {
      active = false;
      sub?.remove();
    };
  }, []);

  const gpsBeamAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { rotate: `${unwrappedHeadingSV.get() - mapHeadingSV.get()}deg` },
    ],
  }));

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
      setUserCoords({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      });
      mapRef.current?.animateCamera(
        {
          center: {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          },
          heading: 0,
          pitch: 0,
        },
        { duration: 450 }
      );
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

  const windColor = useMemo(
    () => windSpeedToColor(wind?.speedKmh ?? 0),
    [wind?.speedKmh]
  );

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
  const windGustDisp =
    wind?.gustKmh != null ? Math.round(convertWind(wind.gustKmh, windUnit)) : null;

  const solarOverlay = useMemo(() => {
    if (!sunOverlayEnabled) return null;
    const todayIso = formatLocalIsoMinute(nowMs).slice(0, 10);
    const dailySun = computeDailySun(activeLocation, todayIso);
    const currentAz = solarAzimuthDeg(activeLocation, nowMs);
    const currentElev = solarElevationDeg(activeLocation, nowMs);
    const sunriseAz = solarAzimuthDeg(activeLocation, dailySun.sunrise);
    const sunsetAz = solarAzimuthDeg(activeLocation, dailySun.sunset);
    const rayLenM = 1500;

    const fmtTime = (ms: number) =>
      new Date(ms).toLocaleTimeString('it-IT', {
        hour: '2-digit',
        minute: '2-digit',
      });

    return {
      currentAz,
      currentElev,
      sunriseAz,
      sunsetAz,
      sunriseTime: fmtTime(dailySun.sunrise),
      sunsetTime: fmtTime(dailySun.sunset),
      sunEnd: destinationPoint(activeLocation, currentAz, rayLenM),
      sunriseEnd: destinationPoint(activeLocation, sunriseAz, rayLenM),
      sunsetEnd: destinationPoint(activeLocation, sunsetAz, rayLenM),
    };
  }, [sunOverlayEnabled, nowMs, activeLocation]);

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
        showsUserLocation={false}
        showsCompass={false}
        initialRegion={mapRegion}
        onRegionChangeComplete={(reg) => {
          setMapRegion(reg);
          mapRef.current
            ?.getCamera()
            .then((cam) => {
              if (typeof cam.heading === 'number') {
                mapHeadingSV.set(cam.heading);
              }
            })
            .catch(() => undefined);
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

        {/* Solar Azimuth Overlay: Sunrise, Sunset, and Live Sun direction rays */}
        {solarOverlay && (
          <>
            <Polyline
              coordinates={[activeLocation, solarOverlay.sunriseEnd]}
              strokeColor="rgba(255, 214, 10, 0.65)"
              strokeWidth={1.8}
              lineDashPattern={[6, 5]}
            />
            <Polyline
              coordinates={[activeLocation, solarOverlay.sunsetEnd]}
              strokeColor="rgba(255, 105, 50, 0.72)"
              strokeWidth={1.8}
              lineDashPattern={[6, 5]}
            />
            {solarOverlay.currentElev > 0 && (
              <Polyline
                coordinates={[activeLocation, solarOverlay.sunEnd]}
                strokeColor="#FFD60A"
                strokeWidth={3}
              />
            )}
            <Marker
              coordinate={solarOverlay.sunriseEnd}
              anchor={{ x: 0.5, y: 0.5 }}
              tracksViewChanges={false}
              pointerEvents="none"
            >
              <View style={[styles.sunBadge, styles.sunriseBadge]}>
                <SymbolView name="sunrise.fill" size={12} tintColor="#FFD60A" />
              </View>
            </Marker>
            <Marker
              coordinate={solarOverlay.sunsetEnd}
              anchor={{ x: 0.5, y: 0.5 }}
              tracksViewChanges={false}
              pointerEvents="none"
            >
              <View style={[styles.sunBadge, styles.sunsetBadge]}>
                <SymbolView name="sunset.fill" size={12} tintColor="#FF7A3D" />
              </View>
            </Marker>
            {solarOverlay.currentElev > 0 && (
              <Marker
                coordinate={solarOverlay.sunEnd}
                anchor={{ x: 0.5, y: 0.5 }}
                tracksViewChanges={false}
                pointerEvents="none"
              >
                <View style={styles.liveSunBadge}>
                  <SymbolView name="sun.max.fill" size={15} tintColor="#1A1200" />
                </View>
              </Marker>
            )}
          </>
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

        {/* Live GPS blue dot + directional heading beam showing where the iPhone points */}
        {userCoords && (
          <Marker
            coordinate={userCoords}
            anchor={{ x: 0.5, y: 0.5 }}
            centerOffset={{ x: 0, y: 0 }}
            tracksViewChanges={false}
            zIndex={1}
            pointerEvents="none"
          >
            <View style={{ width: 92, height: 92, alignItems: 'center', justifyContent: 'center' }}>
              {headingDeg != null && (
                <Animated.View
                  style={[
                    {
                      position: 'absolute',
                      width: 92,
                      height: 92,
                    },
                    gpsBeamAnimStyle,
                  ]}
                >
                  <Svg width={92} height={92} viewBox="0 0 92 92">
                    <Defs>
                      <SvgLinearGradient id="gpsBeam" x1="0.5" y1="0" x2="0.5" y2="1">
                        <Stop offset="0" stopColor="#0A84FF" stopOpacity="0.06" />
                        <Stop offset="1" stopColor="#0A84FF" stopOpacity="0.78" />
                      </SvgLinearGradient>
                    </Defs>
                    <Path
                      d="M 46 46 L 20 4 A 44 44 0 0 1 72 4 Z"
                      fill="url(#gpsBeam)"
                    />
                  </Svg>
                </Animated.View>
              )}
              <Svg width={32} height={32} viewBox="0 0 32 32">
                <SvgCircle
                  cx={16}
                  cy={16}
                  r={14}
                  fill="rgba(10, 132, 255, 0.24)"
                />
                <SvgCircle
                  cx={16}
                  cy={16}
                  r={8}
                  fill="#0A84FF"
                  stroke="#FFFFFF"
                  strokeWidth={2.5}
                />
              </Svg>
            </View>
          </Marker>
        )}

        {/* Active waypoint — wind + gusts callout pin lifted cleanly ABOVE the GPS dot */}
        <Marker
          key={`pin-${windSpeedDisp}-${windGustDisp ?? 'none'}-${windUnit}-${windColor}-${degreesToCompass(wind?.directionDeg ?? null)}`}
          coordinate={{
            latitude: activeLocation.latitude,
            longitude: activeLocation.longitude,
          }}
          anchor={{ x: 0.5, y: 1 }}
          centerOffset={{ x: 0, y: -42 }}
          zIndex={10}
          tracksViewChanges={false}
        >
          <View style={styles.windPinWrap}>
            <View
              style={[
                styles.windPinBubble,
                { borderColor: '#FFFFFF', backgroundColor: windColor },
              ]}
            >
              <Text style={styles.windPinDir}>
                {degreesToCompass(wind?.directionDeg ?? null)}
              </Text>
              <View style={styles.windPinRow}>
                <Text style={styles.windPinVal}>{windSpeedDisp}</Text>
                {windGustDisp != null && (
                  <Text style={styles.windPinGust}>/{windGustDisp}</Text>
                )}
              </View>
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

      {/* Top-left floating Liquid Glass Wind Compass (tap to toggle live heading vs North-up) */}
      <View style={styles.topLeftCompass}>
        <MapWindCompass
          windFromDeg={wind?.directionDeg ?? null}
          windColor="#64D2FF"
          northUp={compassNorthUp}
          onPress={() => {
            const next = !compassNorthUp;
            setCompassNorthUp(next);
            if (hapticsEnabled) void Haptics.selectionAsync();
            showToast(
              next
                ? 'Bussola vento: Nord in alto (allineata alla mappa)'
                : 'Bussola vento: rotazione live con il telefono'
            );
          }}
        />
      </View>

      {/* Top-right Liquid Glass controls: 3 separate circles (Search, Waypoint, GPS) + 1 unified pill (Layers) */}
      {isLiquidGlassSupported ? (
        <LiquidGlassContainerView spacing={6} style={styles.topControls}>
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
              <SymbolView name="magnifyingglass" size={21} tintColor="#FFFFFF" />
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
              <SymbolView name="bookmark.fill" size={20} tintColor="#FFFFFF" />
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
              <SymbolView name="location.fill" size={21} tintColor="#FFFFFF" />
            </Pressable>
          </LiquidGlassView>

          {/* Unified Apple Maps-style Liquid Glass capsule for map layers */}
          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            style={styles.unifiedPillGlass}
          >
            <Pressable
              onPress={() => {
                setRfEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="antenna.radiowaves.left.and.right"
                size={20}
                tintColor={rfEnabled ? '#30D158' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setRthEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="arrow.uturn.backward.circle.fill"
                size={20}
                tintColor={rthEnabled ? '#FF9F0A' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setWindVectorsEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="wind"
                size={20}
                tintColor={windVectorsEnabled ? '#64D2FF' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setSunOverlayEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="sun.max.fill"
                size={20}
                tintColor={sunOverlayEnabled ? '#FFD60A' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setRadarEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="cloud.rain.fill"
                size={20}
                tintColor={radarEnabled ? '#0A84FF' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setHybridMap((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="globe.europe.africa.fill"
                size={20}
                tintColor={hybridMap ? '#64D2FF' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
          </LiquidGlassView>
        </LiquidGlassContainerView>
      ) : (
        <View style={styles.topControls}>
          <GlassCard style={styles.pillStack} contentStyle={styles.circleFallbackContent}>
            <Pressable
              onPress={() => router.push('/location-search')}
              style={styles.glassCirclePressable}
            >
              <SymbolView name="magnifyingglass" size={18} tintColor="#FFFFFF" />
            </Pressable>
          </GlassCard>

          <GlassCard style={styles.pillStack} contentStyle={styles.circleFallbackContent}>
            <Pressable
              onPress={() => {
                setSpotName(activeLocation.label || '');
                setSaveModalVisible(true);
              }}
              style={styles.glassCirclePressable}
            >
              <SymbolView name="bookmark.fill" size={17} tintColor="#FFFFFF" />
            </Pressable>
          </GlassCard>

          <GlassCard style={styles.pillStack} contentStyle={styles.circleFallbackContent}>
            <Pressable
              onPress={() => void handleCenterGps()}
              style={styles.glassCirclePressable}
            >
              <SymbolView name="location.fill" size={18} tintColor="#FFFFFF" />
            </Pressable>
          </GlassCard>

          <GlassCard style={styles.pillStack} contentStyle={styles.pillStackContent}>
            <Pressable
              onPress={() => {
                setRfEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="antenna.radiowaves.left.and.right"
                size={18}
                tintColor={rfEnabled ? '#30D158' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setRthEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="arrow.uturn.backward.circle.fill"
                size={18}
                tintColor={rthEnabled ? '#FF9F0A' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setWindVectorsEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="wind"
                size={18}
                tintColor={windVectorsEnabled ? '#64D2FF' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setSunOverlayEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="sun.max.fill"
                size={18}
                tintColor={sunOverlayEnabled ? '#FFD60A' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setRadarEnabled((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="cloud.rain.fill"
                size={18}
                tintColor={radarEnabled ? '#0A84FF' : 'rgba(255,255,255,0.55)'}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setHybridMap((v) => !v);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
              style={styles.pillBtn}
            >
              <SymbolView
                name="globe.europe.africa.fill"
                size={18}
                tintColor={hybridMap ? '#64D2FF' : 'rgba(255,255,255,0.55)'}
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

              {solarOverlay && (
                <Text style={styles.sunLine}>
                  {solarOverlay.currentElev > 0
                    ? `Sole ${Math.round(solarOverlay.currentAz)}° ${degreesToCompass(solarOverlay.currentAz)} (alt. ${Math.round(solarOverlay.currentElev)}°) · Alba ${solarOverlay.sunriseTime} · Tram. ${solarOverlay.sunsetTime}`
                    : `Sole sotto orizzonte · Alba ${solarOverlay.sunriseTime} · Tram. ${solarOverlay.sunsetTime}`}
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

            <LiquidGlassButton
              onPress={() => void handleOpenDFlight()}
              variant="primary"
              borderRadius={RADIUS.pill}
              contentStyle={styles.dflightBtn}
            >
              <SymbolView name="shield.checkered" size={15} tintColor="#FFFFFF" />
              <Text style={styles.dflightText}>D-Flight</Text>
            </LiquidGlassButton>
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
                <LiquidGlassButton
                  key={spot.id}
                  variant="subtle"
                  borderRadius={RADIUS.pill}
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
                  contentStyle={styles.spotChip}
                >
                  <SymbolView
                    name="mappin.circle.fill"
                    size={14}
                    tintColor={COLORS.teal}
                  />
                  <Text style={styles.spotChipText}>{spot.name}</Text>
                </LiquidGlassButton>
              ))}
            </ScrollView>
          )}

          <Text style={styles.disclaimer}>
            Tieni premuto sulla mappa per spostare il punto · Verde = Radio 3D · Arancio = RTH sicuro.
          </Text>
        </GlassCard>
      </View>

      {/* Save spot modal — modern iOS 26 Liquid Glass sheet */}
      <Modal
        visible={saveModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSaveModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSaveModalVisible(false)}
          />
          {(() => {
            const canSave = spotName.trim().length > 0;
            const modalBody = (
              <>
                <View style={styles.modalHeader}>
                  <View style={styles.modalIconBadge}>
                    <SymbolView
                      name="bookmark.fill"
                      size={18}
                      tintColor="#64D2FF"
                    />
                  </View>
                  <View style={styles.modalHeaderText}>
                    <Text style={styles.modalTitle}>Salva spot di volo</Text>
                    <View style={styles.modalCoordsRow}>
                      <SymbolView
                        name="mappin.and.ellipse"
                        size={11}
                        tintColor="rgba(255,255,255,0.6)"
                      />
                      <Text style={styles.modalCoords}>
                        {formatCoords(activeLocation, 5)}
                        {activeLocation.elevationM != null
                          ? ` · ${Math.round(activeLocation.elevationM)} m`
                          : ''}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={styles.modalInputGroup}>
                  <View style={styles.modalInputRow}>
                    <SymbolView
                      name="tag.fill"
                      size={15}
                      tintColor="rgba(255,255,255,0.5)"
                    />
                    <TextInput
                      style={styles.modalInput}
                      value={spotName}
                      onChangeText={setSpotName}
                      placeholder="Nome spot (es. Monte Cucco)"
                      placeholderTextColor="rgba(255,255,255,0.38)"
                      keyboardAppearance="dark"
                      clearButtonMode="while-editing"
                      returnKeyType="next"
                      autoFocus
                    />
                  </View>
                  <View style={styles.modalInputDivider} />
                  <View style={styles.modalInputRow}>
                    <SymbolView
                      name="note.text"
                      size={15}
                      tintColor="rgba(255,255,255,0.5)"
                    />
                    <TextInput
                      style={styles.modalInput}
                      value={spotNotes}
                      onChangeText={setSpotNotes}
                      placeholder="Note opzionali (parcheggio, ostacoli...)"
                      placeholderTextColor="rgba(255,255,255,0.38)"
                      keyboardAppearance="dark"
                      clearButtonMode="while-editing"
                      returnKeyType="done"
                      onSubmitEditing={handleSaveSpot}
                    />
                  </View>
                </View>

                {isLiquidGlassSupported ? (
                  <LiquidGlassContainerView spacing={10} style={styles.modalActions}>
                    <LiquidGlassView
                      interactive
                      effect="regular"
                      colorScheme="dark"
                      style={styles.modalBtnGlass}
                    >
                      <Pressable
                        onPress={() => setSaveModalVisible(false)}
                        style={styles.modalBtnPressable}
                      >
                        <Text style={styles.modalCancelText}>Annulla</Text>
                      </Pressable>
                    </LiquidGlassView>

                    <LiquidGlassView
                      interactive={canSave}
                      effect="regular"
                      colorScheme="dark"
                      tintColor={
                        canSave
                          ? 'rgba(10, 132, 255, 0.72)'
                          : 'rgba(120, 120, 128, 0.28)'
                      }
                      style={[
                        styles.modalBtnGlass,
                        !canSave && styles.modalBtnDisabled,
                      ]}
                    >
                      <Pressable
                        onPress={handleSaveSpot}
                        disabled={!canSave}
                        style={styles.modalBtnPressable}
                      >
                        <SymbolView
                          name="checkmark"
                          size={15}
                          tintColor={canSave ? '#FFFFFF' : 'rgba(255,255,255,0.4)'}
                        />
                        <Text
                          style={[
                            styles.modalSaveText,
                            !canSave && styles.modalSaveTextDisabled,
                          ]}
                        >
                          Salva
                        </Text>
                      </Pressable>
                    </LiquidGlassView>
                  </LiquidGlassContainerView>
                ) : (
                  <View style={styles.modalActions}>
                    <Pressable
                      onPress={() => setSaveModalVisible(false)}
                      style={styles.modalCancelFallback}
                    >
                      <Text style={styles.modalCancelText}>Annulla</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleSaveSpot}
                      disabled={!canSave}
                      style={[
                        styles.modalSaveFallback,
                        !canSave && styles.modalBtnDisabled,
                      ]}
                    >
                      <SymbolView
                        name="checkmark"
                        size={15}
                        tintColor={canSave ? '#FFFFFF' : 'rgba(255,255,255,0.4)'}
                      />
                      <Text
                        style={[
                          styles.modalSaveText,
                          !canSave && styles.modalSaveTextDisabled,
                        ]}
                      >
                        Salva
                      </Text>
                    </Pressable>
                  </View>
                )}
              </>
            );

            return isLiquidGlassSupported ? (
              <LiquidGlassView
                effect="regular"
                colorScheme="dark"
                tintColor="rgba(18, 24, 38, 0.72)"
                style={styles.modalGlassCard}
              >
                {modalBody}
              </LiquidGlassView>
            ) : (
              <GlassCard style={styles.modalCard} contentStyle={styles.modalFallbackContent}>
                {modalBody}
              </GlassCard>
            );
          })()}
        </KeyboardAvoidingView>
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
    minWidth: 74,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 22,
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
    color: 'rgba(255, 255, 255, 0.92)',
    lineHeight: 11,
  },
  windPinRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  windPinVal: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    lineHeight: 19,
  },
  windPinGust: {
    fontSize: 12,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.88)',
    fontVariant: ['tabular-nums'],
    lineHeight: 16,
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
  topLeftCompass: {
    position: 'absolute',
    top: 58,
    left: SPACING.md,
  },
  topControls: {
    position: 'absolute',
    top: 58,
    right: SPACING.md,
    alignItems: 'flex-end',
    gap: 10,
  },
  glassCircleBtn: {
    width: 50,
    height: 50,
    borderRadius: 25,
    overflow: 'hidden',
  },
  glassCirclePressable: {
    width: 50,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unifiedPillGlass: {
    width: 50,
    borderRadius: 25,
    paddingVertical: 5,
    alignItems: 'center',
    overflow: 'hidden',
  },
  pillStack: {
    borderRadius: 25,
  },
  circleFallbackContent: {
    padding: 0,
    width: 50,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillStackContent: {
    padding: 0,
    paddingVertical: 5,
    width: 50,
    alignItems: 'center',
  },
  pillBtn: {
    width: 50,
    height: 45,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toast: {
    position: 'absolute',
    top: 158,
    left: SPACING.md,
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
  sunLine: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FFD60A',
    fontVariant: ['tabular-nums'],
  },
  sunBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(15, 22, 36, 0.88)',
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sunriseBadge: {
    borderColor: '#FFD60A',
  },
  sunsetBadge: {
    borderColor: '#FF7A3D',
  },
  liveSunBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFD60A',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#FFD60A',
    shadowOpacity: 0.65,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  radarLine: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64D2FF',
    fontVariant: ['tabular-nums'],
  },
  dflightBtn: {
    gap: 6,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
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
    gap: 5,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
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
    backgroundColor: 'rgba(5, 8, 16, 0.58)',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  modalGlassCard: {
    width: '100%',
    borderRadius: 28,
    padding: 20,
    overflow: 'hidden',
  },
  modalCard: {
    width: '100%',
    borderRadius: 28,
  },
  modalFallbackContent: {
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  modalIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(100, 210, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(100, 210, 255, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalHeaderText: {
    flex: 1,
    gap: 2,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: '#FFFFFF',
  },
  modalCoordsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  modalCoords: {
    fontSize: 12,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.62)',
    fontVariant: ['tabular-nums'],
  },
  modalInputGroup: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
    marginBottom: 18,
  },
  modalInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    minHeight: 46,
  },
  modalInputDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginLeft: 39,
  },
  modalInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 15,
    paddingVertical: 11,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
  },
  modalBtnGlass: {
    flex: 1,
    height: 46,
    borderRadius: 23,
    overflow: 'hidden',
  },
  modalBtnPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  modalBtnDisabled: {
    opacity: 0.55,
  },
  modalCancelFallback: {
    flex: 1,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.85)',
  },
  modalSaveFallback: {
    flex: 1,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#0A84FF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  modalSaveText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modalSaveTextDisabled: {
    color: 'rgba(255, 255, 255, 0.45)',
  },
});
