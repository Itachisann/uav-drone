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
} from '@callstack/liquid-glass';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import {
  getSynopticToken,
  setSynopticToken,
  testSynopticConnection,
} from '@/api';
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
  clearQueryCache,
  getQueryCacheSizeBytes,
  queryClient,
} from '@/lib/queryClient';
import {
  checkForAppUpdate,
  getInstalledAppVersion,
  presentUpdateActionSheet,
  type AppUpdateInfo,
} from '@/lib/updateChecker';
import { useSettingsStore } from '@/store/settings';
import { useSpotsStore } from '@/store/spots';
import { COLORS, SPACING, TYPOGRAPHY } from '@/theme';

const WIND_UNITS: readonly WindUnit[] = ['kmh', 'ms', 'kn'];
const WIND_LABELS = ['km/h', 'm/s', 'kt'];

const TERRAINS: readonly TerrainClass[] = [
  'water',
  'open',
  'rural',
  'suburban',
  'urban',
];
const TERRAIN_LABELS = ['Mare', 'Aperto', 'Rurale', 'Suburb.', 'Urbano'];

const GNSS_MASKS: readonly (10 | 20 | 30)[] = [10, 20, 30];
const GNSS_LABELS = ['10° Libero', '20° Valle', '30° Urbano'];

function SettingIcon({
  name,
  color,
  bg,
}: {
  name: SFSymbol;
  color: string;
  bg: string;
}) {
  return (
    <View style={[styles.iconBadge, { backgroundColor: bg }]}>
      <SymbolView name={name} size={15} tintColor={color} />
    </View>
  );
}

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
  const [showToken, setShowToken] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const installedVersion = getInstalledAppVersion();

  useEffect(() => {
    void getQueryCacheSizeBytes().then((bytes) =>
      setCacheKb(Math.round(bytes / 1024))
    );
    void getSynopticToken().then((t) => {
      if (t) {
        setSynopticTokenInput(t);
        setSynopticSaved(true);
      }
    });
    void checkForAppUpdate(false).then(setUpdateInfo);
  }, []);

  const handleCheckUpdates = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const info = await checkForAppUpdate(true);
      setUpdateInfo(info);
      if (info.hasUpdate) {
        presentUpdateActionSheet(info);
      } else {
        if (hapticsEnabled) {
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success
          );
        }
        Alert.alert(
          'App aggiornata',
          `Stai già utilizzando l'ultima versione disponibile (v${info.currentVersion}).`
        );
      }
    } finally {
      setCheckingUpdate(false);
    }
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
    Alert.alert(
      res.ok ? 'Synoptic Data · OK' : 'Synoptic Data · Errore',
      res.message
    );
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
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success
              );
            }
          },
        },
      ]
    );
  };

  const droneActionButtons = (
    <>
      <LiquidGlassButton
        onPress={() => router.push('/drone-picker')}
        variant="primary"
        borderRadius={21}
        style={styles.droneBtnWrap}
        contentStyle={styles.droneBtnContent}
      >
        <SymbolView name="airplane" size={14} tintColor="#FFFFFF" />
        <Text style={styles.droneBtnText}>Cambia drone</Text>
      </LiquidGlassButton>

      {spec && (
        <LiquidGlassButton
          onPress={() =>
            router.push({
              pathname: '/drone/[specId]',
              params: { specId: spec.id },
            })
          }
          variant="secondary"
          borderRadius={21}
          style={styles.droneBtnWrap}
          contentStyle={styles.droneBtnContent}
        >
          <SymbolView name="slider.horizontal.3" size={14} tintColor="#64D2FF" />
          <Text style={styles.droneBtnText}>Personalizza</Text>
        </LiquidGlassButton>
      )}
    </>
  );

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled"
    >
      <ScreenHeader title="Impostazioni" />

      {/* 1. Drone & Dettagli di volo */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>DRONE & DETTAGLI DI VOLO</Text>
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
              {droneActionButtons}
            </LiquidGlassContainerView>
          ) : (
            <View style={styles.droneActions}>{droneActionButtons}</View>
          )}
        </GlassCard>
      </View>

      {/* 2. Preferenze di volo */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>PREFERENZE DI VOLO</Text>
        <GlassCard contentStyle={styles.cardBody}>
          <View style={styles.blockRow}>
            <View style={styles.labelHeader}>
              <SettingIcon
                name="speedometer"
                color="#0A84FF"
                bg="rgba(10, 132, 255, 0.16)"
              />
              <Text style={styles.rowTitle}>Unità velocità vento</Text>
            </View>
            <NativeSegmentedControl
              values={WIND_LABELS}
              selectedIndex={WIND_UNITS.indexOf(windUnit)}
              onChange={(e) => {
                const next = WIND_UNITS[e.nativeEvent.selectedSegmentIndex];
                if (next) setWindUnit(next);
              }}
            />
          </View>

          <View style={styles.insetDivider} />

          <View style={styles.blockRow}>
            <View style={styles.labelHeader}>
              <SettingIcon
                name="arrow.up.and.down"
                color="#64D2FF"
                bg="rgba(100, 210, 255, 0.16)"
              />
              <Text style={styles.rowTitle}>Quota predefinita AGL</Text>
            </View>
            <NativeSegmentedControl
              values={ALTITUDES.map((a) => `${a} m`)}
              selectedIndex={ALTITUDES.indexOf(defaultAltitude)}
              onChange={(e) => {
                const next = ALTITUDES[e.nativeEvent.selectedSegmentIndex];
                if (next) setDefaultAltitude(next);
              }}
            />
          </View>

          <View style={styles.insetDivider} />

          <View style={styles.toggleRow}>
            <SettingIcon
              name="wind"
              color="#FF9F0A"
              bg="rgba(255, 159, 10, 0.16)"
            />
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Raffiche conservative (+10%)</Text>
              <Text style={styles.rowSub}>
                Margine di sicurezza aggiuntivo sulle raffiche in quota
              </Text>
            </View>
            <Switch
              value={conservativeGusts}
              onValueChange={setConservativeGusts}
            />
          </View>
        </GlassCard>
      </View>

      {/* 3. Fisica vento & GNSS */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>FISICA VENTO & GNSS</Text>
        <GlassCard contentStyle={styles.cardBody}>
          <View style={styles.toggleRow}>
            <SettingIcon
              name="mountain.2.fill"
              color="#30D158"
              bg="rgba(48, 209, 88, 0.16)"
            />
            <View style={styles.rowText}>
              <View style={styles.titleWithBadge}>
                <Text style={styles.rowTitle}>Terreno automatico</Text>
                <View
                  style={[
                    styles.modePill,
                    autoTerrain ? styles.modePillAuto : styles.modePillManual,
                  ]}
                >
                  <Text
                    style={[
                      styles.modePillText,
                      autoTerrain && styles.modePillTextAuto,
                    ]}
                  >
                    {autoTerrain ? 'Rilevato' : 'Manuale'}
                  </Text>
                </View>
              </View>
              <Text style={styles.rowSub}>
                Rileva automaticamente il tipo di terreno dalla località
              </Text>
            </View>
            <Switch value={autoTerrain} onValueChange={setAutoTerrain} />
          </View>

          <View style={styles.subControlBlock}>
            <NativeSegmentedControl
              values={TERRAIN_LABELS}
              selectedIndex={TERRAINS.indexOf(terrain)}
              onChange={(e) => {
                const next = TERRAINS[e.nativeEvent.selectedSegmentIndex];
                if (next) setTerrain(next);
              }}
            />
          </View>

          <View style={styles.insetDivider} />

          <View style={styles.blockRow}>
            <View style={styles.labelHeader}>
              <SettingIcon
                name="antenna.radiowaves.left.and.right"
                color="#5E5CE6"
                bg="rgba(94, 92, 230, 0.2)"
              />
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>Maschera satelliti GNSS</Text>
                <Text style={styles.rowSub}>
                  Angolo minimo sull&apos;orizzonte per il conteggio visibile
                </Text>
              </View>
            </View>
            <NativeSegmentedControl
              values={GNSS_LABELS}
              selectedIndex={GNSS_MASKS.indexOf(gnssMaskDeg)}
              onChange={(e) => {
                const next = GNSS_MASKS[e.nativeEvent.selectedSegmentIndex];
                if (next) setGnssMaskDeg(next);
              }}
            />
          </View>
        </GlassCard>
      </View>

      {/* 4. Stazioni & Fonti meteo */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>STAZIONI & FONTI METEO</Text>
        <GlassCard contentStyle={styles.cardBody}>
          <View style={styles.toggleRow}>
            <SettingIcon
              name="airplane.departure"
              color="#0A84FF"
              bg="rgba(10, 132, 255, 0.16)"
            />
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>METAR aeroportuali (20 km)</Text>
              <Text style={styles.rowSub}>
                Mostra bollettini METAR se un aeroporto è nelle vicinanze
              </Text>
            </View>
            <Switch value={enableMetar} onValueChange={setEnableMetar} />
          </View>

          <View style={styles.insetDivider} />

          <View style={styles.blockRow}>
            <View style={styles.labelHeader}>
              <SettingIcon
                name="dot.radiowaves.left.and.right"
                color="#64D2FF"
                bg="rgba(100, 210, 255, 0.16)"
              />
              <View style={styles.rowText}>
                <View style={styles.titleWithBadge}>
                  <Text style={styles.rowTitle}>Synoptic Data</Text>
                  {synopticSaved && (
                    <View style={styles.activeBadge}>
                      <Text style={styles.activeBadgeText}>Attivo</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.rowSub}>
                  Token gratuito per stazioni Protezione Civile / ISPRA / MADIS
                </Text>
              </View>
            </View>

            <View style={styles.tokenRow}>
              <View style={styles.tokenInputWrap}>
                <TextInput
                  style={styles.tokenInput}
                  value={synopticToken}
                  onChangeText={setSynopticTokenInput}
                  placeholder="Incolla token opzionale..."
                  placeholderTextColor="rgba(255,255,255,0.35)"
                  keyboardAppearance="dark"
                  secureTextEntry={!showToken}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {synopticToken.length > 0 && (
                  <Pressable
                    onPress={() => setShowToken((v) => !v)}
                    hitSlop={8}
                    style={styles.eyeBtn}
                  >
                    <SymbolView
                      name={showToken ? 'eye.slash' : 'eye'}
                      size={15}
                      tintColor="rgba(255,255,255,0.55)"
                    />
                  </Pressable>
                )}
              </View>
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
        </GlassCard>
      </View>

      {/* 5. App & Sistema */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>APP & SISTEMA</Text>
        <GlassCard contentStyle={styles.cardBody}>
          <View style={styles.toggleRow}>
            <SettingIcon
              name="iphone.radiowaves.left.and.right"
              color="#BF5AF2"
              bg="rgba(191, 90, 242, 0.18)"
            />
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Feedback aptico</Text>
              <Text style={styles.rowSub}>
                Vibrazione su cambio quota, controlli e stato volo
              </Text>
            </View>
            <Switch value={hapticsEnabled} onValueChange={setHapticsEnabled} />
          </View>

          <View style={styles.insetDivider} />

          <Pressable
            onPress={() => void handleCheckUpdates()}
            style={styles.actionRow}
          >
            <SettingIcon
              name="arrow.down.circle.fill"
              color={updateInfo?.hasUpdate ? '#FF9F0A' : '#0A84FF'}
              bg={
                updateInfo?.hasUpdate
                  ? 'rgba(255, 159, 10, 0.18)'
                  : 'rgba(10, 132, 255, 0.18)'
              }
            />
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Aggiornamenti app</Text>
              <Text style={styles.rowSub}>
                {checkingUpdate
                  ? 'Controllo GitHub Releases...'
                  : updateInfo?.hasUpdate
                    ? updateInfo.isMajor
                      ? `Obbligatorio v${updateInfo.latestVersion} (attuale v${installedVersion})`
                      : `Disponibile v${updateInfo.latestVersion} (attuale v${installedVersion})`
                    : `Versione attuale v${installedVersion} · Aggiornata`}
              </Text>
            </View>
            <SymbolView
              name="chevron.right"
              size={13}
              tintColor="rgba(255,255,255,0.35)"
            />
          </Pressable>

          <View style={styles.insetDivider} />

          <Pressable onPress={handleClearCache} style={styles.actionRow}>
            <SettingIcon
              name="trash.fill"
              color="#FF453A"
              bg="rgba(255, 69, 58, 0.16)"
            />
            <View style={styles.rowText}>
              <Text style={[styles.rowTitle, styles.destructiveText]}>
                Svuota cache offline
              </Text>
              <Text style={styles.rowSub}>Spazio occupato: ~{cacheKb} KB</Text>
            </View>
            <SymbolView
              name="chevron.right"
              size={13}
              tintColor="rgba(255,255,255,0.35)"
            />
          </Pressable>
        </GlassCard>
      </View>

      {/* 6. Info & Fonti */}
      <View style={styles.footerInfo}>
        <Text style={styles.infoText}>
          Meteo: Open-Meteo (ICON-2I 2 km, ICON-D2/EU, ECMWF) · Geomagnetismo:
          NOAA SWPC · METAR: AviationWeather.gov · GNSS: CelesTrak SGP4 ·
          Catalogo DJI: {catalog?.drones.length ?? 0} modelli (agg.{' '}
          {catalog?.updatedAt ?? '—'}).
        </Text>
        <Text style={styles.infoDisclaimer}>
          Le informazioni meteo sono di supporto: il pilota resta responsabile
          del rispetto del Reg. UE 2019/947 e delle zone ENAC su D-Flight.
        </Text>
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
    width: '100%',
    maxWidth: 700,
    alignSelf: 'center',
    paddingHorizontal: SPACING.lg,
    gap: SPACING.lg,
    paddingBottom: 118,
  },
  section: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: 'rgba(255, 255, 255, 0.5)',
    marginLeft: 6,
  },
  cardBody: {
    padding: 0,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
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
    width: 44,
    height: 44,
    borderRadius: 22,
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
  droneBtnWrap: {
    flex: 1,
    height: 42,
  },
  droneBtnContent: {
    flex: 1,
    gap: 6,
  },
  droneBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  blockRow: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
  },
  labelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  subControlBlock: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    paddingTop: 2,
  },
  modePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  modePillAuto: {
    backgroundColor: 'rgba(48, 209, 88, 0.16)',
  },
  modePillManual: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  modePillText: {
    fontSize: 11,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.72)',
  },
  modePillTextAuto: {
    color: '#30D158',
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    marginLeft: 57,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.label,
  },
  rowSub: {
    fontSize: 12,
    color: COLORS.secondaryLabel,
    lineHeight: 16,
  },
  destructiveText: {
    color: '#FF453A',
  },
  titleWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  activeBadge: {
    backgroundColor: 'rgba(48, 209, 88, 0.18)',
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  activeBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#30D158',
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  tokenInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    paddingHorizontal: 12,
  },
  tokenInput: {
    flex: 1,
    color: '#FFFFFF',
    paddingVertical: 10,
    fontSize: 14,
  },
  eyeBtn: {
    paddingLeft: 8,
  },
  saveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  footerInfo: {
    paddingHorizontal: 6,
    gap: 6,
  },
  infoText: {
    fontSize: 11.5,
    color: 'rgba(255, 255, 255, 0.48)',
    lineHeight: 16,
  },
  infoDisclaimer: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.36)',
    lineHeight: 15,
  },
});
