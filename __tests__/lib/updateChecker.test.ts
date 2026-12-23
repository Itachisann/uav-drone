import {
  compareVersions,
  detectUpdateType,
  isReleaseNotesBlocking,
} from '@/lib/updateChecker';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
}));

describe('updateChecker', () => {
  it('compares semver strings accurately', () => {
    expect(compareVersions('1.2.0', '1.1.0')).toBe(1);
    expect(compareVersions('v1.1.0', '1.1.0')).toBe(0);
    expect(compareVersions('1.1.0', '1.1.1')).toBe(-1);
    expect(compareVersions('2.0.0', '1.9.9')).toBe(1);
  });

  it('detects blocking release notes keywords and respects explicit non-blocking markers', () => {
    expect(isReleaseNotesBlocking('Aggiornamento obbligatorio di sicurezza')).toBe(true);
    expect(isReleaseNotesBlocking('Fix [breaking] API')).toBe(true);
    expect(isReleaseNotesBlocking('Release [major]')).toBe(true);
    expect(isReleaseNotesBlocking('Aggiornamento non bloccante con fix minori')).toBe(false);
    expect(isReleaseNotesBlocking('Aggiornamento non obbligatorio')).toBe(false);
    expect(isReleaseNotesBlocking('Miglioramenti grafici')).toBe(false);
  });

  it('treats subsequent non-blocking releases as blocking when a user skipped an earlier blocking release', () => {
    const missedReleases = [
      { version: '1.1.2', name: 'UAV Drone v1.1.2', body: 'Piccolo fix grafico non bloccante' },
      { version: '1.1.1', name: 'UAV Drone v1.1.1', body: 'Aggiornamento bloccante: migrazione store' },
    ];

    // User stuck on 1.1.0 skipped 1.1.1 (blocking) -> 1.1.2 MUST be blocking for them
    const forOldUser = detectUpdateType(
      '1.1.2',
      '1.1.0',
      'Piccolo fix grafico non bloccante',
      'UAV Drone v1.1.2',
      missedReleases
    );
    expect(forOldUser.updateType).toBe('major');
    expect(forOldUser.blockingTriggerVersion).toBe('1.1.1');

    // User already on 1.1.1 did NOT skip 1.1.1 -> 1.1.2 is just an optional patch
    const forUpdatedUser = detectUpdateType(
      '1.1.2',
      '1.1.1',
      'Piccolo fix grafico non bloccante',
      'UAV Drone v1.1.2',
      missedReleases
    );
    expect(forUpdatedUser.updateType).toBe('patch');
    expect(forUpdatedUser.blockingTriggerVersion).toBeUndefined();
  });

  it('treats known blocking versions as transitive blockers for older installs', () => {
    const knownBlocking = ['1.2.0'];
    const result = detectUpdateType(
      '1.2.3',
      '1.1.0',
      'Piccoli bugfix',
      'UAV Drone v1.2.3',
      [],
      knownBlocking
    );
    expect(result.updateType).toBe('major');
    expect(result.blockingTriggerVersion).toBe('1.2.0');

    const afterBlocking = detectUpdateType(
      '1.2.3',
      '1.2.0',
      'Piccoli bugfix',
      'UAV Drone v1.2.3',
      [],
      knownBlocking
    );
    expect(afterBlocking.updateType).toBe('patch');
  });

  it('marks semver major bumps as blocking automatically', () => {
    const result = detectUpdateType('2.0.0', '1.5.2', 'Nuova UI', 'UAV Drone v2.0.0');
    expect(result.updateType).toBe('major');
    expect(result.blockingTriggerVersion).toBe('2.0.0');
  });
});
