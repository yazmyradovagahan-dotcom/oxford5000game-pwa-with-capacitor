/**
 * Pure game logic for the Oxford 5000 spelling game.
 * No DOM access and no storage access, so every function is easy to unit test.
 */

// Characters that stay visible in the answer slots instead of becoming letter tiles.
const FIXED_CHAR_REGEX = /[\s\-'.]/;

// Default weight for words that the player has never seen yet.
export const UNSEEN_WEIGHT = 1.5;
export const MIN_WEIGHT = 0.2;
export const MAX_WEIGHT = 8;

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz';

/**
 * Returns true if a character should be shown as a fixed separator
 * (space, hyphen, apostrophe, or dot) rather than a tappable tile.
 * @param {string} ch
 * @returns {boolean}
 */
export function isFixedChar(ch) {
  return FIXED_CHAR_REGEX.test(ch);
}

/**
 * Breaks a word into slot descriptors for the answer row.
 * Non-fixed letters are normalized to lowercase for matching against tiles.
 * @param {string} word
 * @returns {Array<{ char: string, displayChar: string, fixed: boolean }>}
 */
export function getSlots(word) {
  return [...String(word)].map((ch) => {
    const fixed = isFixedChar(ch);
    return {
      char: fixed ? ch : ch.toLowerCase(),
      displayChar: ch,
      fixed,
    };
  });
}

/**
 * Builds the shuffled array of letter tiles for a word:
 * all non-fixed letters (lowercased) plus `extraCount` random lowercase a-z distractors.
 * Spaces, hyphens, apostrophes, and dots are excluded because they are fixed slots.
 *
 * @param {string} word
 * @param {number} [extraCount=0]
 * @param {() => number} [rng=Math.random] Optional random generator for testing
 * @returns {string[]}
 */
export function makeTiles(word, extraCount = 0, rng = Math.random) {
  const letters = getSlots(word)
    .filter((slot) => !slot.fixed)
    .map((slot) => slot.char);

  const extras = Math.max(0, Math.floor(extraCount || 0));
  for (let i = 0; i < extras; i++) {
    const randomIndex = Math.floor(rng() * ALPHABET.length);
    letters.push(ALPHABET[randomIndex]);
  }

  // Fisher-Yates shuffle so every permutation is equally likely.
  for (let i = letters.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [letters[i], letters[j]] = [letters[j], letters[i]];
  }

  return letters;
}

/**
 * Escapes special RegExp characters in a literal string.
 * @param {string} text
 * @returns {string}
 */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replaces whole-word occurrences of `word` (case-insensitive) with "_____"
 * inside an example sentence. Uses Unicode letter/number boundaries so words
 * with accents, hyphens, apostrophes, or dots match properly without matching
 * inside longer words.
 *
 * @param {string} example
 * @param {string} word
 * @returns {string}
 */
export function blankWord(example, word) {
  if (!example || !word) {
    return example || '';
  }

  const escaped = escapeRegExp(word);
  // Lookbehind/lookahead ensure the match is not immediately adjacent to
  // another letter, digit, or underscore (handles accents like "résumé" too).
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'giu');
  return example.replace(pattern, '_____');
}

/**
 * Splits an example sentence into plain and matched-word segments so the UI
 * can highlight whole-word occurrences safely without innerHTML.
 *
 * @param {string} example
 * @param {string} word
 * @returns {Array<{ text: string, match: boolean }>}
 */
export function splitHighlightParts(example, word) {
  if (!example) return [];
  if (!word) return [{ text: example, match: false }];

  const escaped = escapeRegExp(word);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'giu');
  const parts = [];
  let lastIndex = 0;

  for (const m of example.matchAll(pattern)) {
    const start = m.index ?? 0;
    if (start > lastIndex) {
      parts.push({ text: example.slice(lastIndex, start), match: false });
    }
    parts.push({ text: m[0], match: true });
    lastIndex = start + m[0].length;
  }

  if (lastIndex < example.length) {
    parts.push({ text: example.slice(lastIndex), match: false });
  }

  return parts.length > 0 ? parts : [{ text: example, match: false }];
}

/**
 * Reads a word's current weight from a Map or plain-object progress lookup.
 * @param {Map<string, object>|Record<string, object>|null|undefined} progress
 * @param {string} id
 * @returns {number}
 */
function getWordWeight(progress, id) {
  if (!progress) {
    return UNSEEN_WEIGHT;
  }

  const record = progress instanceof Map ? progress.get(id) : progress[id];
  if (!record || record.seen === 0) {
    return UNSEEN_WEIGHT;
  }

  if (typeof record.weight !== 'number' || !Number.isFinite(record.weight)) {
    return UNSEEN_WEIGHT;
  }

  return Math.max(0, record.weight);
}

/**
 * Picks the next word using weighted random selection.
 * - Unseen words get weight 1.5; seen words use their stored weight.
 * - Never returns a word in the last 5 `recentIds` (and never twice in a row),
 *   unless the word list itself has 5 or fewer items, in which case it still
 *   avoids repeating the immediately previous word when possible.
 *
 * @param {Array<{ id: string }>} words
 * @param {Map<string, object>|Record<string, object>|null|undefined} [progress]
 * @param {string[]} [recentIds=[]] Chronological list of recently played word IDs
 * @param {() => number} [rng=Math.random] Optional random generator for testing
 * @returns {object|null}
 */
export function pickNext(words, progress = null, recentIds = [], rng = Math.random) {
  if (!Array.isArray(words) || words.length === 0) {
    return null;
  }

  const recentWindow = Array.isArray(recentIds) ? recentIds.slice(-5) : [];
  const excluded = new Set(recentWindow);

  let candidates = words.filter((w) => !excluded.has(w.id));

  // Graceful fallback only if the entire word list is smaller than the 5-word window.
  if (candidates.length === 0) {
    const lastId = recentWindow[recentWindow.length - 1];
    candidates = words.filter((w) => w.id !== lastId);
    if (candidates.length === 0) {
      candidates = words;
    }
  }

  let totalWeight = 0;
  const weights = candidates.map((w) => {
    const weight = getWordWeight(progress, w.id);
    totalWeight += weight;
    return weight;
  });

  if (totalWeight <= 0) {
    return candidates[Math.floor(rng() * candidates.length)];
  }

  let roll = rng() * totalWeight;
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i];
    if (roll < 0) {
      return candidates[i];
    }
  }

  // Fallback for floating-point edge cases when roll === 0 or tiny remainder.
  return candidates[candidates.length - 1];
}

/**
 * Updates a word's selection weight after an attempt.
 * - Correct: weight * 0.7, floored at 0.2
 * - Wrong: weight * 2, capped at 8
 *
 * @param {number} weight
 * @param {boolean} correct
 * @returns {number}
 */
export function updateWeight(weight, correct) {
  const current =
    typeof weight === 'number' && Number.isFinite(weight) && weight > 0
      ? weight
      : UNSEEN_WEIGHT;

  if (correct) {
    return Math.max(MIN_WEIGHT, current * 0.7);
  }
  return Math.min(MAX_WEIGHT, current * 2);
}

/**
 * Computes summary numbers for the Stats screen.
 * @param {Array<{ id: string }>} words
 * @param {Record<string, { seen: number }>|Map<string, { seen: number }>} progressMap
 * @param {{ totals?: { seen?: number, correct?: number, wrong?: number }, currentStreak?: number, bestStreak?: number }} stats
 * @returns {{ accuracy: number|null, totalAttempts: number, totalCorrect: number, wordsSeen: number, totalWords: number, currentStreak: number, bestStreak: number }}
 */
export function computeStatsSummary(words, progressMap, stats) {
  const totalWords = Array.isArray(words) ? words.length : 0;
  const totals = stats?.totals || {};
  const totalAttempts = Number(totals.seen) || 0;
  const totalCorrect = Number(totals.correct) || 0;

  let wordsSeen = 0;
  const entries =
    progressMap instanceof Map
      ? progressMap.values()
      : Object.values(progressMap || {});
  for (const record of entries) {
    if (record && record.seen > 0) {
      wordsSeen += 1;
    }
  }

  return {
    accuracy: totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : null,
    totalAttempts,
    totalCorrect,
    wordsSeen,
    totalWords,
    currentStreak: Number(stats?.currentStreak) || 0,
    bestStreak: Number(stats?.bestStreak) || 0,
  };
}

/**
 * Returns the hardest words ranked by wrong rate (`wrong / seen`),
 * requiring at least `minAttempts` attempts and at least 1 mistake.
 *
 * @param {Array<{ id: string, word: string, pos?: string }>} words
 * @param {Record<string, { id: string, seen: number, wrong: number }>|Map<string, object>} progressMap
 * @param {number} [limit=10]
 * @param {number} [minAttempts=2]
 * @returns {Array<{ id: string, word: string, pos: string, seen: number, wrong: number, wrongRate: number }>}
 */
export function getHardestWords(words, progressMap, limit = 10, minAttempts = 2) {
  if (!Array.isArray(words) || !progressMap) {
    return [];
  }

  const wordById = new Map(words.map((w) => [w.id, w]));
  const entries =
    progressMap instanceof Map
      ? progressMap.values()
      : Object.values(progressMap);

  const ranked = [];
  for (const record of entries) {
    if (!record || record.seen < minAttempts || record.wrong <= 0) {
      continue;
    }
    const wordEntry = wordById.get(record.id);
    if (!wordEntry) {
      continue;
    }
    ranked.push({
      id: record.id,
      word: wordEntry.word,
      pos: wordEntry.pos || '',
      seen: record.seen,
      wrong: record.wrong,
      wrongRate: record.wrong / record.seen,
    });
  }

  ranked.sort((a, b) => {
    if (b.wrongRate !== a.wrongRate) return b.wrongRate - a.wrongRate;
    if (b.wrong !== a.wrong) return b.wrong - a.wrong;
    if (b.seen !== a.seen) return b.seen - a.seen;
    return a.word.localeCompare(b.word);
  });

  return ranked.slice(0, limit);
}

/**
 * Formats a local Date object as YYYY-MM-DD.
 * @param {Date} date
 * @returns {string}
 */
function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Builds a Monday-aligned calendar grid covering the last `weeks` weeks
 * ending on the week containing `todayDateStr` (YYYY-MM-DD).
 *
 * @param {string[]} playedDays
 * @param {string} todayDateStr
 * @param {number} [weeks=12]
 * @returns {Array<{ date: string, played: boolean, future: boolean, isToday: boolean }>}
 */
export function buildActivityGrid(playedDays, todayDateStr, weeks = 12) {
  const playedSet = new Set(Array.isArray(playedDays) ? playedDays : []);
  const [y, m, d] = String(todayDateStr).split('-').map(Number);
  const today = new Date(y, m - 1, d);

  // Convert JS Sunday=0..Saturday=6 into Monday=0..Sunday=6.
  const dayOfWeek = (today.getDay() + 6) % 7;
  const currentWeekMonday = new Date(y, m - 1, d - dayOfWeek);
  const gridStart = new Date(
    currentWeekMonday.getFullYear(),
    currentWeekMonday.getMonth(),
    currentWeekMonday.getDate() - (weeks - 1) * 7
  );

  const cells = [];
  const totalDays = weeks * 7;
  for (let i = 0; i < totalDays; i++) {
    const cellDate = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + i
    );
    const dateStr = formatLocalDate(cellDate);
    cells.push({
      date: dateStr,
      played: playedSet.has(dateStr),
      future: dateStr > todayDateStr,
      isToday: dateStr === todayDateStr,
    });
  }

  return cells;
}

/**
 * Validates a parsed backup JSON payload before importing it into IndexedDB.
 * Returns `{ ok: true, data }` or `{ ok: false, error }`.
 *
 * @param {unknown} payload
 * @returns {{ ok: true, data: { version: number, exportedAt?: string, progress: object[], stats: object, reports: object[] } } | { ok: false, error: string }}
 */
export function validateBackupData(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Backup file must contain a JSON object.' };
  }

  if (payload.version !== 1) {
    return {
      ok: false,
      error: `Unsupported backup version (${String(payload.version)}). Expected version 1.`,
    };
  }

  if (!Array.isArray(payload.progress)) {
    return { ok: false, error: 'Backup is missing a valid "progress" list.' };
  }

  for (const item of payload.progress) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      !item.id ||
      typeof item.seen !== 'number' ||
      item.seen < 0 ||
      typeof item.correct !== 'number' ||
      item.correct < 0 ||
      typeof item.wrong !== 'number' ||
      item.wrong < 0 ||
      typeof item.weight !== 'number' ||
      !Number.isFinite(item.weight) ||
      item.weight <= 0
    ) {
      return { ok: false, error: 'Backup contains an invalid progress entry.' };
    }
  }

  const stats = payload.stats;
  if (
    !stats ||
    typeof stats !== 'object' ||
    Array.isArray(stats) ||
    !stats.totals ||
    typeof stats.totals.seen !== 'number' ||
    typeof stats.totals.correct !== 'number' ||
    typeof stats.totals.wrong !== 'number' ||
    typeof stats.currentStreak !== 'number' ||
    typeof stats.bestStreak !== 'number' ||
    !Array.isArray(stats.playedDays)
  ) {
    return { ok: false, error: 'Backup is missing valid "stats" data.' };
  }

  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  for (const day of stats.playedDays) {
    if (typeof day !== 'string' || !datePattern.test(day)) {
      return { ok: false, error: 'Backup contains an invalid date in playedDays.' };
    }
  }

  if (!Array.isArray(payload.reports)) {
    return { ok: false, error: 'Backup is missing a valid "reports" list.' };
  }

  for (const report of payload.reports) {
    if (!report || typeof report !== 'object' || typeof report.id !== 'string' || !report.id) {
      return { ok: false, error: 'Backup contains an invalid report entry.' };
    }
  }

  // Optional `learn` section (preserved in backups, backwards-compatible with older v1 files)
  if (payload.learn !== undefined) {
    const learn = payload.learn;
    if (
      !learn ||
      typeof learn !== 'object' ||
      Array.isArray(learn) ||
      (learn.currentWordId !== null && typeof learn.currentWordId !== 'string') ||
      typeof learn.filter !== 'string' ||
      !Array.isArray(learn.learnedIds) ||
      learn.learnedIds.some((id) => typeof id !== 'string')
    ) {
      return { ok: false, error: 'Backup contains invalid "learn" progress data.' };
    }
  }

  return { ok: true, data: payload };
}

/**
 * Filters and optionally searches words for Learn mode.
 *
 * @param {Array<{ id: string, word: string, level?: string, definition?: string, ru?: string }>} words
 * @param {Record<string, { seen?: number, wrong?: number }>|Map<string, object>} progressMap
 * @param {Set<string>|string[]} learnedIds
 * @param {{ filter?: string, query?: string }} [options]
 * @returns {Array<object>}
 */
export function filterLearnWords(words, progressMap, learnedIds, { filter = 'all', query = '' } = {}) {
  if (!Array.isArray(words)) return [];

  const learnedSet = learnedIds instanceof Set ? learnedIds : new Set(learnedIds || []);
  const getProgressRec = (id) => {
    if (!progressMap) return null;
    return progressMap instanceof Map ? progressMap.get(id) : progressMap[id];
  };

  let list = words;

  if (filter === 'unstudied') {
    list = list.filter((w) => !learnedSet.has(w.id));
  } else if (filter === 'studied') {
    list = list.filter((w) => learnedSet.has(w.id));
  } else if (filter === 'hard') {
    list = list
      .filter((w) => {
        const rec = getProgressRec(w.id);
        return rec && rec.wrong > 0;
      })
      .sort((a, b) => {
        const ra = getProgressRec(a.id);
        const rb = getProgressRec(b.id);
        const rateA = ra.wrong / Math.max(1, ra.seen);
        const rateB = rb.wrong / Math.max(1, rb.seen);
        if (rateB !== rateA) return rateB - rateA;
        return rb.wrong - ra.wrong;
      });
  } else if (filter === 'B2' || filter === 'C1') {
    list = list.filter((w) => w.level === filter);
  }

  const q = String(query || '').trim().toLowerCase();
  if (q) {
    list = list.filter(
      (w) =>
        w.word.toLowerCase().includes(q) ||
        String(w.ru || '').toLowerCase().includes(q) ||
        String(w.definition || '').toLowerCase().includes(q)
    );
  }

  return list;
}
