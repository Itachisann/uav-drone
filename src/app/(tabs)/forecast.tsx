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
    nowMs,
    location,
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

  const upcomingHourly = useMemo(() => {
    const nowCutoff = nowMs - 3_600_000;
    return (forecast?.hourly ?? []).filter((h) => h.epochMs >= nowCutoff);
  }, [forecast?.hourly, nowMs]);

  const activeEpochMs = currentHour?.epochMs ?? upcomingHourly[0]?.epochMs ?? 0;
  const selectedDate = currentHour?.time.slice(0, 10) ?? '';

  // Show 24h starting from selected day (or next 36h from now when on today)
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
        subtitle={location.label || formatCoords(location, 3)}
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
            selectedEpochMs={activeEpochMs}
            onSelectHour={(ms) => setSelectedEpochMs(ms)}
          />

          {currentHour && (
            <WindProfileChart
              hour={currentHour}
              selectedAltitude={altitude}
              limits={limits}
              windUnit={windUnit}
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
