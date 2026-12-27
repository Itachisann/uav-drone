import React, { useCallback, useMemo, useState } from 'react';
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
import { WindProfileChart } from '@/components/charts/WindProfileChart';
import { DailyForecastCard } from '@/components/forecast/DailyForecastCard';
import { DayTimelineScrubber } from '@/components/forecast/DayTimelineScrubber';
import { FlyableWindowsBar } from '@/components/forecast/FlyableWindowsBar';
import { PhotoLightCard } from '@/components/forecast/PhotoLightCard';
import { AnimatedAltitudeControl } from '@/components/ui/AnimatedAltitudeControl';
import { GlassCard } from '@/components/ui/GlassCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import {
  WeatherSkyBackground,
  WeatherVisualProvider,
} from '@/components/ui/WeatherSkyBackground';
import { WindCompassCard } from '@/components/ui/WindCompassCard';
import {
  formatCoords,
  formatLocalIsoMinute,
  interpolateAtEpoch,
  type AltitudeAGL,
} from '@/domain';
import { useFlightDashboard, useResponsiveLayout } from '@/hooks';
import { useSettingsStore } from '@/store/settings';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

export default function ForecastScreen() {
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [altitude, setAltitude] = useState<AltitudeAGL>(defaultAltitude);
  const [selectedEpochMs, setSelectedEpochMs] = useState<number | undefined>(undefined);
  const [scrubEpochMs, setScrubEpochMs] = useState<number | undefined>(undefined);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const handleScrubEpochMs = useCallback((ms: number) => {
    setScrubEpochMs(ms);
  }, []);

  const handleChangeEpochMs = useCallback((ms: number) => {
    setScrubEpochMs(undefined);
    setSelectedEpochMs(ms);
  }, []);

  const handleResetToNow = useCallback(() => {
    setScrubEpochMs(undefined);
    setSelectedEpochMs(undefined);
  }, []);

  const {
    nowMs,
    liveNowEpochMs,
    location,
    droneName,
    forecast,
    limits,
    currentKp,
    currentHour,
    currentSun,
    flyableWindows,
    isLoading,
    refetchAll,
  } = useFlightDashboard(altitude, selectedEpochMs);

  const [manualRefreshing, setManualRefreshing] = useState(false);
  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    try {
      await refetchAll();
    } finally {
      setManualRefreshing(false);
    }
  };

  const upcomingHourly = useMemo(() => {
    return (forecast?.hourly ?? []).filter((h) => h.epochMs >= liveNowEpochMs);
  }, [forecast?.hourly, liveNowEpochMs]);

  const activeEpochMs = selectedEpochMs ?? nowMs;
  const liveEpochMs = scrubEpochMs ?? activeEpochMs;
  const selectedDate = formatLocalIsoMinute(activeEpochMs).slice(0, 10);
  const todayDate = formatLocalIsoMinute(nowMs).slice(0, 10);

  const activePoint = useMemo(() => {
    if (!forecast) return currentHour;
    return (
      interpolateAtEpoch(
        liveEpochMs,
        forecast.hourly,
        forecast.minutely15,
        currentSun
      )?.point ?? currentHour
    );
  }, [forecast, liveEpochMs, currentSun, currentHour]);

  return (
    <View style={styles.root}>
      <WeatherSkyBackground
        weatherCode={activePoint?.weatherCode ?? null}
        isDay={activePoint?.isDay ?? true}
        precipitationMm={activePoint?.precipitationMm ?? null}
        windSpeedKmh={activePoint?.wind[altitude]?.speedKmh ?? null}
        windGustKmh={activePoint?.wind[altitude]?.gustKmh ?? null}
        windDirectionDeg={activePoint?.wind[altitude]?.directionDeg ?? null}
        epochMs={liveEpochMs}
        sun={currentSun}
      />

      <WeatherVisualProvider
        weatherCode={activePoint?.weatherCode ?? null}
        precipitationMm={activePoint?.precipitationMm ?? null}
        windSpeedKmh={activePoint?.wind[altitude]?.speedKmh ?? null}
        windGustKmh={activePoint?.wind[altitude]?.gustKmh ?? null}
        windDirectionDeg={activePoint?.wind[altitude]?.directionDeg ?? null}
      >
      <ScrollView
        style={styles.screen}
        scrollEnabled={!isScrubbing}
        contentContainerStyle={[
          styles.container,
          {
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
        <ScreenHeader
          title="Previsioni"
          subtitle={`${location.label || formatCoords(location, 3)} · ${droneName}`}
          onSky
        />

        <AnimatedAltitudeControl
          value={altitude}
          onChange={setAltitude}
          hapticsEnabled={hapticsEnabled}
        />

        {isLoading && !forecast ? (
          <GlassCard style={styles.loadingCard}>
            <ActivityIndicator size="large" />
            <Text style={styles.loadingText}>Carico previsioni 7 giorni...</Text>
          </GlassCard>
        ) : !forecast ? (
          <GlassCard>
            <Text style={styles.title}>Nessun dato disponibile</Text>
            <Text style={styles.body}>Trascina verso il basso per aggiornare.</Text>
          </GlassCard>
        ) : (
          <>
            <DailyForecastCard
              hourly={upcomingHourly}
              altitude={altitude}
              limits={limits}
              windUnit={windUnit}
              selectedDate={selectedDate}
              onSelectDay={(dateIso, middayEpochMs) => {
                setScrubEpochMs(undefined);
                setSelectedEpochMs(dateIso === todayDate ? undefined : middayEpochMs);
              }}
            />

            <DayTimelineScrubber
              hourly={forecast.hourly}
              minutely15={forecast.minutely15}
              sun={currentSun}
              altitude={altitude}
              limits={limits}
              elevationM={forecast.elevationM}
              kp={currentKp}
              windUnit={windUnit}
              selectedDate={selectedDate}
              selectedEpochMs={activeEpochMs}
              nowMs={nowMs}
              hapticsEnabled={hapticsEnabled}
              onScrubbingChange={setIsScrubbing}
              onScrubEpochMs={handleScrubEpochMs}
              onChangeEpochMs={handleChangeEpochMs}
              onResetToNow={handleResetToNow}
            />

            {activePoint && (
              <>
                <WindProfileChart
                  hour={activePoint}
                  selectedAltitude={altitude}
                  limits={limits}
                  windUnit={windUnit}
                  droneName={droneName}
                  onSelectAltitude={(alt) => {
                    setAltitude(alt);
                    if (hapticsEnabled) void Haptics.selectionAsync();
                  }}
                />

                <WindCompassCard
                  wind={activePoint.wind[altitude]}
                  altitude={altitude}
                  limits={limits}
                  windUnit={windUnit}
                  timeLabel={activePoint.time.slice(11, 16)}
                />
              </>
            )}

            <View style={layout.useTwoColumnCards ? styles.twoColRow : styles.stackCol}>
              <View style={layout.useTwoColumnCards ? styles.colFlex : undefined}>
                <FlyableWindowsBar
                  windows={flyableWindows}
                  windUnit={windUnit}
                  droneName={droneName}
                  onSelectWindow={(startMs) => setSelectedEpochMs(startMs)}
                />
              </View>

              {currentSun && (
                <View style={layout.useTwoColumnCards ? styles.colFlex : undefined}>
                  <PhotoLightCard sun={currentSun} hour={activePoint} />
                </View>
              )}
            </View>
          </>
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
    gap: SPACING.md,
    paddingBottom: 110,
  },
  twoColRow: {
    width: '100%',
    flexDirection: 'row',
    gap: SPACING.md,
    alignItems: 'flex-start',
  },
  stackCol: {
    width: '100%',
    gap: SPACING.md,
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
  },
  title: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
  },
  body: {
    ...TYPOGRAPHY.body,
    color: COLORS.secondaryLabel,
  },
});
