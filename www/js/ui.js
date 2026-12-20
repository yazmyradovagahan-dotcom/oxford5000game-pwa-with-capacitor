/**
 * DOM rendering helpers for all screens and interactive game elements.
 * Keeps DOM code separate from game state and storage logic.
 */

const screens = {
  start: document.getElementById('screen-start'),
  learn: document.getElementById('screen-learn'),
  game: document.getElementById('screen-game'),
  stats: document.getElementById('screen-stats'),
  backup: document.getElementById('screen-backup'),
};

const els = {
  statusBanner: document.getElementById('status-banner'),
  learnResumeMeta: document.getElementById('learn-resume-meta'),
  learnProgressPill: document.getElementById('learn-progress-pill'),
  btnLearnModeToggle: document.getElementById('btn-learn-mode-toggle'),
  learnSearch: document.getElementById('learn-search'),
  learnFilters: document.getElementById('learn-filters'),
  learnCardView: document.getElementById('learn-card-view'),
  learnEmptyCard: document.getElementById('learn-empty-card'),
  learnStudyCard: document.getElementById('learn-study-card'),
  learnNavRow: document.getElementById('learn-nav-row'),
  learnPos: document.getElementById('learn-pos'),
  learnLevel: document.getElementById('learn-level'),
  learnPosition: document.getElementById('learn-position'),
  btnLearnSpeak: document.getElementById('btn-learn-speak'),
  btnLearnStudied: document.getElementById('btn-learn-studied'),
  learnWord: document.getElementById('learn-word'),
  learnRu: document.getElementById('learn-ru'),
  btnLearnToggleRu: document.getElementById('btn-learn-toggle-ru'),
  learnDefinition: document.getElementById('learn-definition'),
  learnExplanation: document.getElementById('learn-explanation'),
  learnExamples: document.getElementById('learn-examples'),
  btnLearnPrev: document.getElementById('btn-learn-prev'),
  btnLearnNext: document.getElementById('btn-learn-next'),
  learnListView: document.getElementById('learn-list-view'),
  learnListCount: document.getElementById('learn-list-count'),
  learnList: document.getElementById('learn-list'),
  hudScore: document.getElementById('hud-score'),
  hudStreak: document.getElementById('hud-streak'),
  wordPos: document.getElementById('word-pos'),
  wordLevel: document.getElementById('word-level'),
  wordDefinition: document.getElementById('word-definition'),
  wordExamples: document.getElementById('word-examples'),
  slotsRow: document.getElementById('slots-row'),
  controlsRow: document.getElementById('controls-row'),
  tilesArea: document.getElementById('tiles-area'),
  revealCard: document.getElementById('reveal-card'),
  revealBanner: document.getElementById('reveal-banner'),
  revealWord: document.getElementById('reveal-word'),
  revealRu: document.getElementById('reveal-ru'),
  revealExplanation: document.getElementById('reveal-explanation'),
  btnReport: document.getElementById('btn-report'),
  statAccuracy: document.getElementById('stat-accuracy'),
  statAccuracySub: document.getElementById('stat-accuracy-sub'),
  statSeen: document.getElementById('stat-seen'),
  statSeenSub: document.getElementById('stat-seen-sub'),
  statCurrentStreak: document.getElementById('stat-current-streak'),
  statBestStreak: document.getElementById('stat-best-streak'),
  activityCount: document.getElementById('activity-count'),
  activityGrid: document.getElementById('activity-grid'),
  hardestList: document.getElementById('hardest-list'),
  btnShare: document.getElementById('btn-share'),
  btnRestoreAuto: document.getElementById('btn-restore-auto'),
  autobackupStatus: document.getElementById('autobackup-status'),
  shareHint: document.getElementById('share-hint'),
  importConfirmCard: document.getElementById('import-confirm-card'),
  importSummary: document.getElementById('import-summary'),
  backupMessage: document.getElementById('backup-message'),
};

/**
 * Switches the visible screen.
 * @param {'start'|'game'|'stats'|'backup'} name
 */
export function showScreen(name) {
  for (const [key, section] of Object.entries(screens)) {
    section.hidden = key !== name;
  }
}

/**
 * Shows a status or error message banner at the top of the app.
 * @param {string} message
 */
export function showBanner(message) {
  els.statusBanner.textContent = message;
  els.statusBanner.hidden = false;
}

/**
 * Hides the top status banner.
 */
export function hideBanner() {
  els.statusBanner.hidden = true;
}

/**
 * Updates the session score and current win streak in the game header.
 * @param {number} sessionCorrect
 * @param {number} sessionTotal
 * @param {number} currentStreak
 */
export function updateHud(sessionCorrect, sessionTotal, currentStreak) {
  els.hudScore.textContent = `${sessionCorrect} / ${sessionTotal}`;
  els.hudStreak.textContent = String(currentStreak);
}

/**
 * Renders the current word's part of speech, level, definition, and blanked examples.
 * @param {{ pos: string, level: string, definition: string }} wordEntry
 * @param {string[]} blankedExamples
 */
export function renderPrompt(wordEntry, blankedExamples) {
  els.wordPos.textContent = wordEntry.pos || '';
  els.wordLevel.textContent = wordEntry.level || '';
  els.wordLevel.hidden = !wordEntry.level;
  els.wordDefinition.textContent = wordEntry.definition || '';

  els.wordExamples.innerHTML = '';
  for (const sentence of blankedExamples) {
    const li = document.createElement('li');
    li.textContent = sentence;
    els.wordExamples.appendChild(li);
  }
}

/**
 * Renders the answer slots. Fixed characters (-, ', ., space) stay visible
 * and non-interactive; filled letter slots can be tapped to remove their letter.
 *
 * @param {Array<{ index: number, displayChar: string, fixed: boolean, filledChar: string|null, tileIndex: number|null }>} slots
 * @param {'win'|'loss'|null} outcome
 * @param {(slotIndex: number) => void} onSlotTap
 */
export function renderSlots(slots, outcome, onSlotTap) {
  els.slotsRow.innerHTML = '';

  for (const slot of slots) {
    if (slot.fixed) {
      const span = document.createElement('span');
      span.className = 'slot slot-fixed';
      span.textContent = slot.displayChar === ' ' ? '\u00A0' : slot.displayChar;
      span.setAttribute('aria-hidden', 'true');
      els.slotsRow.appendChild(span);
      continue;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'slot';
    btn.textContent = slot.filledChar || '';

    if (outcome === 'win') {
      btn.classList.add('slot-win');
      btn.disabled = true;
    } else if (outcome === 'loss') {
      btn.classList.add('slot-loss');
      btn.disabled = true;
    } else if (slot.tileIndex !== null) {
      btn.classList.add('slot-filled');
      btn.setAttribute('aria-label', `Remove letter ${slot.filledChar}`);
      btn.addEventListener('click', () => onSlotTap(slot.index));
    } else {
      btn.disabled = true;
      btn.setAttribute('aria-label', 'Empty letter slot');
    }

    els.slotsRow.appendChild(btn);
  }
}

/**
 * Renders the shuffled letter tiles. Used tiles stay in place dimmed so
 * remaining tiles don't jump under the player's thumb.
 *
 * @param {Array<{ index: number, letter: string, used: boolean }>} tiles
 * @param {boolean} roundFinished
 * @param {(tileIndex: number) => void} onTileTap
 */
export function renderTiles(tiles, roundFinished, onTileTap) {
  els.tilesArea.innerHTML = '';

  for (const tile of tiles) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tile';
    btn.textContent = tile.letter;

    if (tile.used || roundFinished) {
      btn.classList.add('tile-used');
      btn.disabled = true;
    } else {
      btn.addEventListener('click', () => onTileTap(tile.index));
    }

    els.tilesArea.appendChild(btn);
  }
}

/**
 * Shows the post-answer reveal card with the answer, translation, explanation,
 * Next button, and Report button.
 *
 * @param {{ word: string, ru: string, explanation: string }} wordEntry
 * @param {boolean} won
 * @param {boolean} alreadyReported
 */
export function showRevealCard(wordEntry, won, alreadyReported) {
  els.controlsRow.hidden = true;
  els.tilesArea.hidden = true;

  els.revealCard.hidden = false;
  els.revealCard.classList.toggle('is-win', won);
  els.revealCard.classList.toggle('is-loss', !won);

  els.revealBanner.textContent = won ? 'Correct!' : 'Incorrect';
  els.revealWord.textContent = wordEntry.word;
  els.revealRu.textContent = wordEntry.ru || '';
  els.revealExplanation.textContent = wordEntry.explanation || '';

  setReportButtonState(alreadyReported);
}

/**
 * Updates the "Report wrong word" button appearance after reporting.
 * @param {boolean} reported
 */
export function setReportButtonState(reported) {
  els.btnReport.disabled = reported;
  els.btnReport.textContent = reported ? 'Reported ✓' : 'Report wrong word';
}

/**
 * Hides the reveal card and restores the Clear button and letter tiles for the next round.
 */
export function hideRevealCard() {
  els.revealCard.hidden = true;
  els.revealCard.classList.remove('is-win', 'is-loss');
  els.controlsRow.hidden = false;
  els.tilesArea.hidden = false;
}

/**
 * Populates the Stats screen with summary metrics, 12-week calendar, and hardest words.
 *
 * @param {{
 *   summary: { accuracy: number|null, totalAttempts: number, totalCorrect: number, wordsSeen: number, totalWords: number, currentStreak: number, bestStreak: number },
 *   gridCells: Array<{ date: string, played: boolean, future: boolean, isToday: boolean }>,
 *   hardestWords: Array<{ word: string, pos: string, seen: number, wrong: number, wrongRate: number }>
 * }} data
 */
export function renderStatsScreen({ summary, gridCells, hardestWords }) {
  els.statAccuracy.textContent = summary.accuracy === null ? '—' : `${summary.accuracy}%`;
  els.statAccuracySub.textContent = `${summary.totalCorrect} / ${summary.totalAttempts} attempts`;

  els.statSeen.textContent = `${summary.wordsSeen} / ${summary.totalWords}`;
  const seenPct =
    summary.totalWords > 0 ? Math.round((summary.wordsSeen / summary.totalWords) * 100) : 0;
  els.statSeenSub.textContent = `${seenPct}% of list`;

  els.statCurrentStreak.textContent = String(summary.currentStreak);
  els.statBestStreak.textContent = String(summary.bestStreak);

  // 12-week calendar grid (grid-auto-flow: column fills Mon->Sun per column)
  els.activityGrid.innerHTML = '';
  let playedInWindow = 0;
  for (const cell of gridCells) {
    if (cell.played && !cell.future) {
      playedInWindow += 1;
    }
    const div = document.createElement('div');
    div.className = 'day-cell';
    if (cell.played) div.classList.add('is-played');
    if (cell.isToday) div.classList.add('is-today');
    if (cell.future) div.classList.add('is-future');
    div.title = `${cell.date}${cell.played ? ' — played' : ''}`;
    els.activityGrid.appendChild(div);
  }
  els.activityCount.textContent = `${playedInWindow} ${playedInWindow === 1 ? 'day' : 'days'} played`;

  // Hardest words list
  els.hardestList.innerHTML = '';
  if (hardestWords.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'muted';
    empty.textContent = 'No missed words with 2+ attempts yet.';
    els.hardestList.appendChild(empty);
    return;
  }

  for (const item of hardestWords) {
    const li = document.createElement('li');
    li.className = 'hardest-item';

    const left = document.createElement('div');
    left.className = 'hardest-word-wrap';

    const wordSpan = document.createElement('span');
    wordSpan.className = 'hardest-word';
    wordSpan.textContent = item.word;

    const posSpan = document.createElement('span');
    posSpan.className = 'hardest-pos';
    posSpan.textContent = item.pos;

    left.appendChild(wordSpan);
    if (item.pos) {
      left.appendChild(posSpan);
    }

    const rateSpan = document.createElement('span');
    rateSpan.className = 'hardest-rate';
    const pct = Math.round(item.wrongRate * 100);
    rateSpan.textContent = `${pct}% (${item.wrong}/${item.seen})`;

    li.appendChild(left);
    li.appendChild(rateSpan);
    els.hardestList.appendChild(li);
  }
}

/**
 * Enables/disables the Web Share button based on browser support.
 * @param {boolean} supported
 */
export function setShareAvailability(supported) {
  els.btnShare.hidden = !supported;
  els.shareHint.hidden = supported;
  if (!supported) {
    els.shareHint.textContent = 'Web Share is unavailable in this browser — use Export instead.';
  }
}

/**
 * Displays the import confirmation panel with a summary of the parsed backup.
 * @param {string} summaryText
 */
export function showImportConfirm(summaryText) {
  els.importSummary.textContent = summaryText;
  els.importConfirmCard.hidden = false;
}

/**
 * Hides the import confirmation panel.
 */
export function hideImportConfirm() {
  els.importConfirmCard.hidden = true;
  els.importSummary.textContent = '';
}

/**
 * Shows a feedback message on the Backup screen.
 * @param {string} text
 * @param {'info'|'success'|'error'} [type='info']
 */
export function showBackupMessage(text, type = 'info') {
  els.backupMessage.textContent = text;
  els.backupMessage.hidden = false;
  els.backupMessage.classList.toggle('is-success', type === 'success');
  els.backupMessage.classList.toggle('is-error', type === 'error');
}

/**
 * Hides the Backup screen feedback message.
 */
export function hideBackupMessage() {
  els.backupMessage.hidden = true;
  els.backupMessage.classList.remove('is-success', 'is-error');
}

/**
 * Updates the auto-backup status label and Restore Auto-Backup button visibility.
 * @param {{ savedAt: string|null, totalAnswers: number|null }|null} meta
 */
export function setAutoBackupStatus(meta) {
  if (!meta) {
    els.btnRestoreAuto.hidden = true;
    els.autobackupStatus.textContent = 'Auto-backup runs every 10 answers.';
    return;
  }

  els.btnRestoreAuto.hidden = false;
  const when = meta.savedAt ? new Date(meta.savedAt).toLocaleString() : 'saved';
  const countPart =
    typeof meta.totalAnswers === 'number' ? ` (${meta.totalAnswers} answers)` : '';
  els.autobackupStatus.textContent = `Last auto-backup: ${when}${countPart}.`;
}

/**
 * Updates the Start screen's "Learn Words" button subtitle with resume info.
 * @param {string|null} resumeWord
 * @param {number} studiedCount
 * @param {number} totalCount
 */
export function setLearnResumeMeta(resumeWord, studiedCount, totalCount) {
  if (!totalCount) {
    els.learnResumeMeta.textContent = 'Loading...';
    return;
  }
  if (resumeWord) {
    els.learnResumeMeta.textContent = `Continue: ${resumeWord} (${studiedCount}/${totalCount})`;
  } else {
    els.learnResumeMeta.textContent = `Start (${totalCount} words)`;
  }
}

/**
 * Updates the Learn header counter, List/Card toggle, and active filter pill.
 * @param {number} studiedCount
 * @param {number} totalCount
 * @param {boolean} isListMode
 * @param {string} activeFilter
 */
export function setLearnHeader(studiedCount, totalCount, isListMode, activeFilter) {
  els.learnProgressPill.textContent = `${studiedCount} / ${totalCount} studied`;
  els.btnLearnModeToggle.textContent = isListMode ? 'Card' : 'List';
  els.learnCardView.hidden = isListMode;
  els.learnListView.hidden = !isListMode;

  for (const pill of els.learnFilters.querySelectorAll('.filter-pill')) {
    pill.classList.toggle('is-active', pill.dataset.filter === activeFilter);
  }
}

/**
 * Renders the current word's Study Card in Learn mode.
 * @param {{
 *   wordEntry: object|null,
 *   position: number,
 *   totalInFilter: number,
 *   isStudied: boolean,
 *   hideTranslation: boolean,
 *   examplePartsList: Array<Array<{ text: string, match: boolean }>>,
 *   canSpeak: boolean
 * }} params
 */
export function renderLearnCard({
  wordEntry,
  position,
  totalInFilter,
  isStudied,
  hideTranslation,
  examplePartsList,
  canSpeak,
}) {
  if (!wordEntry) {
    els.learnEmptyCard.hidden = false;
    els.learnStudyCard.hidden = true;
    els.learnNavRow.hidden = true;
    return;
  }

  els.learnEmptyCard.hidden = true;
  els.learnStudyCard.hidden = false;
  els.learnNavRow.hidden = false;

  els.learnPos.textContent = wordEntry.pos || '';
  els.learnLevel.textContent = wordEntry.level || '';
  els.learnLevel.hidden = !wordEntry.level;
  els.learnPosition.textContent = `${position + 1} / ${totalInFilter}`;

  els.btnLearnSpeak.hidden = !canSpeak;
  els.btnLearnStudied.textContent = isStudied ? 'Studied ✓' : 'Mark studied';
  els.btnLearnStudied.classList.toggle('btn-studied-active', isStudied);

  els.learnWord.textContent = wordEntry.word;

  if (hideTranslation) {
    els.learnRu.textContent = 'Translation hidden — tap Show';
    els.learnRu.classList.add('learn-ru-hidden');
    els.btnLearnToggleRu.textContent = 'Show';
  } else {
    els.learnRu.textContent = wordEntry.ru || '';
    els.learnRu.classList.remove('learn-ru-hidden');
    els.btnLearnToggleRu.textContent = 'Hide';
  }

  els.learnDefinition.textContent = wordEntry.definition || '';
  els.learnExplanation.textContent = wordEntry.explanation || '';

  els.learnExamples.innerHTML = '';
  for (const parts of examplePartsList) {
    const li = document.createElement('li');
    for (const part of parts) {
      if (part.match) {
        const mark = document.createElement('mark');
        mark.className = 'word-highlight';
        mark.textContent = part.text;
        li.appendChild(mark);
      } else {
        li.appendChild(document.createTextNode(part.text));
      }
    }
    els.learnExamples.appendChild(li);
  }

  els.btnLearnPrev.disabled = totalInFilter <= 1;
  els.btnLearnNext.disabled = totalInFilter <= 1;
}

/**
 * Renders the searchable/filterable Browse List in Learn mode.
 * Caps visible rows to keep mobile scrolling fast.
 *
 * @param {Array<{ id: string, word: string, pos: string, level: string, ru: string }>} words
 * @param {{ currentWordId: string|null, learnedSet: Set<string>, onSelectWord: (wordId: string) => void }} options
 */
export function renderLearnList(words, { currentWordId, learnedSet, onSelectWord }) {
  const MAX_ROWS = 120;
  const slice = words.slice(0, MAX_ROWS);

  if (words.length > MAX_ROWS) {
    els.learnListCount.textContent = `Showing first ${MAX_ROWS} of ${words.length} matching words — type to narrow down.`;
  } else {
    els.learnListCount.textContent = `${words.length} ${words.length === 1 ? 'word' : 'words'}`;
  }

  els.learnList.innerHTML = '';
  for (const entry of slice) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'learn-list-item';
    if (entry.id === currentWordId) {
      btn.classList.add('is-current');
    }

    const main = document.createElement('div');
    main.className = 'learn-list-main';

    const wordSpan = document.createElement('span');
    wordSpan.className = 'learn-list-word';
    wordSpan.textContent = entry.word;

    const ruSpan = document.createElement('span');
    ruSpan.className = 'learn-list-ru';
    ruSpan.textContent = entry.ru || entry.definition || '';

    main.appendChild(wordSpan);
    main.appendChild(ruSpan);

    const badges = document.createElement('div');
    badges.className = 'learn-list-badges';

    if (learnedSet.has(entry.id)) {
      const check = document.createElement('span');
      check.className = 'studied-dot';
      check.textContent = '✓';
      check.title = 'Studied';
      badges.appendChild(check);
    }

    if (entry.level) {
      const lvl = document.createElement('span');
      lvl.className = 'badge badge-muted';
      lvl.textContent = entry.level;
      badges.appendChild(lvl);
    }

    btn.appendChild(main);
    btn.appendChild(badges);
    btn.addEventListener('click', () => onSelectWord(entry.id));

    li.appendChild(btn);
    els.learnList.appendChild(li);
  }
}
