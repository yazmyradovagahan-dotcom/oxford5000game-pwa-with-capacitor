/**
 * Capacitor native bridge helpers (no bundler required).
 * Reads Capacitor plugins injected on window.Capacitor.Plugins when running inside
 * the Android WebView, and safely degrades to no-ops/web fallbacks in a browser.
 */

const AUTOBACKUP_FILENAME = 'oxford5000-autobackup.json';
const AUTOBACKUP_STORAGE_KEY = 'oxford5000_autobackup_v1';

/**
 * Returns true when running inside the native Capacitor shell (Android/iOS).
 * @returns {boolean}
 */
export function isNativePlatform() {
  return Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
}

/**
 * Safely returns a registered Capacitor plugin object, or null on web.
 * @param {string} name
 * @returns {any|null}
 */
function getPlugin(name) {
  return window.Capacitor?.Plugins?.[name] || null;
}

/**
 * Writes a backup JSON file into Capacitor's app cache directory and opens
 * the native Android share sheet so the user can save or send it.
 *
 * @param {string} filename
 * @param {string} json
 * @returns {Promise<{ shared: boolean, cancelled?: boolean }>}
 */
export async function exportBackupNative(filename, json) {
  const Filesystem = getPlugin('Filesystem');
  const Share = getPlugin('Share');

  if (!Filesystem || !Share) {
    throw new Error('Native Filesystem or Share plugin is unavailable.');
  }

  const writeResult = await Filesystem.writeFile({
    path: filename,
    data: json,
    directory: 'CACHE',
    encoding: 'utf8',
  });

  try {
    await Share.share({
      title: 'Oxford 5000 Backup',
      text: 'Oxford 5000 spelling progress backup.',
      files: [writeResult.uri],
      dialogTitle: 'Save or share backup',
    });
    return { shared: true };
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (err?.name === 'AbortError' || msg.includes('cancel')) {
      return { shared: false, cancelled: true };
    }
    throw err;
  }
}

/**
 * Saves an automatic backup snapshot quietly.
 * - On native Android: writes to app-private Directory.Data ('DATA') with no storage prompts.
 * - Also saves a fallback copy in localStorage so it works on web too.
 *
 * @param {string} json
 * @param {number} totalAnswers
 * @returns {Promise<{ savedAt: string, totalAnswers: number }>}
 */
export async function writeAutoBackup(json, totalAnswers) {
  const savedAt = new Date().toISOString();
  const meta = { savedAt, totalAnswers, json };

  try {
    localStorage.setItem(AUTOBACKUP_STORAGE_KEY, JSON.stringify(meta));
  } catch (err) {
    console.warn('localStorage auto-backup failed:', err);
  }

  const Filesystem = isNativePlatform() ? getPlugin('Filesystem') : null;
  if (Filesystem) {
    try {
      await Filesystem.writeFile({
        path: AUTOBACKUP_FILENAME,
        data: json,
        directory: 'DATA',
        encoding: 'utf8',
      });
    } catch (err) {
      console.warn('Native Filesystem auto-backup failed:', err);
    }
  }

  return { savedAt, totalAnswers };
}

/**
 * Reads the most recent auto-backup snapshot if available.
 * @returns {Promise<{ savedAt: string|null, totalAnswers: number|null, json: string }|null>}
 */
export async function readAutoBackup() {
  let localMeta = null;
  try {
    const raw = localStorage.getItem(AUTOBACKUP_STORAGE_KEY);
    if (raw) {
      localMeta = JSON.parse(raw);
    }
  } catch {
    localMeta = null;
  }

  const Filesystem = isNativePlatform() ? getPlugin('Filesystem') : null;
  if (Filesystem) {
    try {
      const res = await Filesystem.readFile({
        path: AUTOBACKUP_FILENAME,
        directory: 'DATA',
        encoding: 'utf8',
      });
      if (res && typeof res.data === 'string' && res.data) {
        return {
          savedAt: localMeta?.savedAt || null,
          totalAnswers: localMeta?.totalAnswers ?? null,
          json: res.data,
        };
      }
    } catch {
      // File may not exist yet before the first 10 answers.
    }
  }

  if (localMeta && typeof localMeta.json === 'string') {
    return localMeta;
  }
  return null;
}

/**
 * Registers an Android hardware Back button handler when running natively.
 * @param {() => void} handler
 */
export function registerBackButtonHandler(handler) {
  const App = isNativePlatform() ? getPlugin('App') : null;
  if (!App || typeof App.addListener !== 'function') {
    return;
  }
  App.addListener('backButton', () => handler());
}

/**
 * Exits the Android app cleanly (used when pressing Back on the Start screen).
 */
export function exitNativeApp() {
  const App = isNativePlatform() ? getPlugin('App') : null;
  if (App && typeof App.exitApp === 'function') {
    App.exitApp();
  }
}
