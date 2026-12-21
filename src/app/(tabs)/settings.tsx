import React, { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  isLiquidGlassSupported,
  LiquidGlassContainerView,
  LiquidGlassView,
} from '@callstack/liquid-glass';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
import { LiquidGlassButton } from '@/components/ui/LiquidGlassButton';
import { NativeSegmentedControl } from '@/components/ui/NativeSegmentedControl';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import {
  ALTITUDES,
  formatWind,
  type TerrainClass,
  type WindUnit,
} from '@/domain';
import { useActiveDrone, useDroneCatalog } from '@/hooks';
import {
  getSynopticToken,
  setSynopticToken,
  testSynopticConnection,
} from '@/api';
import { clearQueryCache, getQueryCacheSizeBytes, queryClient } from '@/lib/queryClient';
import { useSettingsStore } from '@/store/settings';
import { useSpotsStore } from '@/store/spots';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

const WIND_UNITS: readonly WindUnit[] = ['kmh', 'ms', 'kn'];
const WIND_LABELS = ['km/h', 'm/s', 'kt'];

const TERRAINS: readonly TerrainClass[] = ['water', 'open', 'rural', 'suburban', 'urban'];
const TERRAIN_LABELS = ['Mare', 'Aperto', 'Rurale', 'Suburb.', 'Urbano'];

const GNSS_MASKS: readonly (10 | 20 | 30)[] = [10, 20, 30];
const GNSS_LABELS = ['10° Libero', '20° Valle', '30° Urbano'];

export default function SettingsScreen() {
  const { spec, limits, displayName } = useActiveDrone();
  const { data: catalog } = useDroneCatalog();
  const activeLocation = useSpotsStore((s) => s.activeLocation);

  const windUnit = useSettingsStore((s) => s.windUnit);
  const defaultAltitude = useSettingsStore((s) => s.defaultAltitude);
  const terrain = useSettingsStore((s) => s.terrain);
  const autoTerrain = useSettingsStore((s) => s.autoTerrain);
  const gnssMaskDeg = useSettingsStore((s) => s.gnssMaskDeg);
  const conservativeGusts = useSettingsStore((s) => s.conservativeGusts);
  const enableMetar = useSettingsStore((s) => s.enableMetar);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const setWindUnit = useSettingsStore((s) => s.setWindUnit);
  const setDefaultAltitude = useSettingsStore((s) => s.setDefaultAltitude);
  const setTerrain = useSettingsStore((s) => s.setTerrain);
  const setAutoTerrain = useSettingsStore((s) => s.setAutoTerrain);
  const setGnssMaskDeg = useSettingsStore((s) => s.setGnssMaskDeg);
  const setConservativeGusts = useSettingsStore((s) => s.setConservativeGusts);
  const setEnableMetar = useSettingsStore((s) => s.setEnableMetar);
  const setHapticsEnabled = useSettingsStore((s) => s.setHapticsEnabled);

  const [cacheKb, setCacheKb] = useState<number>(0);
  const [synopticToken, setSynopticTokenInput] = useState('');
  const [synopticSaved, setSynopticSaved] = useState(false);

  useEffect(() => {
    void getQueryCacheSizeBytes().then((bytes) => setCacheKb(Math.round(bytes / 1024)));
    void getSynopticToken().then((t) => {
      if (t) {
        setSynopticTokenInput(t);
        setSynopticSaved(true);
      }
    });
  }, []);

  const handleSaveSynoptic = async () => {
    const trimmed = synopticToken.trim();
    await setSynopticToken(trimmed);
    setSynopticSaved(trimmed.length > 0);
    await queryClient.invalidateQueries({ queryKey: ['local-station'] });
    if (hapticsEnabled) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    if (!trimmed) {
      Alert.alert(
        'Synoptic Data',
        'Token rimosso. Rimane attiva la rete gratuita Italia Meteo Network.'
      );
      return;
    }
    const res = await testSynopticConnection(activeLocation, trimmed);
    Alert.alert(res.ok ? 'Synoptic Data · OK' : 'Synoptic Data · Errore', res.message);
  };

  const handleClearCache = () => {
    Alert.alert(
      'Svuota cache offline',
      'Verranno eliminati i dati meteo, Kp, METAR e TLE salvati in locale.',
      [
        { text: 'Annulla', style: 'cancel' },
        {
          text: 'Svuota',
          style: 'destructive',
          onPress: async () => {
            await clearQueryCache();
            setCacheKb(0);
            if (hapticsEnabled) {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <ScreenHeader title="Impostazioni" />
      {/* Unified Active Drone & Flight Thresholds */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Drone & Dettagli di volo</Text>
        <GlassCard contentStyle={styles.droneCardContent}>
          <View style={styles.droneHeader}>
            <View style={styles.droneIconBadge}>
              <SymbolView name="airplane" size={20} tintColor="#64D2FF" />
            </View>
            <View style={styles.rowText}>
              <View style={styles.droneTitleRow}>
                <Text style={styles.droneName} numberOfLines={1}>
                  {displayName}
                </Text>
                {spec?.uasClass && (
                  <View style={styles.classBadge}>
                    <Text style={styles.classBadgeText}>{spec.uasClass}</Text>
                  </View>
                )}
              </View>
              <Text style={styles.rowSub}>
                {spec ? `${spec.takeoffWeightG} g · ` : ''}
                Vento {formatWind(limits.maxWindKmh, windUnit)} · Raffiche{' '}
                {formatWind(limits.maxGustKmh, windUnit)} · Kp {limits.maxKp}
              </Text>
            </View>
          </View>

          {isLiquidGlassSupported ? (
            <LiquidGlassContainerView spacing={10} style={styles.droneActions}>
              <LiquidGlassView
                interactive
                effect="regular"
                colorScheme="dark"
                tintColor="rgba(10, 132, 255, 0.55)"
                style={styles.droneBtnGlass}
              >
                <Pressable
                  onPress={() => router.push('/drone-picker')}
                  style={styles.droneBtnPressable}
                >
                  <SymbolView name="airplane" size={14} tintColor="#FFFFFF" />
                  <Text style={styles.droneBtnText}>Cambia drone</Text>
                </Pressable>
              </LiquidGlassView>

              {spec && (
                <LiquidGlassView
                  interactive
                  effect="regular"
                  colorScheme="dark"
                  style={styles.droneBtnGlass}
                >
                  <Pressable
                    onPress={() =>
                      router.push({
                        pathname: '/drone/[specId]',
                        params: { specId: spec.id },
                      })
                    }
                    style={styles.droneBtnPressable}
                  >
                    <SymbolView
                      name="slider.horizontal.3"
                      size={14}
                      tintColor="#64D2FF"
                    />
                    <Text style={styles.droneBtnText}>Personalizza</Text>
                  </Pressable>
                </LiquidGlassView>
              )}
            </LiquidGlassContainerView>
          ) : (
            <View style={styles.droneActions}>
              <Pressable
                onPress={() => router.push('/drone-picker')}
                style={[styles.droneBtnFallback, styles.droneBtnPrimaryFallback]}
              >
                <SymbolView name="airplane" size={14} tintColor="#FFFFFF" />
                <Text style={styles.droneBtnText}>Cambia drone</Text>
              </Pressable>

              {spec && (
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: '/drone/[specId]',
                      params: { specId: spec.id },
                    })
                  }
                  style={styles.droneBtnFallback}
                >
                  <SymbolView
                    name="slider.horizontal.3"
                    size={14}
                    tintColor="#64D2FF"
                  />
                  <Text style={styles.droneBtnText}>Personalizza</Text>
                </Pressable>
              )}
            </View>
          )}
        </GlassCard>
      </View>

      {/* Units & Altitude */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Unità di misura e quota</Text>
        <GlassCard style={styles.groupCard}>
          <View style={styles.controlBlock}>
            <Text style={styles.controlLabel}>Unità velocità vento</Text>
            <NativeSegmentedControl
              values={WIND_LABELS}
              selectedIndex={WIND_UNITS.indexOf(windUnit)}
              onChange={(e) => {
                const next = WIND_UNITS[e.nativeEvent.selectedSegmentIndex];
                if (next) setWindUnit(next);
              }}
            />
          </View>

          <View style={styles.controlBlock}>
            <Text style={styles.controlLabel}>Quota predefinita AGL</Text>
            <NativeSegmentedControl
              values={ALTITUDES.map((a) => `${a} m`)}
              selectedIndex={ALTITUDES.indexOf(defaultAltitude)}
              onChange={(e) => {
                const next = ALTITUDES[e.nativeEvent.selectedSegmentIndex];
                if (next) setDefaultAltitude(next);
              }}
            />
          </View>
        </GlassCard>
      </View>

      {/* Physics & GNSS */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Modello vento & GNSS</Text>
        <GlassCard style={styles.groupCard}>
          <View style={styles.switchRow}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Terreno automatico (da posizione)</Text>
              <Text style={styles.rowSub}>
                Rileva automaticamente rugosità z₀ in base alla località scelta
              </Text>
            </View>
            <Switch value={autoTerrain} onValueChange={setAutoTerrain} />
          </View>

          <View style={styles.controlBlock}>
            <Text style={styles.controlLabel}>
              Rugosità terreno z₀ {autoTerrain ? '(rilevata)' : '(manuale)'}
            </Text>
            <NativeSegmentedControl
              values={TERRAIN_LABELS}
              selectedIndex={TERRAINS.indexOf(terrain)}
              onChange={(e) => {
                const next = TERRAINS[e.nativeEvent.selectedSegmentIndex];
                if (next) setTerrain(next);
              }}
            />
          </View>

          <View style={styles.controlBlock}>
            <Text style={styles.controlLabel}>Maschera elevazione satelliti GNSS</Text>
            <NativeSegmentedControl
              values={GNSS_LABELS}
              selectedIndex={GNSS_MASKS.indexOf(gnssMaskDeg)}
              onChange={(e) => {
                const next = GNSS_MASKS[e.nativeEvent.selectedSegmentIndex];
                if (next) setGnssMaskDeg(next);
              }}
            />
          </View>

          <View style={styles.switchRow}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Raffiche conservative (+10%)</Text>
              <Text style={styles.rowSub}>
                Aggiunge un margine di sicurezza alle raffiche stimate in quota
              </Text>
            </View>
            <Switch value={conservativeGusts} onValueChange={setConservativeGusts} />
          </View>

          <View style={[styles.switchRow, styles.divider]}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Dati aeronautici METAR (entro 20 km)</Text>
              <Text style={styles.rowSub}>
                Mostra il METAR solo se un aeroporto italiano è nel raggio di 20 km
              </Text>
            </View>
            <Switch value={enableMetar} onValueChange={setEnableMetar} />
          </View>

          <View style={[styles.tokenBlock, styles.divider]}>
            <Text style={styles.rowTitle}>Token Synoptic Data (opzionale, gratuito)</Text>
            <Text style={styles.rowSub}>
              Aggiunge stazioni Protezione Civile / ISPRA / MADIS oltre a Italia Meteo Network
              {synopticSaved ? ' · Attivo' : ''}
            </Text>
            <View style={styles.tokenRow}>
              <TextInput
                style={styles.tokenInput}
                value={synopticToken}
                onChangeText={setSynopticTokenInput}
                placeholder="Incolla token Synoptic..."
                placeholderTextColor={COLORS.tertiaryLabel as string}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <LiquidGlassButton
                onPress={() => void handleSaveSynoptic()}
                variant="primary"
                borderRadius={18}
                contentStyle={styles.saveBtn}
              >
                <Text style={styles.saveBtnText}>Salva</Text>
              </LiquidGlassButton>
            </View>
          </View>

          <View style={[styles.switchRow, styles.divider]}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Feedback aptico</Text>
              <Text style={styles.rowSub}>Vibrazione su cambio quota e stato volo</Text>
            </View>
            <Switch value={hapticsEnabled} onValueChange={setHapticsEnabled} />
          </View>
        </GlassCard>
      </View>

      {/* Cache & Info */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Cache offline & Fonti dati</Text>
        <GlassCard contentStyle={styles.listContent}>
          <Pressable onPress={handleClearCache} style={styles.navRow}>
            <SymbolView name="trash" size={18} tintColor="#FF453A" />
            <View style={styles.rowText}>
              <Text style={[styles.rowTitle, { color: '#FF453A' }]}>
                Svuota cache offline
              </Text>
              <Text style={styles.rowSub}>Spazio occupato: ~{cacheKb} KB</Text>
            </View>
          </Pressable>

          <View style={[styles.infoBox, styles.divider]}>
            <Text style={styles.infoText}>
              Meteo: Open-Meteo (ItaliaMeteo ARPAE ICON-2I 2 km, DWD ICON-D2/EU, ECMWF).
              Geomagnetismo: NOAA SWPC. METAR: AviationWeather.gov. GNSS: CelesTrak SGP4.
              Catalogo DJI: {catalog?.drones.length ?? 0} modelli (agg. {catalog?.updatedAt ?? '—'}).
            </Text>
            <Text style={styles.infoDisclaimer}>
              Le informazioni meteo sono di supporto: il pilota resta responsabile del rispetto del Reg. UE 2019/947 e delle zone ENAC su D-Flight.
            </Text>
          </View>
        </GlassCard>
      </View>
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
    gap: SPACING.xl,
    paddingBottom: 110,
  },
  section: {
    gap: SPACING.sm,
  },
  sectionTitle: {
    ...TYPOGRAPHY.sectionTitle,
    color: COLORS.secondaryLabel,
    marginLeft: SPACING.xs,
  },
  droneCardContent: {
    gap: 14,
  },
  droneHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  droneIconBadge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(100, 210, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(100, 210, 255, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  droneTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  droneName: {
    ...TYPOGRAPHY.cardTitle,
    fontSize: 17,
    color: COLORS.label,
    flexShrink: 1,
  },
  classBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(100, 210, 255, 0.18)',
  },
  classBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64D2FF',
  },
  droneActions: {
    flexDirection: 'row',
    gap: 10,
  },
  droneBtnGlass: {
    flex: 1,
    height: 42,
    borderRadius: 21,
    overflow: 'hidden',
  },
  droneBtnPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  droneBtnFallback: {
    flex: 1,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  droneBtnPrimaryFallback: {
    backgroundColor: '#0A84FF',
  },
  droneBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  listContent: {
    padding: 0,
  },
  groupCard: {
    gap: SPACING.md,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingTop: SPACING.sm,
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    ...TYPOGRAPHY.cardTitle,
    fontSize: 16,
    color: COLORS.label,
  },
  rowSub: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
  controlBlock: {
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  controlLabel: {
    ...TYPOGRAPHY.body,
    fontWeight: '600',
    color: COLORS.label,
  },
  infoBox: {
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  infoText: {
    ...TYPOGRAPHY.caption,
    color: COLORS.secondaryLabel,
  },
  infoDisclaimer: {
    fontSize: 11,
    color: COLORS.tertiaryLabel,
  },
  tokenBlock: {
    paddingTop: SPACING.md,
    gap: SPACING.xs,
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  tokenInput: {
    flex: 1,
    backgroundColor: COLORS.tertiaryBackground,
    color: COLORS.label,
    borderRadius: 10,
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
    fontSize: 14,
  },
  saveBtn: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
