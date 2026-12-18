/**
 * Loads the local Oxford 5000 word list from ./words.json.
 * Caches the result in memory so subsequent calls don't re-fetch.
 */

let cachedWords = null;

/**
 * Fetches and returns all word entries from words.json.
 * @returns {Promise<Array<{
 *   id: string,
 *   word: string,
 *   pos: string,
 *   level: string,
 *   definition: string,
 *   examples: string[],
 *   explanation: string,
 *   ru: string
 * }>>}
 */
export async function loadWords() {
  if (cachedWords) {
    return cachedWords;
  }

  const response = await fetch('./words.json');
  if (!response.ok) {
    throw new Error(`Could not load words.json (HTTP ${response.status})`);
  }

  const data = await response.json();
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('words.json is empty or invalid.');
  }

  cachedWords = data;
  return cachedWords;
}
