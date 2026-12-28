import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { MAX_METAR_DISTANCE_KM } from '@/api';
import { FlightTimeCard } from '@/components/dashboard/FlightTimeCard';
import { IcingCondensationCard } from '@/components/dashboard/IcingCondensationCard';
import { LocalStationCard } from '@/components/dashboard/LocalStationCard';
import { MetarCard } from '@/components/dashboard/MetarCard';
import { MetricGrid } from '@/components/dashboard/MetricGrid';
import { StatusHero } from '@/components/dashboard/StatusHero';
import { DayTimelineScrubber } from '@/components/forecast/DayTimelineScrubber';
import { AnimatedAltitudeControl } from '@/components/ui/AnimatedAltitudeControl';
import { GlassCard } from '@/components/ui/GlassCard';
import {
  WeatherSkyBackground,
  WeatherVisualProvider,
} from '@/components/ui/WeatherSkyBackground';
import { WindCompassCard } from '@/components/ui/WindCompassCard';
import {
  assessIcingAndCondensation,
  estimateRealFlightTime,
  formatLocalIsoMinute,
  type AltitudeAGL,
  type FlightStatus,
} from '@/domain';
import { useFlightDashboard, useResponsiveLayout } from '@/hooks';
import { useSettingsStore } from '@/store/settings';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

export default function DashboardScreen() {
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [altitude, setAltitude] = useState<AltitudeAGL>(defaultAltitude);
  const [scrubEpochMs, setScrubEpochMs] = useState<number | undefined>(undefined);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const prevStatus = useRef<FlightStatus | null>(null);

  const handleChangeEpochMs = useCallback((ms: number) => {
    setScrubEpochMs(ms);
  }, []);

  const handleResetToNow = useCallback(() => {
    setScrubEpochMs(undefined);
  }, []);

  const {
    nowMs,
    location,
    spec,
    droneName,
    limits,
    forecast,
    currentKp,
    metar,
    localStation,
    gnss,
    currentHour,
    currentSun,
    verdict,
    isLoading,
    error,
    refetchAll,
  } = useFlightDashboard(altitude);

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    try {
      await refetchAll();
    } finally {
      setManualRefreshing(false);
    }
  };

  const todayIso = formatLocalIsoMinute(nowMs).slice(0, 10);

  const tempAtAltitude =
    currentHour?.temperatureC != null
      ? currentHour.temperatureC - altitude * 0.0065
      : null;

  const flightTimeEstimate = useMemo(() => {
    if (!currentHour) return null;
    const windAtAlt = currentHour.wind[altitude];
    const maxSpeedKmh =
      spec?.maxHorizontalSpeedMs != null
        ? spec.maxHorizontalSpeedMs * 3.6
        : limits.maxHorizontalSpeedKmh ?? 55;
    const groundElev = forecast?.elevationM ?? location.elevationM ?? 0;
    return estimateRealFlightTime({
      nominalFlightTimeMin: spec?.maxFlightTimeMin ?? 30,
      tempC: tempAtAltitude,
      windSpeedKmh: windAtAlt?.speedKmh ?? null,
      gustKmh: windAtAlt?.gustKmh ?? null,
      maxHorizontalSpeedKmh: maxSpeedKmh,
      elevationMslM: groundElev + altitude,
    });
  }, [currentHour, altitude, tempAtAltitude, spec, limits.maxHorizontalSpeedKmh, forecast?.elevationM, location.elevationM]);

  const icingAssessment = useMemo(() => {
    if (!currentHour) return null;
    return assessIcingAndCondensation({
      tempSurfaceC: currentHour.temperatureC,
      dewPointSurfaceC: currentHour.dewPointC,
      relativeHumidityPct: currentHour.relativeHumidityPct,
      altitudeAglM: altitude,
      precipitationMm: currentHour.precipitationMm,
      cloudBaseM: currentHour.cloudBaseM,
      weatherCode: currentHour.weatherCode,
    });
  }, [currentHour, altitude]);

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
        precipitationMm={currentHour?.precipitationMm ?? null}
        windSpeedKmh={currentHour?.wind[altitude]?.speedKmh ?? null}
        windGustKmh={currentHour?.wind[altitude]?.gustKmh ?? null}
        windDirectionDeg={currentHour?.wind[altitude]?.directionDeg ?? null}
        epochMs={nowMs}
        sun={currentSun}
      />
      <WeatherVisualProvider
        weatherCode={currentHour?.weatherCode ?? null}
        precipitationMm={currentHour?.precipitationMm ?? null}
        windSpeedKmh={currentHour?.wind[altitude]?.speedKmh ?? null}
        windGustKmh={currentHour?.wind[altitude]?.gustKmh ?? null}
        windDirectionDeg={currentHour?.wind[altitude]?.directionDeg ?? null}
      >
      <ScrollView
        style={styles.screen}
        scrollEnabled={!isScrubbing}
        contentContainerStyle={[
          styles.container,
          {
            paddingTop: insets.top + SPACING.md,
            paddingHorizontal: Math.max(
              layout.horizontalPadding,
              insets.left + 12,
              insets.right + 12
            ),
            maxWidth: layout.contentMaxWidth,
          },
        ]}
        refreshControl={
          <RefreshControl
            tintColor="#FFFFFF"
            refreshing={manualRefreshing}
            onRefresh={() => void handleManualRefresh()}
          />
        }
      >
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
              onPressDrone={() => router.push('/drone-picker')}
            />

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Quota di volo AGL</Text>
              <AnimatedAltitudeControl
                value={altitude}
                onChange={setAltitude}
                hapticsEnabled={hapticsEnabled}
              />
            </View>

            <WindCompassCard
              wind={currentHour.wind[altitude]}
              altitude={altitude}
              limits={limits}
              windUnit={windUnit}
            />

            <MetricGrid
              hour={currentHour}
              altitude={altitude}
              verdict={verdict}
              kp={currentKp}
              gnss={gnss}
              sun={currentSun}
              metar={metar && metar.distanceKm <= MAX_METAR_DISTANCE_KM ? metar : null}
            />

            {(flightTimeEstimate || icingAssessment) && (
              <View style={layout.useTwoColumnCards ? styles.twoColRow : styles.stackCol}>
                {flightTimeEstimate && (
                  <View style={layout.useTwoColumnCards ? styles.colFlex : undefined}>
                    <FlightTimeCard
                      estimate={flightTimeEstimate}
                      altitude={altitude}
                      tempC={tempAtAltitude}
                    />
                  </View>
                )}

                {icingAssessment && (
                  <View style={layout.useTwoColumnCards ? styles.colFlex : undefined}>
                    <IcingCondensationCard
                      assessment={icingAssessment}
                      altitude={altitude}
                    />
                  </View>
                )}
              </View>
            )}

            {forecast && forecast.hourly.length > 0 && (
              <DayTimelineScrubber
                hourly={forecast.hourly}
                minutely15={forecast.minutely15}
                sun={currentSun}
                altitude={altitude}
                limits={limits}
                elevationM={forecast.elevationM}
                kp={currentKp}
                windUnit={windUnit}
                selectedDate={todayIso}
                selectedEpochMs={scrubEpochMs ?? nowMs}
                nowMs={nowMs}
                hapticsEnabled={hapticsEnabled}
                onScrubbingChange={setIsScrubbing}
                onChangeEpochMs={handleChangeEpochMs}
                onResetToNow={handleResetToNow}
              />
            )}

            {(localStation || (metar && metar.distanceKm <= MAX_METAR_DISTANCE_KM)) && (
              <View style={layout.useTwoColumnCards ? styles.twoColRow : styles.stackCol}>
                {localStation && (
                  <View style={layout.useTwoColumnCards ? styles.colFlex : undefined}>
                    <LocalStationCard station={localStation} windUnit={windUnit} />
                  </View>
                )}

                {metar && metar.distanceKm <= MAX_METAR_DISTANCE_KM && (
                  <View style={layout.useTwoColumnCards ? styles.colFlex : undefined}>
                    <MetarCard metar={metar} windUnit={windUnit} />
                  </View>
                )}
              </View>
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
      </WeatherVisualProvider>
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
    width: '100%',
    alignSelf: 'center',
    gap: SPACING.lg,
    paddingBottom: 110,
  },
  twoColRow: {
    width: '100%',
    flexDirection: 'row',
    gap: SPACING.lg,
    alignItems: 'stretch',
  },
  stackCol: {
    width: '100%',
    gap: SPACING.lg,
  },
  colFlex: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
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
