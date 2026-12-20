import test from 'node:test';
import assert from 'node:assert/strict';

import {
  makeTiles,
  blankWord,
  pickNext,
  updateWeight,
  getSlots,
  isFixedChar,
  computeStatsSummary,
  getHardestWords,
  buildActivityGrid,
  validateBackupData,
  splitHighlightParts,
  filterLearnWords,
  UNSEEN_WEIGHT,
  MIN_WEIGHT,
  MAX_WEIGHT,
} from '../www/js/engine.js';

import {
  getAllProgress,
  getProgress,
  saveProgress,
  getStats,
  saveStats,
  addReport,
  getAllReports,
  getLearnState,
  saveLearnState,
  isStorageAvailable,
} from '../www/js/db.js';

// Simple deterministic PRNG (LCG) for repeatable shuffle/weighted-choice tests.
function createSeededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

// --- makeTiles & slot layout ---

test('makeTiles returns exact letter count plus distractors, all lowercase', () => {
  const tiles = makeTiles('abolish', 5, createSeededRng(1));
  assert.equal(tiles.length, 7 + 5);
  for (const t of tiles) {
    assert.match(t, /^[a-z]$/);
  }

  // Verify every letter of "abolish" is present with the right multiplicity.
  const remaining = [...tiles];
  for (const ch of 'abolish') {
    const idx = remaining.indexOf(ch);
    assert.notEqual(idx, -1, `Expected tile "${ch}" to be present`);
    remaining.splice(idx, 1);
  }
  assert.equal(remaining.length, 5);
});

test('makeTiles excludes spaces, hyphens, apostrophes, and dots', () => {
  const cases = [
    { word: 'ice cream', expectedLetters: 'icecream' },
    { word: 'follow-up', expectedLetters: 'followup' },
    { word: "don't", expectedLetters: 'dont' },
    { word: 'U.S.', expectedLetters: 'us' },
    { word: "o'clock a-b.", expectedLetters: 'oclockab' },
  ];

  for (const { word, expectedLetters } of cases) {
    const tiles = makeTiles(word, 0, createSeededRng(7));
    assert.equal(tiles.length, expectedLetters.length, `Length mismatch for "${word}"`);
    assert.deepEqual([...tiles].sort(), [...expectedLetters].sort());
    for (const fixed of [' ', '-', "'", '.']) {
      assert.equal(tiles.includes(fixed), false, `Tile should not include "${fixed}"`);
    }
  }
});

test('makeTiles handles uppercase words like ID and accented words like résumé', () => {
  const idTiles = makeTiles('ID', 3, createSeededRng(3));
  assert.equal(idTiles.length, 5);
  assert.ok(idTiles.includes('i'));
  assert.ok(idTiles.includes('d'));
  for (const t of idTiles) {
    assert.equal(t, t.toLowerCase());
  }

  const resumeTiles = makeTiles('résumé', 0, createSeededRng(4));
  assert.deepEqual([...resumeTiles].sort(), [...'résumé'].sort());
});

test('makeTiles handles one-letter words', () => {
  assert.deepEqual(makeTiles('a', 0), ['a']);
  const withExtras = makeTiles('a', 4, createSeededRng(2));
  assert.equal(withExtras.length, 5);
  assert.ok(withExtras.includes('a'));
});

test('getSlots and isFixedChar identify fixed separators properly', () => {
  assert.equal(isFixedChar(' '), true);
  assert.equal(isFixedChar('-'), true);
  assert.equal(isFixedChar("'"), true);
  assert.equal(isFixedChar('.'), true);
  assert.equal(isFixedChar('a'), false);
  assert.equal(isFixedChar('é'), false);

  const slots = getSlots("don't");
  assert.deepEqual(
    slots.map((s) => s.fixed),
    [false, false, false, true, false]
  );
});

// --- blankWord ---

test('blankWord replaces whole word case-insensitively', () => {
  assert.equal(
    blankWord('Abolish old rules, abolish bad laws, ABOLISH them!', 'abolish'),
    '_____ old rules, _____ bad laws, _____ them!'
  );
});

test('blankWord does not replace words appearing inside other words', () => {
  assert.equal(
    blankWord('The catalog has a cat on a caterpillar.', 'cat'),
    'The catalog has a _____ on a caterpillar.'
  );
  assert.equal(
    blankWord('The smart artist made art.', 'art'),
    'The smart artist made _____.'
  );
});

test('blankWord handles one-letter words without corrupting other words', () => {
  assert.equal(
    blankWord('I saw a cat and an apple, a a.', 'a'),
    'I saw _____ cat and an apple, _____ _____.'
  );
  assert.equal(
    blankWord('I think I can do it.', 'I'),
    '_____ think _____ can do it.'
  );
});

test('blankWord handles words with hyphens, apostrophes, spaces, dots, and accents', () => {
  assert.equal(
    blankWord('Send a follow-up email, not follow-ups.', 'follow-up'),
    'Send a _____ email, not follow-ups.'
  );
  assert.equal(
    blankWord("I don't know if I can.", "don't"),
    'I _____ know if I can.'
  );
  assert.equal(
    blankWord('I love ice cream, not nice cream.', 'ice cream'),
    'I love _____, not nice cream.'
  );
  assert.equal(
    blankWord('The U.S. economy grew.', 'U.S.'),
    'The _____ economy grew.'
  );
  assert.equal(
    blankWord('Update your résumé before applying.', 'résumé'),
    'Update your _____ before applying.'
  );
  assert.equal(
    blankWord('The resort offers an all-inclusive weekly price.', 'inclusive'),
    'The resort offers an all-_____ weekly price.'
  );
});

// --- updateWeight ---

test('updateWeight doubles on wrong (capped at 8) and scales by 0.7 on correct (floored at 0.2)', () => {
  assert.equal(updateWeight(1.5, false), 3);
  assert.equal(updateWeight(3, false), 6);
  assert.equal(updateWeight(5, false), MAX_WEIGHT);
  assert.equal(updateWeight(8, false), MAX_WEIGHT);

  assert.ok(Math.abs(updateWeight(1.5, true) - 1.05) < 1e-12);
  assert.ok(Math.abs(updateWeight(4, true) - 2.8) < 1e-12);
  assert.equal(updateWeight(0.25, true), MIN_WEIGHT);
  assert.equal(updateWeight(0.2, true), MIN_WEIGHT);

  // Undefined/invalid weight falls back to UNSEEN_WEIGHT (1.5) before scaling.
  assert.equal(updateWeight(undefined, false), UNSEEN_WEIGHT * 2);
});

// --- pickNext ---

test('pickNext never returns any word in the last 5 recentIds', () => {
  const words = Array.from({ length: 10 }, (_, i) => ({ id: `w${i}` }));
  const recentIds = ['w0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6']; // last 5: w2..w6
  const last5 = new Set(['w2', 'w3', 'w4', 'w5', 'w6']);
  const rng = createSeededRng(99);

  for (let i = 0; i < 200; i++) {
    const picked = pickNext(words, {}, recentIds, rng);
    assert.ok(picked !== null);
    assert.equal(last5.has(picked.id), false, `Picked recent word ${picked.id}`);
  }
});

test('pickNext never returns the same word twice in a row even on small lists', () => {
  const twoWords = [{ id: 'a' }, { id: 'b' }];
  const recentIds = ['a', 'b', 'a', 'b', 'a']; // last word is 'a'
  const rng = createSeededRng(10);

  for (let i = 0; i < 30; i++) {
    const picked = pickNext(twoWords, {}, recentIds, rng);
    assert.equal(picked.id, 'b');
  }

  assert.equal(pickNext([{ id: 'only' }], {}, ['only']).id, 'only');
  assert.equal(pickNext([], {}, []), null);
});

test('pickNext uses unseen weight 1.5 and stored weights for selection', () => {
  const words = [{ id: 'low' }, { id: 'unseen' }, { id: 'high' }];
  const progress = {
    low: { id: 'low', seen: 3, weight: 0.2 },
    high: { id: 'high', seen: 3, weight: 8.0 },
  };
  // Total weight = 0.2 + 1.5 + 8.0 = 9.7
  const counts = { low: 0, unseen: 0, high: 0 };
  const rng = createSeededRng(12345);

  for (let i = 0; i < 2000; i++) {
    const picked = pickNext(words, progress, [], rng);
    counts[picked.id]++;
  }

  assert.ok(counts.high > counts.unseen, `Expected high (${counts.high}) > unseen (${counts.unseen})`);
  assert.ok(counts.unseen > counts.low, `Expected unseen (${counts.unseen}) > low (${counts.low})`);

  // Also works with a Map for progress.
  const mapProgress = new Map(Object.entries(progress));
  const pickedFromMap = pickNext(words, mapProgress, ['low'], () => 0.99);
  assert.equal(pickedFromMap.id, 'high');
});

// --- db.js graceful error handling ---

test('db.js operates without throwing when IndexedDB is unavailable', async () => {
  assert.equal(await isStorageAvailable(), false);

  const savedProg = await saveProgress({
    id: 'test_word',
    seen: 1,
    correct: 1,
    wrong: 0,
    weight: 1.05,
    lastSeen: '2026-12-18',
  });
  assert.equal(savedProg, false); // false means fell back to memory without crashing

  const fetched = await getProgress('test_word');
  assert.equal(fetched.weight, 1.05);

  const all = await getAllProgress();
  assert.equal(all.test_word.seen, 1);

  const stats = await getStats();
  assert.equal(stats.currentStreak, 0);
  await saveStats({ ...stats, currentStreak: 3, bestStreak: 3, playedDays: ['2026-12-18'] });
  const updatedStats = await getStats();
  assert.equal(updatedStats.currentStreak, 3);

  await addReport('test_word', 'typo in example');
  const reports = await getAllReports();
  assert.equal(reports.length, 1);
  assert.equal(reports[0].id, 'test_word');
});

// --- Stage C pure helpers ---

test('computeStatsSummary calculates accuracy, seen count, and streaks', () => {
  const words = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const progress = {
    a: { id: 'a', seen: 2 },
    b: { id: 'b', seen: 1 },
  };
  const stats = {
    totals: { seen: 3, correct: 2, wrong: 1 },
    currentStreak: 2,
    bestStreak: 5,
  };

  assert.deepEqual(computeStatsSummary(words, progress, stats), {
    accuracy: 67,
    totalAttempts: 3,
    totalCorrect: 2,
    wordsSeen: 2,
    totalWords: 3,
    currentStreak: 2,
    bestStreak: 5,
  });

  const empty = computeStatsSummary(words, {}, { totals: { seen: 0, correct: 0, wrong: 0 } });
  assert.equal(empty.accuracy, null);
});

test('getHardestWords ranks by wrong rate descending with minimum 2 attempts', () => {
  const words = [
    { id: 'w1', word: 'one', pos: 'noun' },
    { id: 'w2', word: 'two', pos: 'verb' },
    { id: 'w3', word: 'three', pos: 'noun' },
    { id: 'w4', word: 'four', pos: 'noun' },
  ];
  const progress = {
    w1: { id: 'w1', seen: 1, wrong: 1 }, // excluded (< 2 attempts)
    w2: { id: 'w2', seen: 4, wrong: 3 }, // 75%
    w3: { id: 'w3', seen: 2, wrong: 2 }, // 100%
    w4: { id: 'w4', seen: 3, wrong: 0 }, // excluded (0 wrong)
  };

  const hardest = getHardestWords(words, progress, 10, 2);
  assert.deepEqual(
    hardest.map((h) => h.id),
    ['w3', 'w2']
  );
  assert.equal(hardest[0].wrongRate, 1);
  assert.equal(hardest[1].wrongRate, 0.75);
});

test('buildActivityGrid builds 84 Monday-aligned cells and marks played/future days', () => {
  // 2026-12-18 is a Friday
  const grid = buildActivityGrid(['2026-12-18', '2026-12-14'], '2026-12-18', 12);
  assert.equal(grid.length, 84);

  const todayCell = grid.find((c) => c.date === '2026-12-18');
  assert.ok(todayCell);
  assert.equal(todayCell.played, true);
  assert.equal(todayCell.isToday, true);
  assert.equal(todayCell.future, false);

  // Saturday & Sunday of the current week should be marked future
  const satCell = grid.find((c) => c.date === '2026-12-19');
  assert.equal(satCell.future, true);
  assert.equal(grid[grid.length - 1].date, '2026-12-20');
});

test('validateBackupData accepts valid v1 backup and rejects malformed payloads', () => {
  const valid = {
    version: 1,
    exportedAt: '2026-12-18T00:00:00.000Z',
    progress: [{ id: 'a', seen: 1, correct: 1, wrong: 0, weight: 1.05, lastSeen: '2026-12-18' }],
    stats: {
      id: 'main',
      totals: { seen: 1, correct: 1, wrong: 0 },
      currentStreak: 1,
      bestStreak: 1,
      playedDays: ['2026-12-18'],
    },
    reports: [{ id: 'a', note: '', date: '2026-12-18' }],
  };

  assert.equal(validateBackupData(valid).ok, true);
  assert.equal(validateBackupData(null).ok, false);
  assert.equal(validateBackupData({ ...valid, version: 2 }).ok, false);
  assert.equal(validateBackupData({ ...valid, progress: [{ id: 'x', seen: -1 }] }).ok, false);
  assert.equal(
    validateBackupData({
      ...valid,
      stats: { ...valid.stats, playedDays: ['not-a-date'] },
    }).ok,
    false
  );
  assert.equal(
    validateBackupData({
      ...valid,
      learn: {
        id: 'main',
        currentWordId: 'a',
        filter: 'all',
        hideTranslation: false,
        learnedIds: ['a'],
      },
    }).ok,
    true
  );
  assert.equal(
    validateBackupData({
      ...valid,
      learn: { currentWordId: 123, filter: 'all', learnedIds: [] },
    }).ok,
    false
  );
});

// --- Learn mode pure helpers & persistence ---

test('splitHighlightParts highlights whole-word matches without matching substrings', () => {
  const parts = splitHighlightParts('A cat saw a caterpillar.', 'cat');
  assert.deepEqual(parts, [
    { text: 'A ', match: false },
    { text: 'cat', match: true },
    { text: ' saw a caterpillar.', match: false },
  ]);
});

test('filterLearnWords filters by studied, unstudied, level, hard, and search query', () => {
  const words = [
    { id: 'a', word: 'abolish', level: 'C1', ru: 'отменять', definition: 'end a law' },
    { id: 'b', word: 'absent', level: 'C1', ru: 'отсутствующий', definition: 'not present' },
    { id: 'c', word: 'access', level: 'B2', ru: 'доступ', definition: 'way to enter' },
  ];
  const progress = {
    a: { seen: 3, wrong: 2 },
    b: { seen: 2, wrong: 0 },
  };
  const learned = new Set(['a']);

  assert.deepEqual(
    filterLearnWords(words, progress, learned, { filter: 'unstudied' }).map((w) => w.id),
    ['b', 'c']
  );
  assert.deepEqual(
    filterLearnWords(words, progress, learned, { filter: 'studied' }).map((w) => w.id),
    ['a']
  );
  assert.deepEqual(
    filterLearnWords(words, progress, learned, { filter: 'hard' }).map((w) => w.id),
    ['a']
  );
  assert.deepEqual(
    filterLearnWords(words, progress, learned, { filter: 'B2' }).map((w) => w.id),
    ['c']
  );
  assert.deepEqual(
    filterLearnWords(words, progress, learned, { query: 'доступ' }).map((w) => w.id),
    ['c']
  );
});

test('db.js saves and restores learnState in fallback mode', async () => {
  const initial = await getLearnState();
  assert.equal(initial.currentWordId, null);

  await saveLearnState({
    currentWordId: 'abolish_verb',
    filter: 'C1',
    hideTranslation: true,
    learnedIds: ['abolish_verb'],
  });

  const loaded = await getLearnState();
  assert.equal(loaded.currentWordId, 'abolish_verb');
  assert.equal(loaded.filter, 'C1');
  assert.equal(loaded.hideTranslation, true);
  assert.deepEqual(loaded.learnedIds, ['abolish_verb']);
});
