// Persistent settings, history and personal bests in localStorage.
const KEY = 'globetrot.v1';

const defaults = () => ({
  settings: { sound: true, mapillaryToken: '', googleKey: '' },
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
      return { ...d, ...raw, settings: { ...d.settings, ...raw.settings }, last: { ...d.last, ...raw.last } };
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
