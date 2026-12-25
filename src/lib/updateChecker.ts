import { ActionSheetIOS, Alert, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';

export const GITHUB_REPO = 'Itachisann/uav-drone';
export const SIDESTORE_SOURCE_RAW_URL =
  'https://raw.githubusercontent.com/Itachisann/uav-drone/main/apps.json';
export const GITHUB_LATEST_RELEASE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const GITHUB_LATEST_IPA_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/UAV-Drone.ipa`;

export type UpdateType = 'major' | 'minor' | 'patch';

export interface MissedReleaseSummary {
  version: string;
  body?: string;
  name?: string;
}

export interface AppUpdateInfo {
  hasUpdate: boolean;
  latestVersion: string;
  currentVersion: string;
  releaseTitle: string;
  releaseNotes: string;
  htmlUrl: string;
  ipaUrl: string;
  publishedAt?: string;
  updateType: UpdateType;
  isMajor: boolean;
  /** Version of the skipped/latest release that triggered the mandatory block, if any */
  blockingTriggerVersion?: string;
}

/**
 * Versioni rilasciate come aggiornamenti bloccanti obbligatori.
 * Qualsiasi versione installata precedente a una di queste riceverà l'aggiornamento
 * come bloccante, anche se nel frattempo è uscita una versione successiva non bloccante.
 */
export const KNOWN_BLOCKING_VERSIONS: readonly string[] = ['1.2.0', '1.3.0'];

/**
 * Confronta due stringhe di versione semver (es. "1.2.0" vs "1.1.0").
 * Ritorna: 1 se v1 > v2, -1 se v1 < v2, 0 se uguali.
 */
export function compareVersions(v1: string, v2: string): number {
  const clean1 = v1.replace(/^v/i, '').trim();
  const clean2 = v2.replace(/^v/i, '').trim();

  const parts1 = clean1.split('.').map((n) => parseInt(n, 10) || 0);
  const parts2 = clean2.split('.').map((n) => parseInt(n, 10) || 0);

  const maxLen = Math.max(parts1.length, parts2.length);
  for (let i = 0; i < maxLen; i++) {
    const num1 = parts1[i] ?? 0;
    const num2 = parts2[i] ?? 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }
  return 0;
}

/**
 * Verifica se le note o il titolo di una singola release indicano un aggiornamento bloccante.
 */
export function isReleaseNotesBlocking(
  releaseNotes = '',
  releaseTitle = '',
  version = '',
  knownBlockingVersions: readonly string[] = KNOWN_BLOCKING_VERSIONS
): boolean {
  const cleanV = version.replace(/^v/i, '').trim();
  if (cleanV && knownBlockingVersions.includes(cleanV)) {
    return true;
  }

  const notesLower = `${releaseTitle} ${releaseNotes}`.toLowerCase();
  const isExplicitlyNonBlocking =
    notesLower.includes('non bloccante') ||
    notesLower.includes('non obbligatorio');

  if (isExplicitlyNonBlocking) {
    return false;
  }

  return (
    notesLower.includes('[major]') ||
    notesLower.includes('[breaking]') ||
    notesLower.includes('obbligatorio') ||
    notesLower.includes('aggiornamento obbligatorio') ||
    notesLower.includes('bloccante') ||
    notesLower.includes('aggiornamento bloccante') ||
    notesLower.includes('mandatory')
  );
}

/**
 * Distingue tra aggiornamento bloccante ('major') e opzionale ('minor'/'patch'),
 * tenendo conto anche di eventuali aggiornamenti bloccanti intermedi saltati dall'utente:
 * se l'utente è fermo a una versione precedente a una release bloccante, TUTTE le release
 * successive restano bloccanti per quell'utente.
 */
export function detectUpdateType(
  latestVersion: string,
  currentVersion: string,
  releaseNotes = '',
  releaseTitle = '',
  missedReleases: readonly MissedReleaseSummary[] = [],
  knownBlockingVersions: readonly string[] = KNOWN_BLOCKING_VERSIONS
): { updateType: UpdateType; blockingTriggerVersion?: string } {
  const cleanL = latestVersion.replace(/^v/i, '').trim();
  const cleanC = currentVersion.replace(/^v/i, '').trim();
  const lParts = cleanL.split('.').map((n) => parseInt(n, 10) || 0);
  const cParts = cleanC.split('.').map((n) => parseInt(n, 10) || 0);

  // 1. Aumento di major semver (es. 2.0.0 vs 1.x.y)
  if ((lParts[0] ?? 0) > (cParts[0] ?? 0)) {
    return { updateType: 'major', blockingTriggerVersion: cleanL };
  }

  // 2. Versione bloccante nota saltata (currentVersion < bv <= latestVersion)
  const missedKnownBlocking = knownBlockingVersions.find(
    (bv) => compareVersions(bv, cleanC) > 0 && compareVersions(cleanL, bv) >= 0
  );
  if (missedKnownBlocking) {
    return { updateType: 'major', blockingTriggerVersion: missedKnownBlocking };
  }

  // 3. L'ultima release stessa è marcata come bloccante/obbligatoria
  if (isReleaseNotesBlocking(releaseNotes, releaseTitle, cleanL, knownBlockingVersions)) {
    return { updateType: 'major', blockingTriggerVersion: cleanL };
  }

  // 4. Almeno una release intermedia saltata era bloccante
  //    (es. 1.1.1 bloccante seguita da 1.1.2 non bloccante, e l'utente è ancora alla 1.1.0)
  for (const rel of missedReleases) {
    if (
      rel.version &&
      compareVersions(rel.version, cleanC) > 0 &&
      compareVersions(cleanL, rel.version) >= 0 &&
      isReleaseNotesBlocking(
        rel.body || '',
        rel.name || '',
        rel.version,
        knownBlockingVersions
      )
    ) {
      return {
        updateType: 'major',
        blockingTriggerVersion: rel.version.replace(/^v/i, '').trim(),
      };
    }
  }

  if ((lParts[1] ?? 0) > (cParts[1] ?? 0)) {
    return { updateType: 'minor' };
  }

  return { updateType: 'patch' };
}

function extractReleaseVersion(release: Record<string, unknown>): string {
  const rawTag = String(release?.tag_name || release?.name || '');
  const rawName = release?.name ? String(release.name) : '';
  const versionMatch =
    rawTag.match(/v?(\d+\.\d+\.\d+)/i) || rawName.match(/v?(\d+\.\d+\.\d+)/i);
  return versionMatch ? versionMatch[1] : rawTag.replace(/^v/i, '').trim();
}

const UPDATE_CHECK_CACHE_TTL_MS = 10 * 60 * 1000;
const UPDATE_CHECK_STORAGE_KEY = 'uav-drone:update-check:v1';
const DISMISSED_UPDATE_KEY = 'uav-drone:update-dismissed:v1';

interface PersistedUpdateMeta {
  etag?: string;
  latestVersion: string;
  currentVersion: string;
  data: AppUpdateInfo;
  checkedAt: number;
}

let cachedUpdateCheck: { timestamp: number; data: AppUpdateInfo } | null = null;
let persistedUpdateMeta: PersistedUpdateMeta | null | undefined = undefined;
let inFlightUpdateCheck: Promise<AppUpdateInfo> | null = null;

async function loadPersistedUpdateMeta(): Promise<PersistedUpdateMeta | null> {
  if (persistedUpdateMeta !== undefined) return persistedUpdateMeta;
  try {
    const raw = await AsyncStorage.getItem(UPDATE_CHECK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedUpdateMeta;
      if (parsed && typeof parsed === 'object' && parsed.data) {
        persistedUpdateMeta = parsed;
        return persistedUpdateMeta;
      }
    }
  } catch {
    // ignore storage errors
  }
  persistedUpdateMeta = null;
  return null;
}

export async function getDismissedOptionalVersion(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(DISMISSED_UPDATE_KEY);
  } catch {
    return null;
  }
}

export async function setDismissedOptionalVersion(version: string): Promise<void> {
  try {
    await AsyncStorage.setItem(DISMISSED_UPDATE_KEY, version);
  } catch {
    // ignore
  }
}

export function getInstalledAppVersion(): string {
  return Constants.expoConfig?.version || '1.1.0';
}

/**
 * Controlla se è presente una nuova release su GitHub usando /releases/latest + ETag (304),
 * interrogando /releases?per_page=20 solo se esiste un aggiornamento non ancora classificato
 * come major (per verificare eventuali release bloccanti intermedie saltate).
 */
export async function checkForAppUpdate(
  forceRefresh = false
): Promise<AppUpdateInfo> {
  if (
    !forceRefresh &&
    cachedUpdateCheck &&
    Date.now() - cachedUpdateCheck.timestamp < UPDATE_CHECK_CACHE_TTL_MS
  ) {
    return cachedUpdateCheck.data;
  }
  if (!forceRefresh && inFlightUpdateCheck) {
    return inFlightUpdateCheck;
  }

  const runCheck = async (): Promise<AppUpdateInfo> => {
    const currentVersion = getInstalledAppVersion();

    const emptyResult: AppUpdateInfo = {
      hasUpdate: false,
      latestVersion: currentVersion,
      currentVersion,
      releaseTitle: '',
      releaseNotes: '',
      htmlUrl: GITHUB_LATEST_RELEASE_URL,
      ipaUrl: GITHUB_LATEST_IPA_URL,
      updateType: 'patch',
      isMajor: false,
    };

    try {
      const persisted = await loadPersistedUpdateMeta();
      const canUseEtag = Boolean(
        !forceRefresh &&
          persisted?.etag &&
          persisted.currentVersion === currentVersion &&
          persisted.data
      );

      const headers: Record<string, string> = {
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'UAV-Drone-App',
      };
      if (canUseEtag && persisted?.etag) {
        headers['If-None-Match'] = persisted.etag;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      const response = await fetch(
        `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
        { signal: controller.signal, headers }
      );
      clearTimeout(timeoutId);

      if (response.status === 304 && persisted?.data) {
        cachedUpdateCheck = { timestamp: Date.now(), data: persisted.data };
        return persisted.data;
      }

      if (!response.ok) {
        return persisted?.currentVersion === currentVersion && persisted.data
          ? persisted.data
          : emptyResult;
      }

      const release = (await response.json()) as Record<string, unknown>;
      if (!release || typeof release !== 'object') {
        return emptyResult;
      }

      const latestVersion = extractReleaseVersion(release);
      if (!latestVersion || !/^\d+\.\d+/.test(latestVersion)) {
        return emptyResult;
      }

      const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;

      let ipaUrl = GITHUB_LATEST_IPA_URL;
      if (Array.isArray(release.assets)) {
        const ipaAsset = release.assets.find(
          (a: unknown): a is { name: string; browser_download_url?: string } =>
            typeof a === 'object' &&
            a !== null &&
            typeof (a as { name?: unknown }).name === 'string' &&
            (a as { name: string }).name.toLowerCase().endsWith('.ipa')
        );
        if (ipaAsset?.browser_download_url) {
          ipaUrl = ipaAsset.browser_download_url;
        }
      }

      const releaseTitle =
        typeof release.name === 'string' && release.name.trim()
          ? release.name
          : `UAV Drone v${latestVersion}`;
      const releaseNotes = typeof release.body === 'string' ? release.body : '';

      let detected = detectUpdateType(
        latestVersion,
        currentVersion,
        releaseNotes,
        releaseTitle,
        []
      );

      // Controlla le release intermedie SOLO se c'è un aggiornamento non ancora bloccante
      if (hasUpdate && detected.updateType !== 'major') {
        try {
          const listCtrl = new AbortController();
          const listTimeout = setTimeout(() => listCtrl.abort(), 6000);
          const listRes = await fetch(
            `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=20`,
            {
              signal: listCtrl.signal,
              headers: {
                Accept: 'application/vnd.github.v3+json',
                'User-Agent': 'UAV-Drone-App',
              },
            }
          );
          clearTimeout(listTimeout);

          if (listRes.ok) {
            const releasesData = (await listRes.json()) as unknown;
            const releasesList = Array.isArray(releasesData)
              ? releasesData.filter(
                  (r: unknown): r is Record<string, unknown> =>
                    typeof r === 'object' &&
                    r !== null &&
                    !(r as { draft?: boolean }).draft &&
                    !(r as { prerelease?: boolean }).prerelease
                )
              : [];

            const missedReleases: MissedReleaseSummary[] = releasesList
              .map((r) => ({
                version: extractReleaseVersion(r),
                body: typeof r.body === 'string' ? r.body : '',
                name: typeof r.name === 'string' ? r.name : '',
              }))
              .filter(
                (r) =>
                  Boolean(r.version) &&
                  compareVersions(r.version, currentVersion) > 0 &&
                  compareVersions(latestVersion, r.version) >= 0
              );

            detected = detectUpdateType(
              latestVersion,
              currentVersion,
              releaseNotes,
              releaseTitle,
              missedReleases
            );
          }
        } catch {
          // Best-effort per release intermedie
        }
      }

      const isMajor = hasUpdate && detected.updateType === 'major';

      const result: AppUpdateInfo = {
        hasUpdate,
        latestVersion,
        currentVersion,
        releaseTitle,
        releaseNotes,
        htmlUrl:
          typeof release.html_url === 'string'
            ? release.html_url
            : GITHUB_LATEST_RELEASE_URL,
        ipaUrl,
        publishedAt:
          typeof release.published_at === 'string'
            ? release.published_at
            : undefined,
        updateType: detected.updateType,
        isMajor,
        blockingTriggerVersion: detected.blockingTriggerVersion,
      };

      cachedUpdateCheck = { timestamp: Date.now(), data: result };

      const etag =
        response.headers.get('etag') ||
        response.headers.get('ETag') ||
        undefined;
      const metaToSave: PersistedUpdateMeta = {
        etag,
        latestVersion,
        currentVersion,
        data: result,
        checkedAt: Date.now(),
      };
      persistedUpdateMeta = metaToSave;
      AsyncStorage.setItem(
        UPDATE_CHECK_STORAGE_KEY,
        JSON.stringify(metaToSave)
      ).catch(() => {});

      return result;
    } catch {
      return emptyResult;
    }
  };

  if (forceRefresh) {
    return runCheck();
  }

  inFlightUpdateCheck = runCheck().finally(() => {
    inFlightUpdateCheck = null;
  });
  return inFlightUpdateCheck;
}

/**
 * Mostra il menu di aggiornamento con download diretto IPA, copia sorgente SideStore e changelog.
 */
export function presentUpdateActionSheet(updateInfo: AppUpdateInfo): void {
  const title = `Aggiornamento UAV Drone v${updateInfo.latestVersion}`;
  const message = `Versione attuale: v${updateInfo.currentVersion}`;

  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        message,
        options: [
          'Annulla',
          'Download (.ipa)',
          'Copia URL sorgente SideStore',
          'Consulta Changelog',
        ],
        cancelButtonIndex: 0,
      },
      async (buttonIndex) => {
        if (buttonIndex === 1) {
          void Linking.openURL(updateInfo.ipaUrl || GITHUB_LATEST_IPA_URL);
        } else if (buttonIndex === 2) {
          await Clipboard.setStringAsync(SIDESTORE_SOURCE_RAW_URL);
          Alert.alert('Copiato', 'URL sorgente SideStore copiato negli appunti.');
        } else if (buttonIndex === 3) {
          void Linking.openURL(updateInfo.htmlUrl || GITHUB_LATEST_RELEASE_URL);
        }
      }
    );
  } else {
    Alert.alert(title, message, [
      { text: 'Annulla', style: 'cancel' },
      {
        text: 'Download (.ipa)',
        onPress: () =>
          void Linking.openURL(updateInfo.ipaUrl || GITHUB_LATEST_IPA_URL),
      },
      {
        text: 'Copia URL sorgente SideStore',
        onPress: async () => {
          await Clipboard.setStringAsync(SIDESTORE_SOURCE_RAW_URL);
          Alert.alert('Copiato', 'URL sorgente SideStore copiato negli appunti.');
        },
      },
      {
        text: 'Consulta Changelog',
        onPress: () =>
          void Linking.openURL(updateInfo.htmlUrl || GITHUB_LATEST_RELEASE_URL),
      },
    ]);
  }
}
