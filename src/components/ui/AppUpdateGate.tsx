import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Image,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { LiquidGlassButton } from '@/components/ui/LiquidGlassButton';
import {
  checkForAppUpdate,
  getDismissedOptionalVersion,
  GITHUB_LATEST_IPA_URL,
  GITHUB_LATEST_RELEASE_URL,
  presentUpdateActionSheet,
  setDismissedOptionalVersion,
  SIDESTORE_SOURCE_RAW_URL,
  type AppUpdateInfo,
} from '@/lib/updateChecker';
import { COLORS, RADIUS, SPACING } from '@/theme';

const APP_ICON = require('../../../assets/icon.png');

/**
 * Controlla silenziosamente gli aggiornamenti all'avvio e al ritorno in primo piano.
 * - Se l'aggiornamento è bloccante (major semver, release marcata obbligatoria/bloccante,
 *   o qualsiasi release intermedia saltata era bloccante): blocca l'app con schermata
 *   full-screen non ignorabile e alert nativo iOS (stile StudICI).
 * - Se l'aggiornamento è opzionale: mostra un avviso una sola volta per quella versione.
 */
export function AppUpdateGate() {
  const [blockingUpdate, setBlockingUpdate] = useState<AppUpdateInfo | null>(
    null
  );
  const promptedOptionalRef = useRef<string | null>(null);

  const showBlockingAlert = useCallback((info: AppUpdateInfo) => {
    Alert.alert(
      'Aggiornamento obbligatorio',
      `È disponibile la nuova versione v${info.latestVersion} di UAV Drone (installata: v${info.currentVersion}).\n\nPer continuare a utilizzare l'applicazione è necessario effettuare l'aggiornamento.`,
      [
        {
          text: 'Aggiorna',
          style: 'default',
          onPress: () => {
            void Linking.openURL(
              info.ipaUrl || info.htmlUrl || GITHUB_LATEST_RELEASE_URL
            );
          },
        },
      ],
      { cancelable: false }
    );
  }, []);

  const handleUpdateResult = useCallback(
    async (info: AppUpdateInfo) => {
      if (!info.hasUpdate) {
        setBlockingUpdate(null);
        return;
      }

      if (info.isMajor) {
        setBlockingUpdate(info);
        showBlockingAlert(info);
        return;
      }

      // Aggiornamento opzionale: avvisa al massimo una volta per versione
      setBlockingUpdate(null);
      if (promptedOptionalRef.current === info.latestVersion) return;
      const dismissed = await getDismissedOptionalVersion();
      if (dismissed === info.latestVersion) return;

      promptedOptionalRef.current = info.latestVersion;
      Alert.alert(
        `Aggiornamento disponibile (v${info.latestVersion})`,
        `È disponibile una nuova versione di UAV Drone (installata: v${info.currentVersion}).`,
        [
          {
            text: 'Più tardi',
            style: 'cancel',
            onPress: () => {
              void setDismissedOptionalVersion(info.latestVersion);
            },
          },
          {
            text: 'Aggiorna',
            style: 'default',
            onPress: () => {
              presentUpdateActionSheet(info);
            },
          },
        ]
      );
    },
    [showBlockingAlert]
  );

  useEffect(() => {
    let cancelled = false;
    void checkForAppUpdate(false).then((info) => {
      if (!cancelled) {
        void handleUpdateResult(info);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [handleUpdateResult]);

  // Se l'app è bloccata e l'utente ritorna in primo piano, riproponi l'alert non ignorabile (come StudICI)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      if (blockingUpdate) {
        showBlockingAlert(blockingUpdate);
      } else {
        void checkForAppUpdate(false).then((info) => {
          void handleUpdateResult(info);
        });
      }
    });
    return () => sub.remove();
  }, [blockingUpdate, showBlockingAlert, handleUpdateResult]);

  if (!blockingUpdate) return null;

  const handleDownload = () => {
    void Linking.openURL(
      blockingUpdate.ipaUrl || GITHUB_LATEST_IPA_URL
    );
  };

  const handleCopySource = async () => {
    await Clipboard.setStringAsync(SIDESTORE_SOURCE_RAW_URL);
    Alert.alert(
      'URL sorgente copiato',
      'Incollalo in SideStore → Sources → + per aggiornare UAV Drone.'
    );
  };

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={() => {
        showBlockingAlert(blockingUpdate);
      }}
    >
      <View style={styles.container}>
        <View style={styles.content}>
          <View style={styles.logoWrapper}>
            <View style={styles.logoGlow} />
            <Image source={APP_ICON} style={styles.appIcon} />
          </View>

          <Text style={styles.appTitle}>UAV Drone</Text>
          <Text style={styles.versionSubtitle}>
            v{blockingUpdate.currentVersion} → v{blockingUpdate.latestVersion}
          </Text>

          <View style={styles.blockedCapsule}>
            <SymbolView
              name="exclamationmark.circle.fill"
              size={17}
              tintColor="#FF453A"
            />
            <Text style={styles.blockedCapsuleText}>
              Aggiornamento obbligatorio
            </Text>
          </View>

          <Text style={styles.description}>
            {blockingUpdate.blockingTriggerVersion &&
            blockingUpdate.blockingTriggerVersion !== blockingUpdate.latestVersion
              ? `La versione v${blockingUpdate.blockingTriggerVersion} ha introdotto modifiche obbligatorie. Aggiorna alla v${blockingUpdate.latestVersion} per continuare.`
              : `Per continuare a utilizzare UAV Drone è necessario aggiornare alla versione v${blockingUpdate.latestVersion}.`}
          </Text>

          {blockingUpdate.releaseNotes.trim().length > 0 && (
            <ScrollView
              style={styles.notesBox}
              contentContainerStyle={styles.notesContent}
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.notesText}>
                {blockingUpdate.releaseNotes.trim()}
              </Text>
            </ScrollView>
          )}

          <View style={styles.actions}>
            <LiquidGlassButton
              onPress={handleDownload}
              variant="primary"
              borderRadius={RADIUS.pill}
              contentStyle={styles.primaryBtn}
            >
              <SymbolView
                name="arrow.down.circle.fill"
                size={17}
                tintColor="#FFFFFF"
              />
              <Text style={styles.primaryBtnText}>
                Scarica v{blockingUpdate.latestVersion} (.ipa)
              </Text>
            </LiquidGlassButton>

            <LiquidGlassButton
              onPress={() => void handleCopySource()}
              variant="subtle"
              borderRadius={RADIUS.pill}
              contentStyle={styles.secondaryBtn}
            >
              <SymbolView
                name="doc.on.doc"
                size={15}
                tintColor="rgba(255,255,255,0.85)"
              />
              <Text style={styles.secondaryBtnText}>
                Copia sorgente SideStore
              </Text>
            </LiquidGlassButton>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0F1A',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 26,
  },
  content: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
  },
  logoWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  logoGlow: {
    position: 'absolute',
    width: 118,
    height: 118,
    borderRadius: 59,
    backgroundColor: '#0A84FF',
    opacity: 0.2,
  },
  appIcon: {
    width: 92,
    height: 92,
    borderRadius: 22,
  },
  appTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.4,
    marginBottom: 4,
  },
  versionSubtitle: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.secondaryLabel,
    fontVariant: ['tabular-nums'],
    marginBottom: 18,
  },
  blockedCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255, 69, 58, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 69, 58, 0.42)',
    marginBottom: 16,
  },
  blockedCapsuleText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FF453A',
  },
  description: {
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.secondaryLabel,
    textAlign: 'center',
    marginBottom: 16,
  },
  notesBox: {
    width: '100%',
    maxHeight: 160,
    borderRadius: RADIUS.md,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    marginBottom: 22,
  },
  notesContent: {
    padding: SPACING.md,
  },
  notesText: {
    fontSize: 12.5,
    lineHeight: 18,
    color: 'rgba(255, 255, 255, 0.76)',
  },
  actions: {
    width: '100%',
    gap: 10,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 18,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.85)',
  },
});
