import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import MapView, {
  Marker,
  Polygon,
  Polyline,
  UrlTile,
  type Region,
} from 'react-native-maps';
import Animated, {
  cancelAnimation,
  Easing,
  FadeInUp,
  FadeOutUp,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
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
import { MapWindTimeSlider } from '@/components/map/MapWindTimeSlider';
import {
  WIND_MASTER_CYCLE_MS,
  WindMapOverlay,
  windSpeedToColor,
} from '@/components/map/WindMapOverlay';
import { GlassCard } from '@/components/ui/GlassCard';
import { LiquidGlassButton } from '@/components/ui/LiquidGlassButton';
import {
  computeDailySun,
  computeRouteWindAnalysis,
  computeRthPolygon,
  convertWind,
  degreesToCompass,
  destinationPoint,
  estimateDroneRfRangeM,
  formatCoords,
  formatLocalIsoMinute,
  formatWind,
  solarAzimuthDeg,
  solarElevationDeg,
  windUnitLabel,
  type AltitudeAGL,
} from '@/domain';
import {
  useFlightDashboard,
  useLiveRadar,
  useResponsiveLayout,
  useSpatialWindField,
  useTerrainRfRange,
} from '@/hooks';
import { useSettingsStore } from '@/store/settings';
import { useSpotsStore } from '@/store/spots';
import { COLORS, RADIUS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

function formatKm(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;
}

function DraggableGlassSheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [mounted, setMounted] = useState(visible);
  const dragY = useSharedValue(460);
  const backdropOpacitySV = useSharedValue(0);
  const dismissingSV = useSharedValue(false);

  const finishClose = useCallback(() => {
    setMounted(false);
    onClose();
  }, [onClose]);

  const animateClose = useCallback(() => {
    if (dismissingSV.get()) return;
    dismissingSV.set(true);
    backdropOpacitySV.set(
      withTiming(0, { duration: 170, easing: Easing.out(Easing.quad) })
    );
    dragY.set(
      withTiming(460, { duration: 170, easing: Easing.out(Easing.cubic) }, (finished) => {
        if (finished) {
          scheduleOnRN(finishClose);
        }
      })
    );
  }, [backdropOpacitySV, dismissingSV, dragY, finishClose]);

  if (visible && !mounted) {
    setMounted(true);
  }

  useEffect(() => {
    if (visible) {
      dismissingSV.set(false);
      dragY.set(460);
      backdropOpacitySV.set(0);
      backdropOpacitySV.set(
        withTiming(1, { duration: 220, easing: Easing.out(Easing.quad) })
      );
      dragY.set(
        withSpring(0, { damping: 26, stiffness: 300, mass: 0.85 })
      );
    } else if (mounted && !dismissingSV.get()) {
      dismissingSV.set(true);
      backdropOpacitySV.set(
        withTiming(0, { duration: 170, easing: Easing.out(Easing.quad) })
      );
      dragY.set(
        withTiming(460, { duration: 170, easing: Easing.out(Easing.cubic) }, (finished) => {
          if (finished) {
            scheduleOnRN(setMounted, false);
          }
        })
      );
    }
  }, [visible, mounted, dragY, backdropOpacitySV, dismissingSV]);

  const dismissPan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-6, 6])
        .failOffsetX([-24, 24])
        .onUpdate((e) => {
          'worklet';
          if (dismissingSV.get()) return;
          if (e.translationY >= 0) {
            dragY.set(e.translationY);
            backdropOpacitySV.set(Math.max(0, 1 - e.translationY / 360));
          } else {
            dragY.set(e.translationY * 0.14);
            backdropOpacitySV.set(1);
          }
        })
        .onEnd((e) => {
          'worklet';
          if (e.translationY > 65 || e.velocityY > 450) {
            dismissingSV.set(true);
            backdropOpacitySV.set(
              withTiming(0, { duration: 160, easing: Easing.out(Easing.quad) })
            );
            dragY.set(
              withTiming(
                460,
                { duration: 160, easing: Easing.out(Easing.cubic) },
                (finished) => {
                  if (finished) {
                    scheduleOnRN(finishClose);
                  }
                }
              )
            );
          } else {
            backdropOpacitySV.set(withTiming(1, { duration: 180 }));
            dragY.set(withSpring(0, { damping: 24, stiffness: 280 }));
          }
        })
        .onFinalize(() => {
          'worklet';
          if (!dismissingSV.get()) {
            backdropOpacitySV.set(withTiming(1, { duration: 180 }));
            dragY.set(withSpring(0, { damping: 24, stiffness: 280 }));
          }
        }),
    [dragY, backdropOpacitySV, dismissingSV, finishClose]
  );

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacitySV.get(),
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.get() }],
  }));

  const body = (
    <View style={styles.layersSheetInner}>
      <View style={styles.modalGrabberWrap}>
        <View style={styles.sheetGrabber} />
      </View>
      <Text style={styles.layersTitle}>{title}</Text>
      {children}
    </View>
  );

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      onRequestClose={animateClose}
    >
      <GestureHandlerRootView style={styles.layersModalOverlay}>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.layersModalScrim, backdropStyle]}
        />
        <Pressable style={StyleSheet.absoluteFill} onPress={animateClose} />
        <GestureDetector gesture={dismissPan}>
          <Animated.View style={[styles.layersSheetWrap, sheetStyle]}>
            {isLiquidGlassSupported ? (
              <LiquidGlassView
                effect="regular"
                colorScheme="dark"
                style={styles.layersSheetGlass}
              >
                {body}
              </LiquidGlassView>
            ) : (
              <GlassCard
                style={styles.layersSheetGlass}
                contentStyle={styles.sheetFallbackInner}
              >
                {body}
              </GlassCard>
            )}
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const mapRef = useRef<MapView>(null);
  const lastCameraKeyRef = useRef<string>('');

  const activeLocation = useSpotsStore((s) => s.activeLocation);
  const spots = useSpotsStore((s) => s.spots);
  const routeTarget = useSpotsStore((s) => s.routeTarget);
  const setActiveLocation = useSpotsStore((s) => s.setActiveLocation);
  const setAutoGps = useSpotsStore((s) => s.setAutoGps);
  const setRouteTarget = useSpotsStore((s) => s.setRouteTarget);
  const addSpot = useSpotsStore((s) => s.addSpot);
  const removeSpot = useSpotsStore((s) => s.removeSpot);

  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [altitude, setAltitude] = useState<AltitudeAGL>(defaultAltitude);
  const [windOffsetMin, setWindOffsetMin] = useState(0);
  const [anchorMinuteMs, setAnchorMinuteMs] = useState(
    () => Math.floor(Date.now() / 60_000) * 60_000
  );

  useEffect(() => {
    const id = setInterval(() => {
      setAnchorMinuteMs(Math.floor(Date.now() / 60_000) * 60_000);
    }, 30_000);
    return () => clearInterval(id);
  }, []);

  const selectedWindEpochMs =
    windOffsetMin > 0 ? anchorMinuteMs + windOffsetMin * 60_000 : undefined;

  const {
    nowMs,
    spec,
    verdict,
    forecast,
    currentHour,
    localStation,
    nearbyLocalStations,
    nearbyMetars,
    limits,
  } = useFlightDashboard(altitude, selectedWindEpochMs);

  const mapLayers = useSettingsStore((s) => s.mapLayers);
  const setMapLayer = useSettingsStore((s) => s.setMapLayer);

  const rfEnabled = mapLayers.rf;
  const rthEnabled = mapLayers.rth;
  const windVectorsEnabled = mapLayers.wind;
  const sunOverlayEnabled = mapLayers.sun;
  const radarEnabled = mapLayers.radar;
  const hybridMap = mapLayers.hybrid;
  const topoMap = mapLayers.topo;
  const compassNorthUp = mapLayers.compassNorthUp;

  const setRfEnabled = (v: boolean | ((p: boolean) => boolean)) =>
    setMapLayer('rf', v);
  const setRthEnabled = (v: boolean | ((p: boolean) => boolean)) =>
    setMapLayer('rth', v);
  const setWindVectorsEnabled = (v: boolean | ((p: boolean) => boolean)) =>
    setMapLayer('wind', v);
  const setSunOverlayEnabled = (v: boolean | ((p: boolean) => boolean)) =>
    setMapLayer('sun', v);
  const setRadarEnabled = (v: boolean | ((p: boolean) => boolean)) =>
    setMapLayer('radar', v);
  const setHybridMap = (v: boolean | ((p: boolean) => boolean)) =>
    setMapLayer('hybrid', v);
  const setTopoMap = (v: boolean | ((p: boolean) => boolean)) =>
    setMapLayer('topo', v);
  const setCompassNorthUp = (v: boolean | ((p: boolean) => boolean)) =>
    setMapLayer('compassNorthUp', v);
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const [altitudeSheetOpen, setAltitudeSheetOpen] = useState(false);
  const [routeMode, setRouteMode] = useState(false);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const expandProgressSV = useSharedValue(0);
  const sheetStartProgressSV = useSharedValue(0);
  const bodyHeightSV = useSharedValue(180);
  const routeRevealSV = useSharedValue(1);
  const routeBoxHeightSV = useSharedValue(0);
  const isDismissingRouteRef = useRef(false);
  const hasMeasuredBodyRef = useRef(false);

  const openLayersSheet = () => {
    setLayersMenuOpen(true);
    if (hapticsEnabled) void Haptics.selectionAsync();
  };

  const openAltitudeSheet = () => {
    setAltitudeSheetOpen(true);
    if (hapticsEnabled) void Haptics.selectionAsync();
  };

  const syncSheetExpandedState = useCallback(
    (next: boolean) => {
      setSheetExpanded((prev) => {
        if (prev !== next && hapticsEnabled) {
          void Haptics.selectionAsync();
        }
        return next;
      });
    },
    [hapticsEnabled]
  );

  const toggleSheetExpanded = useCallback(() => {
    const next = !sheetExpanded;
    expandProgressSV.set(
      withSpring(next ? 1 : 0, {
        damping: 26,
        stiffness: 280,
        mass: 0.85,
      })
    );
    syncSheetExpandedState(next);
  }, [sheetExpanded, expandProgressSV, syncSheetExpandedState]);

  const sheetPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-6, 6])
        .failOffsetX([-20, 20])
        .onBegin(() => {
          'worklet';
          sheetStartProgressSV.set(expandProgressSV.get());
        })
        .onUpdate((e) => {
          'worklet';
          const h = Math.max(120, bodyHeightSV.get());
          const next = Math.max(
            0,
            Math.min(1, sheetStartProgressSV.get() - e.translationY / h)
          );
          expandProgressSV.set(next);
        })
        .onEnd((e) => {
          'worklet';
          const p = expandProgressSV.get();
          const shouldExpand =
            e.velocityY < -280 ? true : e.velocityY > 280 ? false : p > 0.42;
          expandProgressSV.set(
            withSpring(shouldExpand ? 1 : 0, {
              damping: 26,
              stiffness: 280,
              mass: 0.85,
            })
          );
          scheduleOnRN(syncSheetExpandedState, shouldExpand);
        }),
    [expandProgressSV, sheetStartProgressSV, bodyHeightSV, syncSheetExpandedState]
  );

  const sheetBodyAnimStyle = useAnimatedStyle(() => {
    const p = expandProgressSV.get();
    const r = routeRevealSV.get();
    const routeH = routeBoxHeightSV.get();
    const collapsedDelta = routeH > 0 ? (1 - r) * (routeH + 7) : 0;
    const effectiveH = Math.max(0, bodyHeightSV.get() - collapsedDelta);
    return {
      height: p * effectiveH,
      opacity: Math.max(0, Math.min(1, (p - 0.12) / 0.88)),
      marginTop: p * 7,
    };
  });

  const routeBoxAnimStyle = useAnimatedStyle(() => {
    const r = routeRevealSV.get();
    const routeH = routeBoxHeightSV.get();
    return {
      opacity: Math.max(0, Math.min(1, (r - 0.12) / 0.88)),
      maxHeight: r >= 0.999 || routeH <= 0 ? 1000 : Math.max(0, routeH * r),
      marginBottom: r >= 0.999 ? 0 : -7 * (1 - r),
      transform: [
        { scale: 0.95 + 0.05 * r },
        { translateY: (1 - r) * -6 },
      ],
      overflow: 'hidden',
    };
  });

  const routePinAnimStyle = useAnimatedStyle(() => {
    const r = routeRevealSV.get();
    return {
      opacity: r,
      transform: [{ scale: 0.55 + 0.45 * r }],
    };
  });

  const sheetRadiusAnimStyle = useAnimatedStyle(() => ({
    borderRadius: 28 - expandProgressSV.get() * 4,
  }));

  const [mapSize, setMapSize] = useState({ width: 390, height: 800 });
  const [mapRegion, setMapRegion] = useState<Region>({
    latitude: activeLocation.latitude,
    longitude: activeLocation.longitude,
    latitudeDelta: 0.06,
    longitudeDelta: 0.06,
  });

  const droneRfSpec = useMemo(() => estimateDroneRfRangeM(spec), [spec]);

  const { data: radar } = useLiveRadar(radarEnabled);
  const { data: rfCoverage, isFetching: rfLoading } = useTerrainRfRange(
    activeLocation,
    altitude,
    rfEnabled,
    droneRfSpec.maxRangeM
  );

  const [saveModalVisible, setSaveModalVisible] = useState(false);
  const [spotName, setSpotName] = useState('');
  const [spotNotes, setSpotNotes] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    const durationMs = msg.includes('\n') || msg.length > 48 ? 4200 : 2600;
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, durationMs);
  };

  const windGestureOpacitySV = useSharedValue(1);
  const windMasterPhaseSV = useSharedValue(0);
  const [windRestartToken, setWindRestartToken] = useState(0);
  const isMapMovingRef = useRef(false);
  const mapRegionRef = useRef<Region>(mapRegion);
  const lastSettledDeltaRef = useRef(mapRegion.latitudeDelta);
  const gestureRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncWindProjectionRef = useRef<(shouldRestart?: boolean) => void>(() => {});

  const startWindClock = useCallback(() => {
    cancelAnimation(windMasterPhaseSV);
    windMasterPhaseSV.set(0);
    windMasterPhaseSV.set(
      withRepeat(
        withTiming(1, { duration: WIND_MASTER_CYCLE_MS, easing: Easing.linear }),
        -1,
        false
      )
    );
  }, [windMasterPhaseSV]);

  useEffect(() => {
    if (windVectorsEnabled) {
      startWindClock();
    } else {
      cancelAnimation(windMasterPhaseSV);
    }
  }, [windVectorsEnabled, startWindClock, windMasterPhaseSV]);

  const beginWindCameraTransition = useCallback(
    (restoreAfterMs = 550) => {
      if (!windVectorsEnabled) return;
      if (!isMapMovingRef.current) {
        isMapMovingRef.current = true;
        // Stop SVG redraws immediately and pre-reset phase to 0 for synchronized launch
        cancelAnimation(windMasterPhaseSV);
        windMasterPhaseSV.set(0);
        windGestureOpacitySV.set(
          withTiming(0, { duration: 70, easing: Easing.out(Easing.quad) })
        );
      }
      if (gestureRestoreTimerRef.current) {
        clearTimeout(gestureRestoreTimerRef.current);
      }
      gestureRestoreTimerRef.current = setTimeout(() => {
        isMapMovingRef.current = false;
        lastSettledDeltaRef.current = mapRegionRef.current.latitudeDelta;
        syncWindProjectionRef.current(true);
      }, restoreAfterMs);
    },
    [windVectorsEnabled, windGestureOpacitySV, windMasterPhaseSV]
  );

  const animateTo = useCallback(
    (lat: number, lon: number, delta = 0.055) => {
      const nextRegion: Region = {
        latitude: lat,
        longitude: lon,
        latitudeDelta: delta,
        longitudeDelta: delta,
      };
      beginWindCameraTransition(550);
      setMapRegion(nextRegion);
      mapRef.current?.animateToRegion(nextRegion, 450);
    },
    [beginWindCameraTransition]
  );

  // Automatically fly map camera when user picks a new location from Search or Home
  useEffect(() => {
    const key = `${activeLocation.latitude.toFixed(4)},${activeLocation.longitude.toFixed(4)}`;
    if (lastCameraKeyRef.current && lastCameraKeyRef.current !== key) {
      animateTo(activeLocation.latitude, activeLocation.longitude);
    }
    lastCameraKeyRef.current = key;
  }, [activeLocation.latitude, activeLocation.longitude, animateTo]);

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
      beginWindCameraTransition(550);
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

  const expandBottomSheet = useCallback(() => {
    setSheetExpanded(true);
    expandProgressSV.set(
      withSpring(1, {
        damping: 26,
        stiffness: 260,
        mass: 0.75,
      })
    );
  }, [expandProgressSV]);

  const openSearchRouteTarget = () => {
    setRouteMode(true);
    if (hapticsEnabled) void Haptics.selectionAsync();
    router.push({
      pathname: '/location-search',
      params: { mode: 'routeTarget' },
    });
  };

  const finalizeClearRoute = useCallback(() => {
    const routeH = routeBoxHeightSV.get();
    if (routeH > 0) {
      bodyHeightSV.set(Math.max(20, bodyHeightSV.get() - (routeH + 7)));
    }
    routeRevealSV.set(1);
    routeBoxHeightSV.set(0);
    isDismissingRouteRef.current = false;
    setRouteTarget(null);
    setRouteMode(false);
  }, [bodyHeightSV, routeBoxHeightSV, routeRevealSV, setRouteTarget]);

  const animateClearRoute = useCallback(() => {
    if (isDismissingRouteRef.current) return;
    if (!routeTarget) {
      setRouteMode(false);
      return;
    }
    isDismissingRouteRef.current = true;
    routeRevealSV.set(
      withTiming(
        0,
        {
          duration: 260,
          easing: Easing.out(Easing.cubic),
        },
        (finished) => {
          'worklet';
          if (finished) {
            scheduleOnRN(finalizeClearRoute);
          }
        }
      )
    );
  }, [finalizeClearRoute, routeRevealSV, routeTarget]);

  const handleToggleRouteMode = () => {
    if (routeMode || routeTarget) {
      if (hapticsEnabled) void Haptics.selectionAsync();
      showToast('Rotta punto B rimossa');
      animateClearRoute();
    } else {
      setRouteMode(true);
      if (hapticsEnabled) void Haptics.selectionAsync();
      showToast('Tocca la mappa o premi "Cerca B" per il punto B');
    }
  };

  const handleClearRoute = () => {
    if (hapticsEnabled) void Haptics.selectionAsync();
    animateClearRoute();
  };

  const handlePlaceRouteTarget = (latitude: number, longitude: number) => {
    cancelAnimation(routeRevealSV);
    routeRevealSV.set(1);
    isDismissingRouteRef.current = false;
    setRouteTarget({ latitude, longitude });
    if (hapticsEnabled) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    expandBottomSheet();
  };

  // When Point B is selected via location-search (has label), frame A & B cleanly and open card
  const lastSearchedTargetKeyRef = useRef<string>('');
  useEffect(() => {
    if (!routeTarget?.label) return;
    const key = `${routeTarget.latitude.toFixed(5)},${routeTarget.longitude.toFixed(5)}`;
    if (lastSearchedTargetKeyRef.current === key) return;
    lastSearchedTargetKeyRef.current = key;

    const timer = setTimeout(() => {
      expandBottomSheet();
      beginWindCameraTransition(550);
      mapRef.current?.fitToCoordinates(
        [
          { latitude: activeLocation.latitude, longitude: activeLocation.longitude },
          { latitude: routeTarget.latitude, longitude: routeTarget.longitude },
        ],
        {
          edgePadding: { top: 110, right: 80, bottom: 320, left: 80 },
          animated: true,
        }
      );
    }, 180);
    return () => clearTimeout(timer);
  }, [
    routeTarget,
    activeLocation.latitude,
    activeLocation.longitude,
    expandBottomSheet,
    beginWindCameraTransition,
  ]);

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

  const routeAnalysis = useMemo(() => {
    if (!routeTarget) return null;
    const maxSpeedKmh =
      spec?.maxHorizontalSpeedMs != null
        ? spec.maxHorizontalSpeedMs * 3.6
        : limits.maxHorizontalSpeedKmh ?? 50;
    return computeRouteWindAnalysis({
      origin: activeLocation,
      target: routeTarget,
      windSpeedKmh: wind?.speedKmh ?? null,
      gustKmh: wind?.gustKmh ?? null,
      windFromDeg: wind?.directionDeg ?? null,
      maxHorizontalSpeedKmh: maxSpeedKmh,
      nominalFlightTimeMin: spec?.maxFlightTimeMin ?? 30,
    });
  }, [
    routeTarget,
    activeLocation,
    wind?.speedKmh,
    wind?.gustKmh,
    wind?.directionDeg,
    spec?.maxHorizontalSpeedMs,
    spec?.maxFlightTimeMin,
    limits.maxHorizontalSpeedKmh,
  ]);

  const windColor = useMemo(
    () => windSpeedToColor(wind?.speedKmh ?? 0, limits.maxWindKmh),
    [wind?.speedKmh, limits.maxWindKmh]
  );

  // Full green RF circle radius (m) so the wind field covers the ENTIRE flight range
  const windCircleRadiusM = rfCoverage?.maxRangeM ?? droneRfSpec.maxRangeM;

  // All nearby live anemometers & METARs to assimilate directly into the 2D wind field
  const liveStationsWindInput = useMemo(() => {
    const out: {
      latitude: number;
      longitude: number;
      speedKmh: number;
      gustKmh?: number | null;
      directionDeg?: number | null;
      label?: string;
    }[] = [];

    for (const st of nearbyLocalStations) {
      if (st.latitude == null || st.longitude == null || st.windKmh == null) continue;
      out.push({
        latitude: st.latitude,
        longitude: st.longitude,
        speedKmh: st.windKmh,
        gustKmh: st.gustKmh,
        directionDeg: st.windDirDeg,
        label: st.name,
      });
    }

    for (const m of nearbyMetars) {
      if (m.distanceKm > 25 || m.windKt == null) continue;
      out.push({
        latitude: m.station.latitude,
        longitude: m.station.longitude,
        speedKmh: m.windKt * 1.852,
        gustKmh: m.gustKt != null ? m.gustKt * 1.852 : null,
        directionDeg: typeof m.windDirDeg === 'number' ? m.windDirDeg : null,
        label: `METAR ${m.station.icao}`,
      });
    }

    return out;
  }, [nearbyLocalStations, nearbyMetars]);

  // 9-sector + multi-station spatial wind field across the whole green circle
  const { data: spatialWind } = useSpatialWindField(
    activeLocation,
    windCircleRadiusM,
    altitude,
    currentHour?.wind[10],
    wind,
    windVectorsEnabled,
    windOffsetMin,
    liveStationsWindInput
  );

  // Clear rain status for the radar tile (avoids misleading clock-only display when dry)
  const rainStatus = useMemo(() => {
    const liveMm =
      localStation?.rainRateMmH != null
        ? localStation.rainRateMmH
        : (currentHour?.precipitationMm ?? 0);
    const probNow = Math.round(currentHour?.precipitationProbabilityPct ?? 0);

    if (liveMm >= 0.1) {
      const label =
        liveMm >= 4
          ? 'Pioggia forte'
          : liveMm < 1
            ? 'Pioggia debole'
            : 'Piove ora';
      return {
        title: label,
        subtitle: `${liveMm.toFixed(1)} mm/h · Prob. ${probNow}%`,
        color: liveMm >= 4 ? '#FF9F0A' : '#64D2FF',
      };
    }

    const hourly = forecast?.hourly ?? [];
    const horizonMs = nowMs + 12 * 3600_000;
    const nextRain = hourly.find(
      (h) =>
        h.epochMs > nowMs &&
        h.epochMs <= horizonMs &&
        ((h.precipitationMm ?? 0) >= 0.2 ||
          (h.precipitationProbabilityPct ?? 0) >= 45)
    );

    if (nextRain) {
      const timeStr = new Date(nextRain.epochMs).toLocaleTimeString('it-IT', {
        hour: '2-digit',
        minute: '2-digit',
      });
      return {
        title: 'Asciutto ora',
        subtitle: `Pioggia prevista alle ${timeStr}`,
        color: '#FFD60A',
      };
    }

    if (probNow >= 30) {
      return {
        title: 'Asciutto ora',
        subtitle: `Rischio pioggia ${probNow}%`,
        color: '#FFD60A',
      };
    }

    return {
      title: 'Nessuna pioggia',
      subtitle: 'Asciutto prossime 12h',
      color: '#30D158',
    };
  }, [currentHour, localStation, forecast?.hourly, nowMs]);

  // Native Apple MapKit screen projection (zero drift at any zoom/rotation/tilt)
  const [nativeWindScreen, setNativeWindScreen] = useState<{
    centerX: number;
    centerY: number;
    diameterPx: number;
  } | null>(null);

  const windDiameterPxSV = useSharedValue(280);

  // Conformal Web Mercator diameter fallback before native pointForCoordinate resolves
  const projectWindDiameterPx = useCallback(
    (reg: Region) => {
      const lonDelta = Math.max(0.0005, reg.longitudeDelta);
      const mercY = (latDeg: number) => {
        const rad = (Math.max(-85, Math.min(85, latDeg)) * Math.PI) / 180;
        return Math.log(Math.tan(Math.PI / 4 + rad / 2));
      };
      const lonSpanRad = Math.max(1e-6, (lonDelta * Math.PI) / 180);
      const pxPerMerc = mapSize.width / lonSpanRad;
      const northEdge = destinationPoint(activeLocation, 0, windCircleRadiusM);
      const radiusPx =
        Math.abs(mercY(northEdge.latitude) - mercY(activeLocation.latitude)) *
        pxPerMerc;
      return radiusPx * 2;
    },
    [activeLocation, windCircleRadiusM, mapSize.width]
  );

  // Measure exact native MapKit diameter when settled, restart all trails together from 0, and fade back in
  const syncWindProjection = useCallback(
    (shouldRestart = false) => {
      const map = mapRef.current;
      if (!map || !windVectorsEnabled) return;
      const northEdge = destinationPoint(activeLocation, 0, windCircleRadiusM);
      void Promise.all([
        map.pointForCoordinate({
          latitude: activeLocation.latitude,
          longitude: activeLocation.longitude,
        }),
        map.pointForCoordinate({
          latitude: northEdge.latitude,
          longitude: northEdge.longitude,
        }),
      ])
        .then(([centerPt, edgePt]) => {
          const radiusPx = Math.hypot(
            edgePt.x - centerPt.x,
            edgePt.y - centerPt.y
          );
          if (Number.isFinite(centerPt.x) && Number.isFinite(radiusPx)) {
            const diameterPx = radiusPx * 2;
            // Snap scale while faded out (zero jump / zero flash)
            windDiameterPxSV.set(diameterPx);
            setNativeWindScreen((prev) =>
              prev && Math.abs(prev.diameterPx - diameterPx) < 2
                ? prev
                : {
                    centerX: centerPt.x,
                    centerY: centerPt.y,
                    diameterPx,
                  }
            );
            if (!isMapMovingRef.current) {
              if (shouldRestart) {
                startWindClock();
                setWindRestartToken((n) => n + 1);
              }
              windGestureOpacitySV.set(
                withTiming(1, { duration: 200, easing: Easing.out(Easing.cubic) })
              );
            }
          }
        })
        .catch(() => {
          if (!isMapMovingRef.current) {
            if (shouldRestart) {
              startWindClock();
              setWindRestartToken((n) => n + 1);
            }
            windGestureOpacitySV.set(withTiming(1, { duration: 200 }));
          }
        });
    },
    [
      activeLocation,
      windCircleRadiusM,
      windVectorsEnabled,
      windDiameterPxSV,
      windGestureOpacitySV,
      startWindClock,
    ]
  );

  useEffect(() => {
    syncWindProjectionRef.current = syncWindProjection;
  }, [syncWindProjection]);

  // Keep wind trails flowing during pure pan; fade out & restart from 0 only on zoom / unzoom
  const handleMapRegionChange = useCallback(
    (reg: Region) => {
      mapRegionRef.current = reg;
      const baseDelta = lastSettledDeltaRef.current;
      const isZoomChange =
        baseDelta > 0 &&
        Math.abs(reg.latitudeDelta - baseDelta) / baseDelta > 0.015;
      if (isZoomChange) {
        beginWindCameraTransition(450);
      }
    },
    [beginWindCameraTransition]
  );

  const handleMapRegionChangeComplete = useCallback(
    (reg: Region) => {
      if (gestureRestoreTimerRef.current) {
        clearTimeout(gestureRestoreTimerRef.current);
        gestureRestoreTimerRef.current = null;
      }
      const wasZoomingOrRecentering = isMapMovingRef.current;
      const prevDelta = lastSettledDeltaRef.current;
      const isZoomChanged =
        prevDelta > 0 &&
        Math.abs(reg.latitudeDelta - prevDelta) / prevDelta > 0.015;
      isMapMovingRef.current = false;
      lastSettledDeltaRef.current = reg.latitudeDelta;
      mapRegionRef.current = reg;
      // On pure pan without zoom change, skip full MapScreen re-renders & native bridge calls
      if (wasZoomingOrRecentering || isZoomChanged) {
        setMapRegion(reg);
        syncWindProjection(wasZoomingOrRecentering);
      }
    },
    [syncWindProjection]
  );

  useEffect(() => {
    mapRegionRef.current = mapRegion;
    syncWindProjection(false);
  }, [syncWindProjection, mapRegion, mapSize]);

  useEffect(() => {
    return () => {
      if (gestureRestoreTimerRef.current) {
        clearTimeout(gestureRestoreTimerRef.current);
      }
    };
  }, []);

  // Exact Web Mercator fallback before first native pointForCoordinate resolves
  const windZoneScreen = useMemo(() => {
    if (nativeWindScreen) return nativeWindScreen;
    return {
      centerX: mapSize.width / 2,
      centerY: mapSize.height / 2,
      diameterPx: projectWindDiameterPx(mapRegion),
    };
  }, [nativeWindScreen, projectWindDiameterPx, mapRegion, mapSize.width, mapSize.height]);

  useEffect(() => {
    if (nativeWindScreen) return;
    windDiameterPxSV.set(windZoneScreen.diameterPx);
  }, [nativeWindScreen, windZoneScreen, windDiameterPxSV]);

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

  // Show only influential anemometer & METAR pins near/inside the flight circle
  // (matches the 1.35x radiusM assimilation range of useSpatialWindField, min 3 km)
  const liveStationPins = useMemo(() => {
    const maxInfluentialKm = Math.max(windCircleRadiusM * 1.35, 3000) / 1000;
    const pins: {
      id: string;
      latitude: number;
      longitude: number;
      title: string;
      description: string;
    }[] = [];

    const isTooClose = (lat: number, lon: number) =>
      pins.some(
        (p) => Math.abs(p.latitude - lat) < 0.0035 && Math.abs(p.longitude - lon) < 0.0045
      );

    for (const st of nearbyLocalStations) {
      if (st.latitude == null || st.longitude == null) continue;
      if (st.distanceKm > maxInfluentialKm) continue;
      if (isTooClose(st.latitude, st.longitude)) continue;
      pins.push({
        id: `local-${st.id}`,
        latitude: st.latitude,
        longitude: st.longitude,
        title: `Anemometro · ${st.name}`,
        description: `${st.distanceKm} km · 10m: ${formatWind(st.windKmh, windUnit)}${
          st.gustKmh != null ? ` / Raff. ${formatWind(st.gustKmh, windUnit)}` : ''
        }`,
      });
    }

    for (const m of nearbyMetars) {
      if (m.distanceKm > maxInfluentialKm) continue;
      if (isTooClose(m.station.latitude, m.station.longitude)) continue;
      const wKmh = m.windKt != null ? m.windKt * 1.852 : null;
      const gKmh = m.gustKt != null ? m.gustKt * 1.852 : null;
      pins.push({
        id: `metar-${m.station.icao}`,
        latitude: m.station.latitude,
        longitude: m.station.longitude,
        title: `METAR ${m.station.icao} · ${m.station.name}`,
        description: `${m.distanceKm.toFixed(1)} km · 10m: ${formatWind(wKmh, windUnit)}${
          gKmh != null ? ` / Raff. ${formatWind(gKmh, windUnit)}` : ''
        }`,
      });
    }

    return pins;
  }, [nearbyLocalStations, nearbyMetars, windCircleRadiusM, windUnit]);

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
        mapType={hybridMap && !topoMap ? 'hybrid' : 'standard'}
        showsUserLocation
        showsCompass={false}
        legalLabelInsets={{ top: 0, right: 0, bottom: -50, left: 16 }}
        appleLogoInsets={{ top: 0, right: 0, bottom: -50, left: 16 }}
        initialRegion={mapRegion}
        onRegionChange={handleMapRegionChange}
        onRegionChangeComplete={handleMapRegionChangeComplete}
        onPress={(e) => {
          if (!routeMode) return;
          const { latitude, longitude } = e.nativeEvent.coordinate;
          handlePlaceRouteTarget(latitude, longitude);
        }}
        onLongPress={(e) => {
          const { latitude, longitude } = e.nativeEvent.coordinate;
          void handleSelectCoord(latitude, longitude);
        }}
      >
        {topoMap && (
          <UrlTile
            urlTemplate="https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade_Dark/MapServer/tile/{z}/{y}/{x}"
            maximumNativeZ={16}
            maximumZ={19}
            tileSize={256}
            flipY={false}
            opacity={0.42}
            zIndex={-1}
          />
        )}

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

        {/* Geographically anchored curved wind field — zIndex=-10 keeps it behind the GPS dot and all pins */}
        {windVectorsEnabled && wind?.directionDeg != null && (
          <Marker
            coordinate={activeLocation}
            anchor={{ x: 0.5, y: 0.5 }}
            zIndex={-10}
            tappable={false}
            pointerEvents="none"
          >
            <WindMapOverlay
              windFromDeg={wind.directionDeg}
              windSpeedKmh={wind.speedKmh ?? 8}
              color={windColor}
              sectors={spatialWind?.sectors}
              diameterPxSV={windDiameterPxSV}
              gestureOpacitySV={windGestureOpacitySV}
              masterPhaseSV={windMasterPhaseSV}
              diameterPx={windZoneScreen.diameterPx}
              maxWindKmh={limits.maxWindKmh}
              restartToken={windRestartToken}
            />
          </Marker>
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
              zIndex={5}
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
              zIndex={5}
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
                zIndex={5}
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

        {/* Live Weather Station / Anemometer & METAR Pins */}
        {liveStationPins.map((pin) => (
          <Marker
            key={pin.id}
            coordinate={{
              latitude: pin.latitude,
              longitude: pin.longitude,
            }}
            title={pin.title}
            description={pin.description}
            pinColor="#FF9F0A"
            zIndex={6}
          />
        ))}

        {/* Active waypoint — wind + gusts callout pin lifted cleanly ABOVE the GPS dot */}
        {(() => {
          const windDirLabel =
            wind?.speedKmh != null && wind.speedKmh <= 2
              ? 'CALMO'
              : degreesToCompass(wind?.directionDeg ?? null);
          return (
            <Marker
              key={`pin-${windSpeedDisp}-${windGustDisp ?? 'none'}-${windUnit}-${windColor}-${windDirLabel}`}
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
                  <Text style={styles.windPinDir}>{windDirLabel}</Text>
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
          );
        })()}

        {/* Point A -> Point B Straight-Line Route & Draggable Target Pin */}
        {routeTarget && routeAnalysis && (
          <>
            <Polyline
              coordinates={[activeLocation, routeTarget]}
              strokeColor={STATUS_COLORS[routeAnalysis.status].solid}
              strokeWidth={3}
              lineDashPattern={[8, 6]}
              zIndex={9}
            />
            <Marker
              coordinate={routeTarget}
              draggable
              onDragEnd={(e) => {
                const { latitude, longitude } = e.nativeEvent.coordinate;
                handlePlaceRouteTarget(latitude, longitude);
              }}
              anchor={{ x: 0.5, y: 1 }}
              zIndex={11}
            >
              <Animated.View style={[styles.routePinWrap, routePinAnimStyle]}>
                <View
                  style={[
                    styles.routePinBubble,
                    { borderColor: STATUS_COLORS[routeAnalysis.status].solid },
                  ]}
                >
                  <Text
                    style={[
                      styles.routePinBadge,
                      { backgroundColor: STATUS_COLORS[routeAnalysis.status].solid },
                    ]}
                  >
                    B
                  </Text>
                  <Text style={styles.routePinDist}>
                    {formatKm(routeAnalysis.distanceM)}
                  </Text>
                </View>
                <View
                  style={[
                    styles.routePinPointer,
                    { borderTopColor: STATUS_COLORS[routeAnalysis.status].solid },
                  ]}
                />
              </Animated.View>
            </Marker>
          </>
        )}

        {/* Subtle spatial wind mini-pins (N, E, S, W + MAX/MIN outliers) */}
        {windVectorsEnabled &&
          spatialWind &&
          windZoneScreen.diameterPx >= 145 &&
          spatialWind.sectors
            .filter(
              (s) =>
                s.id !== 'center' &&
                !s.isVirtualStation &&
                (s.isCardinal ||
                  s.id === spatialWind.fastestOuterId ||
                  s.id === spatialWind.calmestOuterId)
            )
            .map((sector) => {
              const isMax = sector.id === spatialWind.fastestOuterId;
              const isMin = sector.id === spatialWind.calmestOuterId;
              const localColor = windSpeedToColor(
                sector.speedKmh,
                limits.maxWindKmh
              );
              const blowToDeg = (sector.directionDeg + 180) % 360;
              const speedDisp = Math.round(convertWind(sector.speedKmh, windUnit));
              const gustDisp = Math.round(convertWind(sector.gustKmh, windUnit));
              const u = windUnitLabel(windUnit);

              return (
                <Marker
                  key={`wind-mini-${sector.id}-${speedDisp}-${Math.round(blowToDeg)}-${isMax ? 'max' : isMin ? 'min' : 'std'}-${limits.maxWindKmh}`}
                  coordinate={sector.coordinate}
                  anchor={{ x: 0.5, y: 0.5 }}
                  zIndex={isMax || isMin ? 8 : 7}
                  tracksViewChanges={false}
                  onPress={() => {
                    if (hapticsEnabled) void Haptics.selectionAsync();
                    const tag = isMax ? ' · MAX' : isMin ? ' · MIN' : '';
                    showToast(
                      `${sector.label}${tag}: ${speedDisp} ${u} (raffiche ${gustDisp}) · da ${degreesToCompass(sector.directionDeg)}`
                    );
                  }}
                >
                  <View
                    style={[
                      styles.windMiniPill,
                      {
                        borderColor: isMax
                          ? '#FF9F0A'
                          : isMin
                            ? '#30D158'
                            : localColor,
                        borderWidth: isMax || isMin ? 1.35 : 1,
                      },
                    ]}
                  >
                    <View
                      style={{
                        transform: [{ rotate: `${blowToDeg}deg` }],
                      }}
                    >
                      <SymbolView
                        name="arrow.up"
                        size={9}
                        weight="bold"
                        tintColor={localColor}
                      />
                    </View>
                    <Text style={styles.windMiniSpeed}>{speedDisp}</Text>
                    {isMax && (
                      <Text style={[styles.windMiniTag, styles.windMiniTagMax]}>
                        MAX
                      </Text>
                    )}
                    {isMin && (
                      <Text style={[styles.windMiniTag, styles.windMiniTagMin]}>
                        MIN
                      </Text>
                    )}
                  </View>
                </Marker>
              );
            })}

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
            zIndex={9}
            onPress={() => {
              setActiveLocation({ ...spot.point, label: spot.name });
              if (hapticsEnabled) void Haptics.selectionAsync();
            }}
          />
        ))}
      </MapView>

      {/* Top-left floating Liquid Glass Wind Compass (tap to toggle live heading vs North-up) */}
      <View
        style={[
          styles.topLeftCompass,
          {
            top: Math.max(insets.top + 10, 14),
            left: Math.max(insets.left + 12, SPACING.md),
          },
        ]}
      >
        <MapWindCompass
          windFromDeg={wind?.directionDeg ?? null}
          windColor="#64D2FF"
          northUp={compassNorthUp}
          isCalm={wind?.speedKmh != null && wind.speedKmh <= 2}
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

      {/* Top-right Liquid Glass controls: 1 unified pill (Search, GPS, Bookmark) + 1 map layers sheet trigger */}
      {(() => {
        const iconSize = isLiquidGlassSupported ? 20 : 18;
        const topControlsPos = {
          top: Math.max(insets.top + 10, 14),
          right: Math.max(insets.right + 12, SPACING.md),
        };
        const primaryActions = (
          <>
            <Pressable
              onPress={() => router.push('/location-search')}
              style={styles.pillBtn}
              accessibilityLabel="Cerca località"
            >
              <SymbolView name="magnifyingglass" size={iconSize} tintColor="#FFFFFF" />
            </Pressable>
            <Pressable
              onPress={() => void handleCenterGps()}
              style={styles.pillBtn}
              accessibilityLabel="Centra su posizione GPS"
            >
              <SymbolView name="location.fill" size={iconSize} tintColor="#FFFFFF" />
            </Pressable>
            <Pressable
              onPress={() => {
                setSpotName(activeLocation.label || '');
                setSaveModalVisible(true);
              }}
              style={styles.pillBtn}
              accessibilityLabel="Salva spot di volo"
            >
              <SymbolView name="bookmark.fill" size={iconSize - 1} tintColor="#FFFFFF" />
            </Pressable>
          </>
        );

        const layersTrigger = (
          <Pressable
            onPress={openLayersSheet}
            style={styles.glassCirclePressable}
            accessibilityLabel="Visualizzazione mappa"
          >
            <SymbolView
              name="square.3.layers.3d.top.filled"
              size={iconSize}
              tintColor="#FFFFFF"
            />
          </Pressable>
        );

        const altitudeTrigger = (
          <Pressable
            onPress={openAltitudeSheet}
            style={styles.glassCirclePressable}
            accessibilityLabel={`Seleziona quota di volo, attuale ${altitude} metri`}
          >
            <View style={styles.altBtnStack}>
              <Text style={styles.altBtnValue}>{altitude}</Text>
              <Text style={styles.altBtnUnit}>m</Text>
            </View>
          </Pressable>
        );

        const routeActive = routeMode || routeTarget != null;
        const routeTrigger = (
          <Pressable
            onPress={handleToggleRouteMode}
            style={styles.glassCirclePressable}
            accessibilityLabel={
              routeActive
                ? 'Rimuovi rotta punto B'
                : 'Misura rotta e vento verso punto B'
            }
          >
            <SymbolView
              name="point.topleft.down.to.point.bottomright.curvepath"
              size={iconSize}
              tintColor={routeActive ? '#64D2FF' : '#FFFFFF'}
            />
          </Pressable>
        );

        return isLiquidGlassSupported ? (
          <LiquidGlassContainerView
            spacing={layout.isCompactLandscape ? 6 : 8}
            style={[styles.topControls, topControlsPos]}
          >
            <LiquidGlassView
              interactive
              effect="regular"
              colorScheme="dark"
              style={styles.unifiedPillGlass}
            >
              {primaryActions}
            </LiquidGlassView>

            <LiquidGlassView
              interactive
              effect="regular"
              colorScheme="dark"
              style={styles.glassCircleBtn}
            >
              {layersTrigger}
            </LiquidGlassView>

            <LiquidGlassView
              interactive
              effect="regular"
              colorScheme="dark"
              style={styles.glassCircleBtn}
            >
              {altitudeTrigger}
            </LiquidGlassView>

            <LiquidGlassView
              interactive
              effect="regular"
              colorScheme="dark"
              style={styles.glassCircleBtn}
            >
              {routeTrigger}
            </LiquidGlassView>
          </LiquidGlassContainerView>
        ) : (
          <View style={[styles.topControls, topControlsPos]}>
            <GlassCard style={styles.pillStack} contentStyle={styles.pillStackContent}>
              {primaryActions}
            </GlassCard>
            <GlassCard style={styles.pillStack} contentStyle={styles.circleFallbackContent}>
              {layersTrigger}
            </GlassCard>
            <GlassCard style={styles.pillStack} contentStyle={styles.circleFallbackContent}>
              {altitudeTrigger}
            </GlassCard>
            <GlassCard style={styles.pillStack} contentStyle={styles.circleFallbackContent}>
              {routeTrigger}
            </GlassCard>
          </View>
        );
      })()}

      {toast && (
        <Animated.View
          pointerEvents="none"
          entering={FadeInUp.duration(200)}
          exiting={FadeOutUp.duration(180)}
          style={[
            styles.toastHost,
            {
              top: Math.max(insets.top + 10, 14),
              paddingLeft: insets.left + 106,
              paddingRight: insets.right + 68,
            },
          ]}
        >
          {isLiquidGlassSupported ? (
            <LiquidGlassView
              effect="regular"
              colorScheme="dark"
              style={styles.toastGlass}
            >
              <Text style={styles.toastText}>{toast}</Text>
            </LiquidGlassView>
          ) : (
            <GlassCard style={styles.toastGlass} contentStyle={styles.toastFallbackContent}>
              <Text style={styles.toastText}>{toast}</Text>
            </GlassCard>
          )}
        </Animated.View>
      )}

      {/* Bottom floating dock: wind forecast time slider (Ora -> +1h) + telemetry card */}
      <View
        style={[
          styles.bottomDock,
          layout.isTablet && (() => {
            const sideClearance = Math.max(insets.left, insets.right) + 114;
            const maxCenteredW = Math.max(280, layout.width - sideClearance * 2);
            const cardW = Math.min(
              layout.isCompactLandscape ? 420 : 460,
              maxCenteredW
            );
            return {
              left: Math.round((layout.width - cardW) / 2),
              right: undefined,
              width: cardW,
              bottom: layout.isCompactLandscape
                ? Math.max(insets.bottom + 64, 68)
                : Math.max(insets.bottom + 76, 88),
            };
          })(),
        ]}
        pointerEvents="box-none"
      >
        {windVectorsEnabled && (
          <MapWindTimeSlider
            offsetMin={windOffsetMin}
            nowMs={nowMs}
            accentColor={windColor}
            hapticsEnabled={hapticsEnabled}
            onChangeOffset={setWindOffsetMin}
          />
        )}

        <GestureDetector gesture={sheetPanGesture}>
          <Animated.View style={[styles.bottomSheet, sheetRadiusAnimStyle]}>
          {(() => {
            const innerContent = (
              <View style={styles.sheetContent}>
                {/* Top Apple Maps-style grabber handle (tap or drag up/down) */}
                <Pressable
                  onPress={toggleSheetExpanded}
                  style={styles.sheetGrabberWrap}
                  hitSlop={10}
                  accessibilityLabel={
                    sheetExpanded ? 'Comprimi scheda info' : 'Espandi scheda info'
                  }
                >
                  <View style={styles.sheetGrabber} />
                </Pressable>

                {/* Row 1: Spot header + Flight verdict/altitude */}
                <View style={styles.sheetHeader}>
                  <Pressable
                    onPress={toggleSheetExpanded}
                    style={styles.sheetHeaderLeft}
                  >
                    <View style={styles.titleRow}>
                      <View style={[styles.dot, { backgroundColor: statusColor }]} />
                      <Text style={styles.spotTitle} numberOfLines={1}>
                        {activeLocation.label || formatCoords(activeLocation, 4)}
                      </Text>
                    </View>
                  </Pressable>

                  {routeMode && !routeTarget && (
                    <LiquidGlassButton
                      onPress={openSearchRouteTarget}
                      variant="primary"
                      borderRadius={RADIUS.pill}
                      contentStyle={styles.searchRouteBtn}
                    >
                      <SymbolView
                        name="magnifyingglass"
                        size={13}
                        tintColor="#FFFFFF"
                      />
                      <Text style={styles.searchRouteBtnText}>Cerca B</Text>
                    </LiquidGlassButton>
                  )}
                </View>

                {/* Always-mounted expandable body driven smoothly 1:1 at 120fps */}
                <Animated.View
                  style={[styles.sheetBodyClip, sheetBodyAnimStyle]}
                  pointerEvents={sheetExpanded ? 'auto' : 'none'}
                >
                  <View
                    style={styles.sheetBodyInner}
                    onLayout={(e) => {
                      if (isDismissingRouteRef.current) return;
                      const h = Math.ceil(e.nativeEvent.layout.height);
                      if (h <= 20) return;
                      if (!hasMeasuredBodyRef.current || expandProgressSV.get() <= 0.05) {
                        hasMeasuredBodyRef.current = true;
                        bodyHeightSV.set(h);
                      } else {
                        bodyHeightSV.set(
                          withTiming(h, {
                            duration: 220,
                            easing: Easing.out(Easing.cubic),
                          })
                        );
                      }
                    }}
                  >
                    {/* Active Route A -> B Distance & Wind Analysis */}
                    {routeAnalysis && (() => {
                      const u = windUnitLabel(windUnit);
                      const fmtWindComp = (headKmh: number) => {
                        const val = Math.round(convertWind(Math.abs(headKmh), windUnit));
                        if (val < 1) return `Calmo`;
                        return headKmh > 0 ? `Contro ${val} ${u}` : `Coda ${val} ${u}`;
                      };
                      const crossVal = Math.round(
                        convertWind(routeAnalysis.crosswindKmh, windUnit)
                      );
                      const routeColor = STATUS_COLORS[routeAnalysis.status].solid;

                      return (
                        <Animated.View style={routeBoxAnimStyle}>
                          <View
                            style={styles.routeBox}
                            onLayout={(e) => {
                              if (isDismissingRouteRef.current) return;
                              const h = Math.ceil(e.nativeEvent.layout.height);
                              if (h > 10) routeBoxHeightSV.set(h);
                            }}
                          >
                          <View style={styles.routeBoxHeader}>
                            <View style={styles.routeBoxTitleRow}>
                              <SymbolView
                                name="point.topleft.down.to.point.bottomright.curvepath"
                                size={12}
                                tintColor={routeColor}
                              />
                              <Text style={styles.routeBoxTitle} numberOfLines={1}>
                                ROTTA A → B · {formatKm(routeAnalysis.distanceM)} ·{' '}
                                {degreesToCompass(routeAnalysis.bearingDeg)}{' '}
                                {routeAnalysis.bearingDeg}°
                              </Text>
                            </View>
                            <View style={styles.routeBoxActions}>
                              <Pressable
                                onPress={openSearchRouteTarget}
                                hitSlop={8}
                                accessibilityLabel="Cerca località punto B"
                              >
                                <SymbolView
                                  name="magnifyingglass.circle.fill"
                                  size={17}
                                  tintColor="#64D2FF"
                                />
                              </Pressable>
                              <Pressable
                                onPress={handleClearRoute}
                                hitSlop={8}
                                accessibilityLabel="Rimuovi rotta punto B"
                              >
                                <SymbolView
                                  name="xmark.circle.fill"
                                  size={17}
                                  tintColor="rgba(255,255,255,0.45)"
                                />
                              </Pressable>
                            </View>
                          </View>

                          <View style={styles.telemetryGrid}>
                            <View style={styles.telemetryTile}>
                              <View style={styles.tileHeader}>
                                <SymbolView
                                  name="arrow.up.right"
                                  size={11}
                                  tintColor={
                                    routeAnalysis.headwindOutKmh > 12
                                      ? '#FF9F0A'
                                      : '#30D158'
                                  }
                                />
                                <Text style={styles.tileLabel}>ANDATA</Text>
                              </View>
                              <Text style={styles.tileValue} numberOfLines={1}>
                                {fmtWindComp(routeAnalysis.headwindOutKmh)}
                              </Text>
                              <Text style={styles.tileSub} numberOfLines={1}>
                                {routeAnalysis.outboundMin != null
                                  ? `~${routeAnalysis.outboundMin} min · ${Math.round(convertWind(routeAnalysis.groundSpeedOutKmh, windUnit))} ${u}`
                                  : 'Vento troppo forte'}
                              </Text>
                            </View>

                            <View style={styles.telemetryTile}>
                              <View style={styles.tileHeader}>
                                <SymbolView
                                  name="arrow.down.left"
                                  size={11}
                                  tintColor={
                                    routeAnalysis.headwindReturnKmh >= 15
                                      ? '#FF453A'
                                      : routeAnalysis.headwindReturnKmh > 5
                                        ? '#FFD60A'
                                        : '#30D158'
                                  }
                                />
                                <Text style={styles.tileLabel}>RITORNO</Text>
                              </View>
                              <Text style={styles.tileValue} numberOfLines={1}>
                                {fmtWindComp(routeAnalysis.headwindReturnKmh)}
                              </Text>
                              <Text style={styles.tileSub} numberOfLines={1}>
                                {routeAnalysis.returnMin != null
                                  ? `~${routeAnalysis.returnMin} min · ${Math.round(convertWind(routeAnalysis.groundSpeedReturnKmh, windUnit))} ${u}`
                                  : 'Rientro impossibile'}
                              </Text>
                            </View>

                            <View style={styles.telemetryTile}>
                              <View style={styles.tileHeader}>
                                <SymbolView
                                  name="wind"
                                  size={11}
                                  tintColor="#64D2FF"
                                />
                                <Text style={styles.tileLabel}>TRAVERSO</Text>
                              </View>
                              <Text style={styles.tileValue} numberOfLines={1}>
                                {crossVal} {u}
                              </Text>
                              <Text style={styles.tileSub} numberOfLines={1}>
                                Quota {altitude} m AGL
                              </Text>
                            </View>

                            <View style={styles.telemetryTile}>
                              <View style={styles.tileHeader}>
                                <SymbolView
                                  name="battery.75percent"
                                  size={11}
                                  tintColor={routeColor}
                                />
                                <Text style={styles.tileLabel}>BATTERIA A+R</Text>
                              </View>
                              <Text
                                style={[styles.tileValue, { color: routeColor }]}
                                numberOfLines={1}
                              >
                                {routeAnalysis.roundTripBatteryPct != null
                                  ? `-${routeAnalysis.roundTripBatteryPct}% · ${routeAnalysis.roundTripMin} min`
                                  : 'N/D'}
                              </Text>
                              <Text style={styles.tileSub} numberOfLines={1}>
                                {routeAnalysis.remainingBatteryAtHomePct != null
                                  ? `Rientri col ~${routeAnalysis.remainingBatteryAtHomePct}%`
                                  : 'Fuori portata'}
                              </Text>
                            </View>
                          </View>

                          <Text style={styles.routeAdvice}>
                            {routeAnalysis.advice}
                          </Text>
                          </View>
                        </Animated.View>
                      );
                    })()}

                    {/* Row 2: Structured 2-column telemetry tiles for active map layers */}
                    {(rfEnabled || rthEnvelope || solarOverlay || radarEnabled || (windVectorsEnabled && spatialWind)) && (
                      <View style={styles.telemetryGrid}>
                        {windVectorsEnabled && spatialWind && (
                          <View style={styles.telemetryTile}>
                            <View style={styles.tileHeader}>
                              <SymbolView
                                name="wind"
                                size={12}
                                tintColor="#64D2FF"
                              />
                              <Text style={styles.tileLabel}>VELOCITÀ VENTO</Text>
                            </View>
                            <Text style={styles.tileValue} numberOfLines={1}>
                              Max{' '}
                              {Math.round(
                                convertWind(spatialWind.maxSpeedKmh, windUnit)
                              )}
                              /
                              {Math.round(
                                convertWind(spatialWind.maxGustKmh, windUnit)
                              )}{' '}
                              {windUnitLabel(windUnit)}
                            </Text>
                          </View>
                        )}

                        {rfEnabled && (
                          <View style={styles.telemetryTile}>
                            <View style={styles.tileHeader}>
                              <SymbolView
                                name="antenna.radiowaves.left.and.right"
                                size={12}
                                tintColor="#30D158"
                              />
                              <Text style={styles.tileLabel}>SEGNALE RADIO</Text>
                            </View>
                            <Text style={styles.tileValue} numberOfLines={1}>
                              {rfLoading && !rfCoverage
                                ? 'Calcolo...'
                                : rfCoverage
                                  ? `${formatKm(rfCoverage.minRangeM)}–${formatKm(rfCoverage.maxRangeM)}`
                                  : 'N/D'}
                            </Text>
                          </View>
                        )}

                        {rthEnvelope && (
                          <View style={styles.telemetryTile}>
                            <View style={styles.tileHeader}>
                              <SymbolView
                                name="arrow.uturn.backward.circle.fill"
                                size={12}
                                tintColor="#FF9F0A"
                              />
                              <Text style={styles.tileLabel}>RTH SICURO</Text>
                            </View>
                            <Text style={styles.tileValue} numberOfLines={1}>
                              {formatKm(rthEnvelope.upwindRangeM)} /{' '}
                              {formatKm(rthEnvelope.downwindRangeM)}
                            </Text>
                          </View>
                        )}

                        {solarOverlay && (
                          <View style={styles.telemetryTile}>
                            <View style={styles.tileHeader}>
                              <SymbolView
                                name="sun.max.fill"
                                size={12}
                                tintColor="#FFD60A"
                              />
                              <Text style={styles.tileLabel}>SOLE</Text>
                            </View>
                            <Text style={styles.tileValue} numberOfLines={1}>
                              {solarOverlay.currentElev > 0
                                ? `${Math.round(solarOverlay.currentAz)}° ${degreesToCompass(solarOverlay.currentAz)} · ${Math.round(solarOverlay.currentElev)}°`
                                : 'Sotto orizzonte'}
                            </Text>
                            <Text style={styles.tileSub} numberOfLines={1}>
                              {solarOverlay.sunriseTime} – {solarOverlay.sunsetTime}
                            </Text>
                          </View>
                        )}

                        {radarEnabled && (
                          <View style={styles.telemetryTile}>
                            <View style={styles.tileHeader}>
                              <SymbolView
                                name="cloud.rain.fill"
                                size={12}
                                tintColor="#54B4FF"
                              />
                              <Text style={styles.tileLabel}>PIOGGIA</Text>
                            </View>
                            <Text
                              style={[styles.tileValue, { color: rainStatus.color }]}
                              numberOfLines={1}
                            >
                              {rainStatus.title}
                            </Text>
                          </View>
                        )}
                      </View>
                    )}

                    {/* Row 3: Saved spots quick chips */}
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
                  </View>
                </Animated.View>
              </View>
            );

            return isLiquidGlassSupported ? (
              <LiquidGlassView
                effect="regular"
                colorScheme="dark"
                style={styles.sheetGlass}
              >
                {innerContent}
              </LiquidGlassView>
            ) : (
              <GlassCard contentStyle={styles.sheetFallbackInner}>
                {innerContent}
              </GlassCard>
            );
          })()}
        </Animated.View>
        </GestureDetector>
      </View>

      {/* Apple Maps iOS 26-style draggable Liquid Glass "Visualizzazione" sheet */}
      <DraggableGlassSheet
        visible={layersMenuOpen}
        title="Visualizzazione"
        onClose={() => setLayersMenuOpen(false)}
      >
        {(() => {
          const layerItems = [
            {
              key: 'rf',
              label: 'Portata radio 3D',
              sub: 'Copertura segnale e rilievi',
              icon: 'antenna.radiowaves.left.and.right' as const,
              color: '#30D158',
              active: rfEnabled,
              onToggle: () => setRfEnabled((v) => !v),
            },
            {
              key: 'rth',
              label: 'Area RTH sicuro',
              sub: 'Rientro controvento e a favore',
              icon: 'arrow.uturn.backward.circle.fill' as const,
              color: '#FF9F0A',
              active: rthEnabled,
              onToggle: () => setRthEnabled((v) => !v),
            },
            {
              key: 'wind',
              label: 'Scie di vento',
              sub: 'Flusso e intensità del vento',
              icon: 'wind' as const,
              color: '#64D2FF',
              active: windVectorsEnabled,
              onToggle: () => setWindVectorsEnabled((v) => !v),
            },
            {
              key: 'sun',
              label: 'Direzione sole',
              sub: 'Azimut live, alba e tramonto',
              icon: 'sun.max.fill' as const,
              color: '#FFD60A',
              active: sunOverlayEnabled,
              onToggle: () => setSunOverlayEnabled((v) => !v),
            },
            {
              key: 'radar',
              label: 'Radar pioggia live',
              sub: 'Precipitazioni in tempo reale',
              icon: 'cloud.rain.fill' as const,
              color: '#0A84FF',
              active: radarEnabled,
              onToggle: () => setRadarEnabled((v) => !v),
            },
          ];

          return (
            <>
              {/* Map style segmented pill selector (Esplora vs Satellite vs Rilievi) */}
              <View style={styles.mapModeRow}>
                <Pressable
                  onPress={() => {
                    setHybridMap(false);
                    setTopoMap(false);
                    if (hapticsEnabled) void Haptics.selectionAsync();
                  }}
                  style={[
                    styles.mapModeCard,
                    !hybridMap && !topoMap && styles.mapModeCardActive,
                  ]}
                >
                  <View
                    style={[
                      styles.mapModeIconWrap,
                      !hybridMap && !topoMap && styles.mapModeIconWrapActive,
                    ]}
                  >
                    <SymbolView
                      name="map.fill"
                      size={22}
                      tintColor={!hybridMap && !topoMap ? '#FFFFFF' : 'rgba(255,255,255,0.6)'}
                    />
                  </View>
                  <Text
                    style={[
                      styles.mapModeLabel,
                      !hybridMap && !topoMap && styles.mapModeLabelActive,
                    ]}
                  >
                    Esplora
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setHybridMap(true);
                    setTopoMap(false);
                    if (hapticsEnabled) void Haptics.selectionAsync();
                  }}
                  style={[
                    styles.mapModeCard,
                    hybridMap && !topoMap && styles.mapModeCardActive,
                  ]}
                >
                  <View
                    style={[
                      styles.mapModeIconWrap,
                      hybridMap && !topoMap && styles.mapModeIconWrapActive,
                    ]}
                  >
                    <SymbolView
                      name="globe.europe.africa.fill"
                      size={22}
                      tintColor={hybridMap && !topoMap ? '#FFFFFF' : 'rgba(255,255,255,0.6)'}
                    />
                  </View>
                  <Text
                    style={[
                      styles.mapModeLabel,
                      hybridMap && !topoMap && styles.mapModeLabelActive,
                    ]}
                  >
                    Satellite
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setHybridMap(false);
                    setTopoMap(true);
                    if (hapticsEnabled) void Haptics.selectionAsync();
                  }}
                  style={[
                    styles.mapModeCard,
                    topoMap && styles.mapModeCardActive,
                  ]}
                >
                  <View
                    style={[
                      styles.mapModeIconWrap,
                      topoMap && styles.mapModeIconWrapActive,
                    ]}
                  >
                    <SymbolView
                      name="mountain.2.fill"
                      size={22}
                      tintColor={topoMap ? '#FFFFFF' : 'rgba(255,255,255,0.6)'}
                    />
                  </View>
                  <Text
                    style={[
                      styles.mapModeLabel,
                      topoMap && styles.mapModeLabelActive,
                    ]}
                  >
                    Rilievi
                  </Text>
                </Pressable>
              </View>

              {/* Grouped flight layers section (Apple Maps iOS 26 style) */}
              <Text style={styles.layersSectionTitle}>Livelli di volo</Text>
              <View style={styles.layersListCard}>
                {layerItems.map((item, idx) => (
                  <React.Fragment key={item.key}>
                    {idx > 0 && <View style={styles.layersRowDivider} />}
                    <Pressable
                      onPress={() => {
                        item.onToggle();
                        if (hapticsEnabled) void Haptics.selectionAsync();
                      }}
                      style={styles.layersRow}
                    >
                      <View
                        style={[
                          styles.layersBadge,
                          {
                            backgroundColor: item.active
                              ? item.color
                              : 'rgba(255, 255, 255, 0.12)',
                          },
                        ]}
                      >
                        <SymbolView
                          name={item.icon}
                          size={15}
                          tintColor={
                            item.active ? '#FFFFFF' : 'rgba(255, 255, 255, 0.55)'
                          }
                        />
                      </View>
                      <View style={styles.layersRowText}>
                        <Text style={styles.layersRowTitle}>{item.label}</Text>
                        <Text style={styles.layersRowSub}>{item.sub}</Text>
                      </View>
                      {item.active && (
                        <SymbolView
                          name="checkmark"
                          size={15}
                          tintColor="#0A84FF"
                          weight="semibold"
                        />
                      )}
                    </Pressable>
                  </React.Fragment>
                ))}
              </View>
            </>
          );
        })()}
      </DraggableGlassSheet>

      {/* Apple Maps iOS 26-style draggable Liquid Glass "Quota di volo" sheet */}
      <DraggableGlassSheet
        visible={altitudeSheetOpen}
        title="Quota di volo"
        onClose={() => setAltitudeSheetOpen(false)}
      >
        {(() => {
          const altitudeOptions: readonly {
            value: AltitudeAGL;
            title: string;
            sub: string;
          }[] = [
            { value: 10, title: '10 m AGL', sub: 'Decollo e volo basso' },
            { value: 80, title: '80 m AGL', sub: 'Quota standard crociera' },
            { value: 120, title: '120 m AGL', sub: 'Limite massimo Open' },
            { value: 180, title: '180 m AGL', sub: 'Quota alta / rilievi' },
          ];

          return (
            <View style={styles.layersListCard}>
              {altitudeOptions.map((opt, idx) => {
                const isSelected = altitude === opt.value;
                const level = currentHour?.wind[opt.value];
                const spd =
                  level?.speedKmh != null
                    ? Math.round(convertWind(level.speedKmh, windUnit))
                    : null;
                const gst =
                  level?.gustKmh != null
                    ? Math.round(convertWind(level.gustKmh, windUnit))
                    : null;
                const levelColor = windSpeedToColor(
                  level?.speedKmh ?? 0,
                  limits.maxWindKmh
                );

                return (
                  <React.Fragment key={opt.value}>
                    {idx > 0 && <View style={styles.layersRowDivider} />}
                    <Pressable
                      onPress={() => {
                        setAltitude(opt.value);
                        setAltitudeSheetOpen(false);
                        if (hapticsEnabled) void Haptics.selectionAsync();
                      }}
                      style={styles.layersRow}
                    >
                      <View
                        style={[
                          styles.layersBadge,
                          {
                            backgroundColor: isSelected
                              ? '#0A84FF'
                              : 'rgba(255, 255, 255, 0.12)',
                          },
                        ]}
                      >
                        <SymbolView
                          name="arrow.up.and.down"
                          size={14}
                          tintColor={
                            isSelected ? '#FFFFFF' : 'rgba(255, 255, 255, 0.65)'
                          }
                        />
                      </View>

                      <View style={styles.layersRowText}>
                        <Text style={styles.layersRowTitle}>{opt.title}</Text>
                        <Text style={styles.layersRowSub}>{opt.sub}</Text>
                      </View>

                      {spd != null && (
                        <View style={styles.altRowWindBadge}>
                          <View
                            style={[
                              styles.altRowWindDot,
                              { backgroundColor: levelColor },
                            ]}
                          />
                          <Text style={styles.altRowWindText}>
                            {spd}
                            {gst != null ? `/${gst}` : ''} {windUnitLabel(windUnit)}
                          </Text>
                        </View>
                      )}

                      {isSelected && (
                        <SymbolView
                          name="checkmark"
                          size={15}
                          tintColor="#0A84FF"
                          weight="semibold"
                        />
                      )}
                    </Pressable>
                  </React.Fragment>
                );
              })}
            </View>
          );
        })()}
      </DraggableGlassSheet>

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
  pillDivider: {
    width: 24,
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    marginVertical: 2,
  },
  toastHost: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  toastGlass: {
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    overflow: 'hidden',
    maxWidth: 300,
  },
  toastFallbackContent: {
    padding: 0,
  },
  toastText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 16,
  },
  bottomDock: {
    position: 'absolute',
    left: 22,
    right: 22,
    bottom: 98,
    gap: 8,
  },
  bottomSheet: {
    overflow: 'hidden',
  },
  sheetGlass: {
    borderRadius: 26,
    overflow: 'hidden',
  },
  sheetFallbackInner: {
    padding: 0,
  },
  sheetContent: {
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 10,
  },
  sheetGrabberWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
    marginBottom: 4,
  },
  sheetGrabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.36)',
  },
  sheetBodyClip: {
    overflow: 'hidden',
  },
  sheetBodyInner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    gap: 7,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  sheetHeaderLeft: {
    flex: 1,
    gap: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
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
  spotSubtitle: {
    fontSize: 11,
    fontWeight: '500',
    color: COLORS.secondaryLabel,
    paddingLeft: 16,
    fontVariant: ['tabular-nums'],
  },
  telemetryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  telemetryTile: {
    flexGrow: 1,
    flexBasis: '46%',
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 11,
    paddingHorizontal: 9,
    paddingVertical: 5,
    gap: 1,
  },
  tileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tileLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.35,
    color: COLORS.secondaryLabel,
  },
  tileValue: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.label,
    fontVariant: ['tabular-nums'],
  },
  tileSub: {
    fontSize: 10,
    fontWeight: '500',
    color: COLORS.tertiaryLabel,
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
  routePinWrap: {
    alignItems: 'center',
  },
  routePinBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(10, 15, 26, 0.92)',
    borderWidth: 2,
    shadowColor: '#000000',
    shadowOpacity: 0.4,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  routePinBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    textAlign: 'center',
    lineHeight: 18,
    fontSize: 11,
    fontWeight: '800',
    color: '#0A0F1A',
    overflow: 'hidden',
  },
  routePinDist: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  routePinPointer: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderTopWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginTop: -1,
  },
  windMiniPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(10, 15, 26, 0.78)',
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  windMiniSpeed: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#F4F7FB',
    fontVariant: ['tabular-nums'],
  },
  windMiniTag: {
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.3,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 6,
    overflow: 'hidden',
  },
  windMiniTagMax: {
    backgroundColor: 'rgba(255, 159, 10, 0.24)',
    color: '#FFB340',
  },
  windMiniTagMin: {
    backgroundColor: 'rgba(48, 209, 88, 0.22)',
    color: '#5CE07B',
  },
  searchRouteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  searchRouteBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  routeBox: {
    gap: 7,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.14)',
  },
  routeBoxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  routeBoxActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  routeBoxTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
  },
  routeBoxTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: 'rgba(255, 255, 255, 0.82)',
    fontVariant: ['tabular-nums'],
  },
  routeAdvice: {
    fontSize: 11.5,
    lineHeight: 15,
    color: 'rgba(255, 255, 255, 0.72)',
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
    maxWidth: 440,
    alignSelf: 'center',
    borderRadius: 28,
    padding: 20,
    overflow: 'hidden',
  },
  modalCard: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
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
  layersModalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 14,
    paddingBottom: 26,
  },
  layersModalScrim: {
    backgroundColor: 'rgba(4, 8, 16, 0.36)',
  },
  layersSheetWrap: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  layersSheetGlass: {
    width: '100%',
    borderRadius: 34,
    overflow: 'hidden',
  },
  layersSheetInner: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 20,
  },
  modalGrabberWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    marginBottom: 10,
  },
  layersTitle: {
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.4,
    color: '#FFFFFF',
    marginBottom: 14,
  },
  mapModeRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 18,
  },
  mapModeCard: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 2,
    borderColor: 'transparent',
    gap: 6,
  },
  mapModeCardActive: {
    backgroundColor: 'rgba(10, 132, 255, 0.16)',
    borderColor: '#0A84FF',
  },
  mapModeIconWrap: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapModeIconWrapActive: {
    backgroundColor: '#0A84FF',
  },
  mapModeLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.7)',
  },
  mapModeLabelActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  layersSectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 8,
    paddingLeft: 2,
  },
  layersListCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
  },
  layersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
  },
  layersRowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginLeft: 58,
  },
  layersBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  layersRowText: {
    flex: 1,
    gap: 1,
  },
  layersRowTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  layersRowSub: {
    fontSize: 11.5,
    color: 'rgba(255, 255, 255, 0.58)',
  },
  altBtnStack: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  altBtnValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  altBtnUnit: {
    fontSize: 9.5,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.72)',
    lineHeight: 11,
  },
  altRowWindBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  altRowWindDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  altRowWindText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.85)',
    fontVariant: ['tabular-nums'],
  },
});
