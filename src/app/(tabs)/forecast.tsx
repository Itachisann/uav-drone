import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { MODEL_SHORT_LABELS } from '@/api';
import { WindProfileChart } from '@/components/charts/WindProfileChart';
import { FlyableWindowsBar } from '@/components/forecast/FlyableWindowsBar';
import { ForecastTable } from '@/components/forecast/ForecastTable';
import { HourlyStrip } from '@/components/forecast/HourlyStrip';
import { PhotoLightCard } from '@/components/forecast/PhotoLightCard';
import { GlassCard } from '@/components/ui/GlassCard';
import { NativeSegmentedControl } from '@/components/ui/NativeSegmentedControl';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import {
  ALTITUDES,
  formatTemp,
  formatVisibility,
  wmoDescriptionIt,
  type AltitudeAGL,
} from '@/domain';
import { useFlightDashboard } from '@/hooks';
import { useSettingsStore } from '@/store/settings';
import { COLORS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

const VIEW_MODES = ['Timeline', 'Tabella', 'Luce'];
const ALTITUDE_LABELS = ALTITUDES.map((a) => `${a} m`);

export default function ForecastScreen() {
  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const windUnit = useSettingsStore((s) => s.windUnit);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const [viewMode, setViewMode] = useState(0);
  const [altitude, setAltitude] = useState<AltitudeAGL>(defaultAltitude);
  const [selectedEpochMs, setSelectedEpochMs] = useState<number | undefined>(undefined);

  const {
    nowMs,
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

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl refreshing={isRefetching} onRefresh={() => void refetchAll()} />
      }
    >
      <ScreenHeader title="Previsioni" />
      <NativeSegmentedControl
        values={VIEW_MODES}
        selectedIndex={viewMode}
        onChange={(e) => {
          setViewMode(e.nativeEvent.selectedSegmentIndex);
          if (hapticsEnabled) void Haptics.selectionAsync();
        }}
      />

      {viewMode !== 2 && (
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
      )}

      {isLoading && !forecast ? (
        <GlassCard style={styles.loadingCard}>
          <ActivityIndicator size="large" />
          <Text style={styles.loadingText}>Carico previsioni orarie 7 giorni...</Text>
        </GlassCard>
      ) : !forecast ? (
        <GlassCard>
          <Text style={styles.title}>Nessun dato disponibile</Text>
          <Text style={styles.body}>Trascina verso il basso per aggiornare.</Text>
        </GlassCard>
      ) : viewMode === 0 ? (
        <>
          <FlyableWindowsBar windows={flyableWindows} />

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              Timeline 7 giorni (tocca un&apos;ora per il profilo)
            </Text>
            <HourlyStrip
              hourly={upcomingHourly}
              verdicts={hourlyVerdicts}
              altitude={altitude}
              windUnit={windUnit}
              selectedEpochMs={activeEpochMs}
              onSelectHour={(ms) => setSelectedEpochMs(ms)}
            />
          </View>

          {currentHour && (
            <>
              <WindProfileChart
                hour={currentHour}
                selectedAltitude={altitude}
                limits={limits}
                windUnit={windUnit}
              />

              <GlassCard>
                <View style={styles.detailHeader}>
                  <Text style={styles.title}>
                    Dettaglio {currentHour.time.slice(0, 10)} ·{' '}
                    {currentHour.time.slice(11, 16)}
                  </Text>
                  <Text style={styles.modelTag}>
                    {MODEL_SHORT_LABELS[currentHour.source]}
                  </Text>
                </View>

                <Text style={styles.body}>
                  {wmoDescriptionIt(currentHour.weatherCode)} · Temp{' '}
                  {formatTemp(currentHour.temperatureC)} · Vis{' '}
                  {formatVisibility(currentHour.visibilityM)} · Base nubi{' '}
                  {currentHour.cloudBaseM != null ? `${currentHour.cloudBaseM} m` : '—'}
                </Text>

                {verdict && verdict.blocking.length > 0 && (
                  <View style={styles.blockingList}>
                    {verdict.blocking.map((b) => (
                      <Text
                        key={b.key}
                        style={[
                          styles.blockingItem,
                          { color: STATUS_COLORS[b.status].solid },
                        ]}
                      >
                        • {b.message}
                      </Text>
                    ))}
                  </View>
                )}
              </GlassCard>
            </>
          )}
        </>
      ) : viewMode === 1 ? (
        <ForecastTable
          hourly={upcomingHourly}
          verdicts={hourlyVerdicts}
          altitude={altitude}
          windUnit={windUnit}
        />
      ) : (
        currentSun && <PhotoLightCard sun={currentSun} hour={currentHour} />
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
  },
  section: {
    gap: SPACING.sm,
  },
  sectionTitle: {
    ...TYPOGRAPHY.sectionTitle,
    color: COLORS.secondaryLabel,
    marginLeft: SPACING.xs,
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  title: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.label,
  },
  modelTag: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.teal,
  },
  body: {
    ...TYPOGRAPHY.body,
    color: COLORS.secondaryLabel,
  },
  blockingList: {
    marginTop: SPACING.sm,
    gap: 4,
  },
  blockingItem: {
    fontSize: 13,
    fontWeight: '500',
  },
});
