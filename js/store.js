// Persistent settings, history and personal bests in localStorage.
const KEY = 'globetrot.v1';

const defaults = () => ({
  settings: { sound: true, mapillaryToken: '', googleKey: '', svLimit: 4500 },
  usage: { month: '', sv: 0, maps: 0 },
  last: { map: 'world', mode: 'classic', view: 'sat', diff: 'normal', rule: 'move', time: 0 },
  games: [],
  best: {},
  streakBest: {},
});

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && typeof raw === 'object') {
      const d = defaults();
      return { ...d, ...raw, settings: { ...d.settings, ...raw.settings }, usage: { ...d.usage, ...raw.usage }, last: { ...d.last, ...raw.last } };
    }
  } catch {}
  return defaults();
}

export const store = load();

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {}
}

export const configKey = (c) => [c.map, c.mode, c.view, c.diff, c.rule, c.time].join('|');

export function recordGame(cfg, result) {
  store.games.unshift({ t: Date.now(), ...cfg, ...result });
  store.games = store.games.slice(0, 200);
  const k = configKey(cfg);
  let isBest = false;
  if (cfg.mode === 'streak') {
    if ((store.streakBest[k] || 0) < result.score) {
      store.streakBest[k] = result.score;
      isBest = true;
    }
  } else if ((store.best[k] || 0) < result.score) {
    store.best[k] = result.score;
    isBest = true;
  }
  save();
  return isBest;
}

// ── Google API usage, counted on this device for the current month ──
// Google's free tier resets on the 1st of each month (US Pacific time).
function monthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function usage() {
  if (store.usage.month !== monthKey()) store.usage = { month: monthKey(), sv: 0, maps: 0 };
  return store.usage;
}

export function trackPanorama() {
  usage().sv++;
  save();
}

export function trackMapLoad() {
  usage().maps++;
  save();
}

/** Street View panoramas left before the player's monthly limit. */
export function panoramasLeft() {
  return Math.max(0, (store.settings.svLimit || 0) - usage().sv);
}
