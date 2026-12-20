import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { WindProfileChart } from '@/components/charts/WindProfileChart';
import { DailyForecastCard } from '@/components/forecast/DailyForecastCard';
import { FlyableWindowsBar } from '@/components/forecast/FlyableWindowsBar';
import { HourlyStrip } from '@/components/forecast/HourlyStrip';
import { PhotoLightCard } from '@/components/forecast/PhotoLightCard';
import { GlassCard } from '@/components/ui/GlassCard';
import { NativeSegmentedControl } from '@/components/ui/NativeSegmentedControl';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ALTITUDES, formatCoords, type AltitudeAGL } from '@/domain';
import { useFlightDashboard } from '@/hooks';
import { useSettingsStore } from '@/store/settings';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

const ALTITUDE_LABELS = ALTITUDES.map((a) => `${a} m`);

export default function ForecastScreen() {
  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [altitude, setAltitude] = useState<AltitudeAGL>(defaultAltitude);
  const [selectedEpochMs, setSelectedEpochMs] = useState<number | undefined>(undefined);

  const {
    liveNowEpochMs,
    location,
    droneName,
    forecast,
    limits,
    currentHour,
    currentSun,
    verdict,
    hourlyVerdicts,
    flyableWindows,
    isLoading,
    isRefetching,
    refetchAll,
  } = useFlightDashboard(altitude, selectedEpochMs);

  // Starts from the EXACT same "Adesso" hour used by Cruscotto (zero mismatch!)
  const upcomingHourly = useMemo(() => {
    return (forecast?.hourly ?? []).filter((h) => h.epochMs >= liveNowEpochMs);
  }, [forecast?.hourly, liveNowEpochMs]);

  const activeEpochMs = currentHour?.epochMs ?? upcomingHourly[0]?.epochMs ?? liveNowEpochMs;
  const selectedDate = currentHour?.time.slice(0, 10) ?? '';

  const visibleHourly = useMemo(() => {
    const todayKey = upcomingHourly[0]?.time.slice(0, 10);
    if (!selectedDate || selectedDate === todayKey) {
      return upcomingHourly.slice(0, 36);
    }
    return upcomingHourly.filter((h) => h.time.startsWith(selectedDate));
  }, [upcomingHourly, selectedDate]);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl refreshing={isRefetching} onRefresh={() => void refetchAll()} />
      }
    >
      <ScreenHeader
        title="Previsioni"
        subtitle={`${location.label || formatCoords(location, 3)} · ${droneName}`}
      />

      <NativeSegmentedControl
        values={ALTITUDE_LABELS}
        selectedIndex={ALTITUDES.indexOf(altitude)}
        onChange={(e) => {
          const next = ALTITUDES[e.nativeEvent.selectedSegmentIndex];
          if (next) {
            setAltitude(next);
            if (hapticsEnabled) void Haptics.selectionAsync();
          }
        }}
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
          <HourlyStrip
            hourly={visibleHourly}
            verdicts={hourlyVerdicts}
            altitude={altitude}
            windUnit={windUnit}
            droneName={droneName}
            limits={limits}
            nowEpochMs={liveNowEpochMs}
            selectedEpochMs={activeEpochMs}
            onSelectHour={(ms) => setSelectedEpochMs(ms)}
          />

          {currentHour && (
            <WindProfileChart
              hour={currentHour}
              selectedAltitude={altitude}
              limits={limits}
              windUnit={windUnit}
              droneName={droneName}
              verdict={verdict}
              onSelectAltitude={(alt) => {
                setAltitude(alt);
                if (hapticsEnabled) void Haptics.selectionAsync();
              }}
            />
          )}

          <DailyForecastCard
            hourly={upcomingHourly}
            verdicts={hourlyVerdicts}
            altitude={altitude}
            limits={limits}
            windUnit={windUnit}
            selectedDate={selectedDate}
            onSelectDay={(_, middayEpochMs) => setSelectedEpochMs(middayEpochMs)}
          />

          <FlyableWindowsBar
            windows={flyableWindows}
            windUnit={windUnit}
            droneName={droneName}
            onSelectWindow={(startMs) => setSelectedEpochMs(startMs)}
          />

          {currentSun && <PhotoLightCard sun={currentSun} hour={currentHour} />}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  container: {
    paddingHorizontal: SPACING.lg,
    gap: SPACING.md,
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
