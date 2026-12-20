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
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { GlassCard } from '@/components/ui/GlassCard';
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
  getMeteoNetworkStationCode,
  getMeteoNetworkToken,
  getSynopticToken,
  setMeteoNetworkStationCode,
  setMeteoNetworkToken,
  setSynopticToken,
  testMeteoNetworkConnection,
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
  const gnssMaskDeg = useSettingsStore((s) => s.gnssMaskDeg);
  const conservativeGusts = useSettingsStore((s) => s.conservativeGusts);
  const enableMetar = useSettingsStore((s) => s.enableMetar);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const setWindUnit = useSettingsStore((s) => s.setWindUnit);
  const setDefaultAltitude = useSettingsStore((s) => s.setDefaultAltitude);
  const setTerrain = useSettingsStore((s) => s.setTerrain);
  const setGnssMaskDeg = useSettingsStore((s) => s.setGnssMaskDeg);
  const setConservativeGusts = useSettingsStore((s) => s.setConservativeGusts);
  const setEnableMetar = useSettingsStore((s) => s.setEnableMetar);
  const setHapticsEnabled = useSettingsStore((s) => s.setHapticsEnabled);

  const [cacheKb, setCacheKb] = useState<number>(0);
  const [synopticToken, setSynopticTokenInput] = useState('');
  const [synopticSaved, setSynopticSaved] = useState(false);
  const [mnwToken, setMnwTokenInput] = useState('');
  const [mnwStation, setMnwStationInput] = useState('');
  const [mnwSaved, setMnwSaved] = useState(false);

  useEffect(() => {
    void getQueryCacheSizeBytes().then((bytes) => setCacheKb(Math.round(bytes / 1024)));
    void getSynopticToken().then((t) => {
      if (t) {
        setSynopticTokenInput(t);
        setSynopticSaved(true);
      }
    });
    void getMeteoNetworkToken().then((t) => {
      if (t) {
        setMnwTokenInput(t);
        setMnwSaved(true);
      }
    });
    void getMeteoNetworkStationCode().then((c) => {
      if (c) setMnwStationInput(c);
    });
  }, []);

  const handleSaveMeteoNetwork = async () => {
    const trimmed = mnwToken.trim();
    const trimmedCode = mnwStation.trim().toLowerCase();
    await setMeteoNetworkToken(trimmed);
    await setMeteoNetworkStationCode(trimmedCode || null);
    setMnwSaved(trimmed.length > 0);
    await queryClient.invalidateQueries({ queryKey: ['local-station'] });
    if (hapticsEnabled) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    if (!trimmed) {
      Alert.alert('MeteoNetwork v3', 'Token MeteoNetwork rimosso.');
      return;
    }
    const res = await testMeteoNetworkConnection(
      activeLocation,
      trimmed,
      trimmedCode || null
    );
    Alert.alert(res.ok ? 'MeteoNetwork · OK' : 'MeteoNetwork · Errore', res.message);
  };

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
      {/* Active Drone */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Drone attivo & Soglie</Text>
        <GlassCard contentStyle={styles.listContent}>
          <Pressable
            onPress={() => router.push('/drones')}
            style={styles.navRow}
          >
            <SymbolView name="airplane.circle.fill" size={26} tintColor={COLORS.accent} />
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>{displayName}</Text>
              <Text style={styles.rowSub}>
                Vento max {formatWind(limits.maxWindKmh, windUnit)} · Raffiche{' '}
                {formatWind(limits.maxGustKmh, windUnit)} · Kp max {limits.maxKp}
              </Text>
            </View>
            <SymbolView name="chevron.right" size={14} tintColor={COLORS.tertiaryLabel} />
          </Pressable>

          {spec && (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/drone/[specId]',
                  params: { specId: spec.id },
                })
              }
              style={[styles.navRow, styles.divider]}
            >
              <SymbolView name="slider.horizontal.3" size={20} tintColor={COLORS.teal} />
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>Personalizza soglie di volo</Text>
                <Text style={styles.rowSub}>
                  Specifiche DJI verificate al {spec.verifiedAt}
                </Text>
              </View>
              <SymbolView name="chevron.right" size={14} tintColor={COLORS.tertiaryLabel} />
            </Pressable>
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
          <View style={styles.controlBlock}>
            <Text style={styles.controlLabel}>Rugosità terreno (profilo raffiche z₀)</Text>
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
              <Pressable onPress={() => void handleSaveSynoptic()} style={styles.saveBtn}>
                <Text style={styles.saveBtnText}>Salva</Text>
              </Pressable>
            </View>
          </View>

          <View style={[styles.tokenBlock, styles.divider]}>
            <Text style={styles.rowTitle}>MeteoNetwork v3 (opzionale, gratuito)</Text>
            <Text style={styles.rowSub}>
              Piano STANDARD: inserisci token + codice stazione (da my.meteonetwork.it/station/...)
              {mnwSaved ? ' · Attivo' : ''}
            </Text>
            <TextInput
              style={styles.tokenInput}
              value={mnwToken}
              onChangeText={setMnwTokenInput}
              placeholder="Incolla Bearer token MeteoNetwork..."
              placeholderTextColor={COLORS.tertiaryLabel as string}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={styles.tokenRow}>
              <TextInput
                style={styles.tokenInput}
                value={mnwStation}
                onChangeText={setMnwStationInput}
                placeholder="Codice stazione (es. umb057)"
                placeholderTextColor={COLORS.tertiaryLabel as string}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Pressable
                onPress={() => void handleSaveMeteoNetwork()}
                style={styles.saveBtn}
              >
                <Text style={styles.saveBtnText}>Salva</Text>
              </Pressable>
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
    backgroundColor: '#0A84FF',
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
    borderRadius: 10,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
