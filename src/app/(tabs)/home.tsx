import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { MAX_METAR_DISTANCE_KM } from '@/api';
import { LocalStationCard } from '@/components/dashboard/LocalStationCard';
import { MetarCard } from '@/components/dashboard/MetarCard';
import { MetricGrid } from '@/components/dashboard/MetricGrid';
import { NowcastStrip } from '@/components/dashboard/NowcastStrip';
import { StatusHero } from '@/components/dashboard/StatusHero';
import { GlassCard } from '@/components/ui/GlassCard';
import { NativeSegmentedControl } from '@/components/ui/NativeSegmentedControl';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { WeatherSkyBackground } from '@/components/ui/WeatherSkyBackground';
import { ALTITUDES, type AltitudeAGL, type FlightStatus } from '@/domain';
import { useFlightDashboard } from '@/hooks';
import { useSettingsStore } from '@/store/settings';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

const ALTITUDE_LABELS = ALTITUDES.map((a) => `${a} m`);

export default function DashboardScreen() {
  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [altitude, setAltitude] = useState<AltitudeAGL>(defaultAltitude);
  const prevStatus = useRef<FlightStatus | null>(null);

  const {
    nowMs,
    location,
    droneName,
    forecast,
    currentKp,
    metar,
    localStation,
    gnss,
    currentHour,
    verdict,
    isLoading,
    isRefetching,
    error,
    refetchAll,
  } = useFlightDashboard(altitude);

  useEffect(() => {
    if (!verdict || !hapticsEnabled) return;
    if (prevStatus.current && prevStatus.current !== verdict.status) {
      const feedback =
        verdict.status === 'GO'
          ? Haptics.NotificationFeedbackType.Success
          : verdict.status === 'CAUTION'
            ? Haptics.NotificationFeedbackType.Warning
            : Haptics.NotificationFeedbackType.Error;
      void Haptics.notificationAsync(feedback);
    }
    prevStatus.current = verdict.status;
  }, [verdict, hapticsEnabled]);

  const selectedIndex = ALTITUDES.indexOf(altitude);
  const updatedTime = forecast
    ? new Date(forecast.fetchedAt).toLocaleTimeString('it-IT', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <View style={styles.root}>
      <WeatherSkyBackground
        weatherCode={currentHour?.weatherCode ?? null}
        isDay={currentHour?.isDay ?? true}
      />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            tintColor="#FFFFFF"
            refreshing={isRefetching}
            onRefresh={() => void refetchAll()}
          />
        }
      >
        <ScreenHeader title="UAV Drone" onSky />
      {isLoading && !verdict ? (
        <GlassCard style={styles.loadingCard}>
          <ActivityIndicator size="large" />
          <Text style={styles.loadingText}>
            Scarico meteo ICON-2I, NOAA Kp e satelliti GNSS...
          </Text>
        </GlassCard>
      ) : error && !verdict ? (
        <GlassCard>
          <Text style={styles.errorTitle}>Impossibile caricare le previsioni</Text>
          <Text style={styles.errorBody}>
            Controlla la connessione e trascina verso il basso per riprovare.
          </Text>
        </GlassCard>
      ) : (
        verdict &&
        currentHour && (
          <>
            <StatusHero
              verdict={verdict}
              location={location}
              droneName={droneName}
              modelSource={currentHour.source}
              confidence={currentHour.modelConfidence}
              onPressLocation={() => router.push('/location-search')}
              onPressDrone={() => router.push('/drones')}
            />

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Quota di volo AGL</Text>
              <NativeSegmentedControl
                values={ALTITUDE_LABELS}
                selectedIndex={selectedIndex >= 0 ? selectedIndex : 2}
                onChange={(event) => {
                  const next = ALTITUDES[event.nativeEvent.selectedSegmentIndex];
                  if (next) {
                    setAltitude(next);
                    if (hapticsEnabled) {
                      void Haptics.selectionAsync();
                    }
                  }
                }}
              />
            </View>

            <MetricGrid
              hour={currentHour}
              altitude={altitude}
              verdict={verdict}
              windUnit={windUnit}
              kp={currentKp}
              gnss={gnss}
            />

            {forecast && forecast.minutely15.length > 0 && (
              <NowcastStrip
                points={forecast.minutely15}
                nowMs={nowMs}
                windUnit={windUnit}
              />
            )}

            {localStation && (
              <LocalStationCard station={localStation} windUnit={windUnit} />
            )}

            {metar && metar.distanceKm <= MAX_METAR_DISTANCE_KM && (
              <MetarCard metar={metar} windUnit={windUnit} />
            )}

            {updatedTime && (
              <Text style={styles.timestamp}>
                Aggiornato alle {updatedTime} · Quota suolo{' '}
                {Math.round(forecast?.elevationM ?? 0)} m MSL
              </Text>
            )}
          </>
        )
      )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  container: {
    paddingHorizontal: SPACING.lg,
    gap: SPACING.lg,
    paddingBottom: 110,
  },
  loadingCard: {
    alignItems: 'center',
    paddingVertical: SPACING.xxl,
  },
  loadingText: {
    ...TYPOGRAPHY.body,
    color: COLORS.secondaryLabel,
    marginTop: SPACING.md,
    textAlign: 'center',
  },
  errorTitle: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
    marginBottom: SPACING.xs,
  },
  errorBody: {
    ...TYPOGRAPHY.body,
    color: COLORS.secondaryLabel,
  },
  section: {
    gap: SPACING.sm,
  },
  sectionTitle: {
    ...TYPOGRAPHY.sectionTitle,
    color: 'rgba(255,255,255,0.82)',
    marginLeft: SPACING.xs,
  },
  timestamp: {
    ...TYPOGRAPHY.caption,
    color: 'rgba(255,255,255,0.7)',
    textAlign: 'center',
  },
});
