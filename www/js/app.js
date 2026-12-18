/**
 * Application controller: coordinates game state, user actions,
 * pure engine functions, word loading, and IndexedDB persistence.
 */

import { loadWords } from './data.js';
import {
  makeTiles,
  blankWord,
  pickNext,
  updateWeight,
  getSlots,
  computeStatsSummary,
  getHardestWords,
  buildActivityGrid,
  validateBackupData,
  UNSEEN_WEIGHT,
} from './engine.js';
import {
  getAllProgress,
  saveProgress,
  getStats,
  saveStats,
  addReport,
  getAllReports,
  exportAllData,
  importAllData,
  createDefaultStats,
} from './db.js';
import {
  showScreen,
  showBanner,
  hideBanner,
  updateHud,
  renderPrompt,
  renderSlots,
  renderTiles,
  showRevealCard,
  setReportButtonState,
  hideRevealCard,
  renderStatsScreen,
  setShareAvailability,
  showImportConfirm,
  hideImportConfirm,
  showBackupMessage,
  hideBackupMessage,
  setAutoBackupStatus,
} from './ui.js';
import {
  isNativePlatform,
  exportBackupNative,
  writeAutoBackup,
  readAutoBackup,
  registerBackButtonHandler,
  exitNativeApp,
} from './native.js';

const state = {
  words: [],
  progressMap: {},
  stats: createDefaultStats(),
  reportedIds: new Set(),
  recentIds: [],
  extraCount: 2,
  sessionCorrect: 0,
  sessionTotal: 0,
  currentScreen: 'start',
  currentWord: null,
  slots: [],
  tiles: [],
  roundFinished: false,
  outcome: null,
  pendingImportData: null,
};

/**
 * Navigates to a screen and tracks it for the Android hardware Back button.
 * @param {'start'|'game'|'stats'|'backup'} name
 */
function navigateTo(name) {
  state.currentScreen = name;
  showScreen(name);
}

/**
 * Returns today's local date as YYYY-MM-DD (avoids UTC timezone shifts).
 * @returns {string}
 */
function getTodayLocalDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Re-renders the interactive answer slots and letter tiles for the current round.
 */
function refreshBoard() {
  renderSlots(state.slots, state.outcome, handleSlotTap);
  renderTiles(state.tiles, state.roundFinished, handleTileTap);
}

/**
 * Starts a new word round using the weighted picker.
 */
function startNextRound() {
  const wordEntry = pickNext(state.words, state.progressMap, state.recentIds);
  if (!wordEntry) {
    showBanner('No words available to play.');
    return;
  }

  state.currentWord = wordEntry;
  state.recentIds.push(wordEntry.id);
  if (state.recentIds.length > 20) {
    state.recentIds.shift();
  }

  state.roundFinished = false;
  state.outcome = null;

  state.slots = getSlots(wordEntry.word).map((slot, index) => ({
    ...slot,
    index,
    filledChar: slot.fixed ? slot.displayChar : null,
    tileIndex: null,
  }));

  state.tiles = makeTiles(wordEntry.word, state.extraCount).map((letter, index) => ({
    index,
    letter,
    used: false,
  }));

  const examples = Array.isArray(wordEntry.examples) ? wordEntry.examples : [];
  const blankedExamples = examples.map((ex) => blankWord(ex, wordEntry.word));

  hideRevealCard();
  renderPrompt(wordEntry, blankedExamples);
  updateHud(state.sessionCorrect, state.sessionTotal, state.stats.currentStreak);
  refreshBoard();
}

/**
 * Handles tapping a letter tile: places it in the next empty slot and
 * automatically checks the answer once every slot is filled.
 * @param {number} tileIndex
 */
function handleTileTap(tileIndex) {
  if (state.roundFinished) return;

  const tile = state.tiles[tileIndex];
  if (!tile || tile.used) return;

  const nextEmptySlot = state.slots.find((slot) => !slot.fixed && slot.tileIndex === null);
  if (!nextEmptySlot) return;

  tile.used = true;
  nextEmptySlot.tileIndex = tileIndex;
  nextEmptySlot.filledChar = tile.letter;

  refreshBoard();

  const allFilled = state.slots.every((slot) => slot.fixed || slot.tileIndex !== null);
  if (allFilled) {
    finishRound();
  }
}

/**
 * Handles tapping a filled answer slot: returns that letter back to its tile.
 * @param {number} slotIndex
 */
function handleSlotTap(slotIndex) {
  if (state.roundFinished) return;

  const slot = state.slots[slotIndex];
  if (!slot || slot.fixed || slot.tileIndex === null) return;

  const tile = state.tiles[slot.tileIndex];
  if (tile) {
    tile.used = false;
  }
  slot.tileIndex = null;
  slot.filledChar = null;

  refreshBoard();
}

/**
 * Clears all placed letters in the current round.
 */
function handleClear() {
  if (state.roundFinished) return;

  for (const slot of state.slots) {
    if (!slot.fixed) {
      slot.tileIndex = null;
      slot.filledChar = null;
    }
  }
  for (const tile of state.tiles) {
    tile.used = false;
  }

  refreshBoard();
}

/**
 * Evaluates the single attempt, updates word progress + global stats, and shows the reveal card.
 */
async function finishRound() {
  state.roundFinished = true;
  const wordEntry = state.currentWord;

  const won = state.slots.every((slot) => slot.fixed || slot.filledChar === slot.char);
  state.outcome = won ? 'win' : 'loss';

  state.sessionTotal += 1;
  if (won) {
    state.sessionCorrect += 1;
  }

  const today = getTodayLocalDate();

  // Update per-word progress
  const prev = state.progressMap[wordEntry.id];
  const prevWeight = prev && prev.seen > 0 ? prev.weight : UNSEEN_WEIGHT;
  const nextProgress = {
    id: wordEntry.id,
    seen: (prev?.seen || 0) + 1,
    correct: (prev?.correct || 0) + (won ? 1 : 0),
    wrong: (prev?.wrong || 0) + (won ? 0 : 1),
    weight: updateWeight(prevWeight, won),
    lastSeen: today,
  };
  state.progressMap[wordEntry.id] = nextProgress;

  // Update overall stats and streaks
  state.stats.totals.seen += 1;
  if (won) {
    state.stats.totals.correct += 1;
    state.stats.currentStreak += 1;
    state.stats.bestStreak = Math.max(state.stats.bestStreak, state.stats.currentStreak);
  } else {
    state.stats.totals.wrong += 1;
    state.stats.currentStreak = 0;
  }
  if (!state.stats.playedDays.includes(today)) {
    state.stats.playedDays.push(today);
  }

  updateHud(state.sessionCorrect, state.sessionTotal, state.stats.currentStreak);
  refreshBoard();
  showRevealCard(wordEntry, won, state.reportedIds.has(wordEntry.id));

  // Persist after updating UI so taps feel instant even if storage is slow or fails.
  await Promise.all([saveProgress(nextProgress), saveStats(state.stats)]);

  // Automatically save a backup snapshot after every 10th answer.
  if (state.stats.totals.seen > 0 && state.stats.totals.seen % 10 === 0) {
    try {
      const snapshot = await exportAllData();
      await writeAutoBackup(JSON.stringify(snapshot), state.stats.totals.seen);
    } catch (err) {
      console.warn('Auto-backup failed:', err);
    }
  }
}

/**
 * Flags the current word in the reports store.
 */
async function handleReportWord() {
  const wordEntry = state.currentWord;
  if (!wordEntry || state.reportedIds.has(wordEntry.id)) return;

  state.reportedIds.add(wordEntry.id);
  setReportButtonState(true);
  await addReport(wordEntry.id, '');
}

/**
 * Computes and renders the Stats screen.
 */
function openStatsScreen() {
  const today = getTodayLocalDate();
  const summary = computeStatsSummary(state.words, state.progressMap, state.stats);
  const gridCells = buildActivityGrid(state.stats.playedDays, today, 12);
  const hardestWords = getHardestWords(state.words, state.progressMap, 10, 2);

  renderStatsScreen({ summary, gridCells, hardestWords });
  navigateTo('stats');
}

/**
 * Opens the Backup screen and resets transient feedback/confirmation state.
 */
async function openBackupScreen() {
  state.pendingImportData = null;
  hideImportConfirm();
  hideBackupMessage();
  setShareAvailability(isNativePlatform() || typeof navigator.share === 'function');
  navigateTo('backup');

  const autoBackup = await readAutoBackup();
  setAutoBackupStatus(autoBackup);
}

/**
 * Exports progress, stats, and reports as a JSON file.
 * On native Android, writes to Cache and opens the native Share sheet;
 * on web, triggers a browser file download.
 */
async function handleExport() {
  try {
    const payload = await exportAllData();
    const json = JSON.stringify(payload, null, 2);
    const filename = `oxford5000-backup-${getTodayLocalDate()}.json`;

    if (isNativePlatform()) {
      const res = await exportBackupNative(filename, json);
      if (res.cancelled) {
        showBackupMessage('Export cancelled.');
      } else {
        showBackupMessage(`Ready to save or share ${filename}.`, 'success');
      }
      return;
    }

    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    showBackupMessage(`Exported ${payload.progress.length} words to ${filename}.`, 'success');
  } catch (err) {
    console.error('Export failed:', err);
    showBackupMessage(`Export failed: ${err.message}`, 'error');
  }
}

/**
 * Shares the backup JSON via Capacitor Filesystem + Share on native,
 * or the Web Share API in supported browsers.
 */
async function handleShare() {
  if (!isNativePlatform() && typeof navigator.share !== 'function') {
    setShareAvailability(false);
    return;
  }

  try {
    const payload = await exportAllData();
    const json = JSON.stringify(payload, null, 2);
    const filename = `oxford5000-backup-${getTodayLocalDate()}.json`;

    if (isNativePlatform()) {
      const res = await exportBackupNative(filename, json);
      if (!res.cancelled) {
        showBackupMessage('Backup shared.', 'success');
      }
      return;
    }

    const file = new File([json], filename, { type: 'application/json' });

    if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: 'Oxford 5000 Backup',
        text: 'My Oxford 5000 spelling progress backup.',
        files: [file],
      });
    } else {
      await navigator.share({
        title: 'Oxford 5000 Backup',
        text: json,
      });
    }
    showBackupMessage('Backup shared.', 'success');
  } catch (err) {
    // Ignore user cancellation in the OS share sheet.
    if (err && err.name === 'AbortError') return;
    console.error('Share failed:', err);
    showBackupMessage(`Could not share backup: ${err.message}`, 'error');
  }
}

/**
 * Parses and validates backup JSON text, then shows the confirmation prompt.
 * @param {string} text
 */
function prepareBackupForConfirmation(text) {
  hideBackupMessage();
  hideImportConfirm();
  state.pendingImportData = null;

  try {
    const parsed = JSON.parse(text);
    const validation = validateBackupData(parsed);

    if (!validation.ok) {
      showBackupMessage(validation.error, 'error');
      return;
    }

    const data = validation.data;
    state.pendingImportData = data;
    const summary =
      `Ready to restore ${data.progress.length} word records, ` +
      `${data.stats.playedDays.length} played days, and ` +
      `${data.reports.length} reports (format v${data.version}).`;
    showImportConfirm(summary);
  } catch (err) {
    console.error('Import parse failed:', err);
    showBackupMessage('Invalid JSON file. Nothing was changed.', 'error');
  }
}

/**
 * Reads and validates an uploaded backup JSON file, then asks for confirmation.
 * @param {Event} event
 */
async function handleImportFileSelected(event) {
  const input = event.target;
  const file = input.files?.[0];
  // Clear input value so choosing the same file again still triggers 'change'.
  input.value = '';
  if (!file) return;

  const text = await file.text();
  prepareBackupForConfirmation(text);
}

/**
 * Loads the latest automatic backup snapshot and asks for restore confirmation.
 */
async function handleRestoreAutoBackup() {
  const autoBackup = await readAutoBackup();
  if (!autoBackup) {
    showBackupMessage('No auto-backup found yet.', 'error');
    return;
  }
  prepareBackupForConfirmation(autoBackup.json);
}

/**
 * Applies the validated backup after explicit user confirmation.
 */
async function handleConfirmImport() {
  if (!state.pendingImportData) return;

  const data = state.pendingImportData;
  state.pendingImportData = null;
  hideImportConfirm();

  await importAllData(data);

  // Reload in-memory state from storage so the app reflects the restored backup.
  const [progressMap, stats, reports] = await Promise.all([
    getAllProgress(),
    getStats(),
    getAllReports(),
  ]);
  state.progressMap = progressMap;
  state.stats = stats;
  state.reportedIds = new Set(reports.map((r) => r.id));

  showBackupMessage(
    `Backup restored (${Object.keys(progressMap).length} word records loaded).`,
    'success'
  );
}

/**
 * Cancels a pending backup restore without touching stored data.
 */
function handleCancelImport() {
  state.pendingImportData = null;
  hideImportConfirm();
  showBackupMessage('Import cancelled. Existing data was kept.');
}

/**
 * Registers the offline Service Worker (on web only, skipped inside Capacitor native)
 * and requests persistent storage so IndexedDB is preserved under disk pressure.
 */
async function initPwa() {
  if (!isNativePlatform() && 'serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch (err) {
      console.warn('Service worker registration failed:', err);
    }
  }

  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    try {
      await navigator.storage.persist();
    } catch (err) {
      console.warn('Persistent storage request failed:', err);
    }
  }
}

/**
 * Handles the Android hardware Back button:
 * returns to the Start screen from sub-screens, or exits from Start.
 */
function handleHardwareBack() {
  if (state.currentScreen === 'start') {
    exitNativeApp();
    return;
  }

  state.pendingImportData = null;
  hideImportConfirm();
  navigateTo('start');
}

/**
 * Attaches UI event listeners and loads initial data.
 */
async function init() {
  const difficultyButtons = document.querySelectorAll('.btn-difficulty');
  for (const btn of difficultyButtons) {
    btn.disabled = true;
    btn.addEventListener('click', () => {
      if (state.words.length === 0) return;
      state.extraCount = Number(btn.dataset.extra) || 2;
      state.sessionCorrect = 0;
      state.sessionTotal = 0;
      navigateTo('game');
      startNextRound();
    });
  }

  document.getElementById('btn-clear').addEventListener('click', handleClear);
  document.getElementById('btn-next').addEventListener('click', startNextRound);
  document.getElementById('btn-report').addEventListener('click', handleReportWord);

  document.getElementById('btn-back-start').addEventListener('click', () => navigateTo('start'));
  document.getElementById('btn-open-stats').addEventListener('click', openStatsScreen);
  document.getElementById('btn-open-backup').addEventListener('click', openBackupScreen);
  for (const btn of document.querySelectorAll('.btn-to-start')) {
    btn.addEventListener('click', () => navigateTo('start'));
  }

  const importInput = document.getElementById('input-import-file');
  if (isNativePlatform()) {
    // Some Android file pickers filter out .json files if MIME type filtering is strict.
    importInput.accept = '*/*';
  }
  document.getElementById('btn-export').addEventListener('click', handleExport);
  document.getElementById('btn-share').addEventListener('click', handleShare);
  document.getElementById('btn-import').addEventListener('click', () => importInput.click());
  document.getElementById('btn-restore-auto').addEventListener('click', handleRestoreAutoBackup);
  importInput.addEventListener('change', handleImportFileSelected);
  document.getElementById('btn-confirm-import').addEventListener('click', handleConfirmImport);
  document.getElementById('btn-cancel-import').addEventListener('click', handleCancelImport);

  registerBackButtonHandler(handleHardwareBack);
  navigateTo('start');

  try {
    const [words, progressMap, stats, reports] = await Promise.all([
      loadWords(),
      getAllProgress(),
      getStats(),
      getAllReports(),
    ]);

    state.words = words;
    state.progressMap = progressMap;
    state.stats = stats;
    state.reportedIds = new Set(reports.map((r) => r.id));

    hideBanner();
    for (const btn of difficultyButtons) {
      btn.disabled = false;
    }
  } catch (err) {
    console.error('Initialization failed:', err);
    showBanner(`Failed to load game data: ${err.message}`);
  }

  initPwa();
}

init();
