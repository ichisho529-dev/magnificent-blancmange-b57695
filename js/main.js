// GLOBETROT — game controller and screens.
import { MAPS, DIFFICULTY, RULES, TIMES, db, loadData, pool, sampleLocation, countryAt } from './data.js';
import { mulberry32, randomSeed, haversine, scoreFor, fmtDist, fmtNum, fmtTime, $, $$, h, sleep, countUp, b64urlEncode, b64urlDecode } from './util.js';
import { Globe, drawRegion } from './globe.js';
import { SatelliteView, MapillaryView, GoogleStreetView, loadGoogle } from './views.js';
import { GoogleGuessMap, GoogleRevealMap } from './gmaps.js';
import { GuessMap, RevealMap } from './guessmap.js';
import { sfx, setSound } from './audio.js';
import { store, save, recordGame, configKey, usage, panoramasLeft } from './store.js';

const ROUNDS = 5;
const MODES = { classic: 'クラシック', streak: '国当てストリーク' };
const VIEWS = { sat: '衛星写真', gsv: 'Googleストリートビュー', street: 'Mapillary' };
const needsKey = (view) => (view === 'gsv' && !store.settings.googleKey) || (view === 'street' && !store.settings.mapillaryToken);
const LOADING_LINES = [
  '衛星の軌道を調整中…',
  '地球をくるくる回しています…',
  'どこか遠くへ移動中…',
  '雲をどけています…',
  'パスポートを確認中…',
  '地図をたたみ直しています…',
];

let globe, satView, streetView, gsvView, guessMap, revealMap, summaryMap;
let cfg = { ...store.last };
let pendingChallenge = null;
let game = null;

// ───────────────────────────── boot ─────────────────────────────

async function boot() {
  setSound(store.settings.sound);
  const bar = $('#boot-bar');
  try {
    await loadData((p) => (bar.style.width = `${Math.round(p * 100)}%`));
  } catch (e) {
    $('#boot-msg').textContent = 'データの読み込みに失敗しました。ページを再読み込みしてください。';
    throw e;
  }
  readChallenge();
  globe = new Globe($('#globe'));
  buildTitle();
  bindGlobalKeys();
  $('#boot').classList.add('done');
  setTimeout(() => $('#boot').remove(), 700);
  showScreen('title');
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const mobile = matchMedia('(pointer: coarse)').matches;
  $('#install-hint').hidden = standalone || !mobile;
}

function readChallenge() {
  const m = location.hash.match(/^#c=(.+)$/);
  if (!m) return;
  try {
    const c = b64urlDecode(m[1]);
    if (!MAPS.find((x) => x.id === c.map) || !MODES[c.mode] || !VIEWS[c.view]) return;
    pendingChallenge = {
      cfg: { map: c.map, mode: c.mode, view: c.view, diff: DIFFICULTY[c.diff] ? c.diff : 'normal', rule: RULES[c.rule] ? c.rule : 'move', time: TIMES.includes(c.time) ? c.time : 0 },
      seed: c.seed >>> 0,
      score: c.score,
      name: c.name ? String(c.name).slice(0, 24) : '',
    };
  } catch {}
}

function showScreen(name) {
  for (const s of $$('.screen')) s.hidden = s.id !== name;
  if (name === 'title') {
    globe.start();
    requestAnimationFrame(() => globe.resize());
    refreshTitle();
  } else {
    globe.stop();
  }
}

// ───────────────────────────── title ─────────────────────────────

function cfgLabel(c) {
  const map = MAPS.find((m) => m.id === c.map);
  const parts = [map.name, MODES[c.mode], VIEWS[c.view]];
  if (c.view === 'sat') parts.push(DIFFICULTY[c.diff].label);
  parts.push(RULES[c.rule].label);
  if (c.time) parts.push(`${c.time}秒`);
  return parts.join(' · ');
}

function buildTitle() {
  const grid = $('#map-grid');
  for (const m of MAPS) {
    const p = pool(m);
    const card = h('button', { class: 'map-card', 'data-map': m.id, onclick: () => { sfx.click(); cfg.map = m.id; refreshTitle(); } },
      h('canvas', { class: 'map-thumb' }),
      h('div', { class: 'map-meta' },
        h('strong', {}, m.name),
        h('small', {}, m.sub),
        h('em', { class: 'map-best' })
      )
    );
    grid.append(card);
    card._pool = p;
  }
  requestAnimationFrame(() => {
    for (const card of $$('.map-card')) drawRegion($('canvas', card), card._pool, card._pool.entries.map((e) => e.a2));
  });

  segment('#seg-mode', 'mode', Object.entries(MODES).map(([k, v]) => [k, v, k === 'classic' ? '5ラウンド・距離で採点' : '国を当て続けろ']));
  segment('#seg-view', 'view', [['sat', '衛星写真', 'キー不要・全世界'], ['gsv', 'ストリートビュー', 'Google・要APIキー'], ['street', 'Mapillary', '街路写真・要トークン']]);
  segment('#seg-diff', 'diff', Object.entries(DIFFICULTY).map(([k, v]) => [k, v.label, `ズーム ${v.zoom}`]));
  segment('#seg-rule', 'rule', Object.entries(RULES).map(([k, v]) => [k, v.label, v.desc]));
  segment('#seg-time', 'time', TIMES.map((t) => [t, t ? `${t}秒` : '無制限', '']));

  $('#start-btn').addEventListener('click', () => startGame({ ...cfg }, randomSeed()));
  $('#settings-btn').addEventListener('click', openSettings);
  $('#how-btn').addEventListener('click', () => $('#how').showModal());
  window.addEventListener('resize', () => {
    for (const card of $$('.map-card')) drawRegion($('canvas', card), card._pool, card._pool.entries.map((e) => e.a2));
  });
}

function segment(sel, key, options) {
  const root = $(sel);
  for (const [val, label, sub] of options) {
    root.append(
      h('button', { class: 'seg-btn', 'data-val': String(val), onclick: () => {
        sfx.click();
        if (key === 'view' && needsKey(val)) {
          openSettings(val);
          return;
        }
        cfg[key] = val;
        refreshTitle();
      } }, h('span', {}, label), sub ? h('small', {}, sub) : null)
    );
  }
}

function refreshTitle() {
  for (const card of $$('.map-card')) {
    card.classList.toggle('active', card.dataset.map === cfg.map);
    const k = configKey({ ...cfg, map: card.dataset.map });
    const best = cfg.mode === 'streak' ? store.streakBest[k] : store.best[k];
    $('.map-best', card).textContent = best ? (cfg.mode === 'streak' ? `ベスト ${best}連続` : `ベスト ${fmtNum(best)}`) : '';
  }
  const keys = { '#seg-mode': 'mode', '#seg-view': 'view', '#seg-diff': 'diff', '#seg-rule': 'rule', '#seg-time': 'time' };
  for (const [sel, key] of Object.entries(keys)) {
    for (const b of $$('.seg-btn', $(sel))) b.classList.toggle('active', b.dataset.val === String(cfg[key]));
  }
  $('#row-diff').classList.toggle('disabled', cfg.view !== 'sat');
  $('#start-summary').textContent = cfgLabel(cfg);

  const banner = $('#challenge-banner');
  if (pendingChallenge) {
    banner.hidden = false;
    banner.innerHTML = '';
    banner.append(
      h('div', { class: 'ch-text' },
        h('b', {}, '🎯 チャレンジが届きました'),
        h('span', {}, `${pendingChallenge.name ? pendingChallenge.name + ' さんの記録 ' : ''}${pendingChallenge.score != null ? (pendingChallenge.cfg.mode === 'streak' ? `${pendingChallenge.score}連続` : `${fmtNum(pendingChallenge.score)}点`) + ' — ' : ''}${cfgLabel(pendingChallenge.cfg)}`)
      ),
      h('button', { class: 'btn btn-primary', onclick: () => {
        const ch = pendingChallenge;
        if (needsKey(ch.cfg.view)) return openSettings(ch.cfg.view);
        pendingChallenge = null;
        history.replaceState(null, '', location.pathname);
        startGame({ ...ch.cfg }, ch.seed, ch);
      } }, '同じ場所に挑戦'),
      h('button', { class: 'btn btn-ghost', onclick: () => { pendingChallenge = null; history.replaceState(null, '', location.pathname); refreshTitle(); } }, '×')
    );
  } else banner.hidden = true;

  renderHistory();
  globe.pins = store.games.slice(0, 40).flatMap((g) => (g.pins || []).map(([lat, lng]) => ({ lat, lng, color: '#fbbf24' })));
}

function renderUsage() {
  const el = $('#usage');
  el.hidden = !store.settings.googleKey;
  if (el.hidden) return;
  const u = usage();
  const limit = store.settings.svLimit || 0;
  const pct = limit ? Math.min(100, (u.sv / limit) * 100) : 100;
  el.innerHTML = '';
  el.append(
    h('div', { class: 'u-head' }, h('b', {}, '今月のGoogle使用量'), h('small', {}, 'この端末で数えた目安')),
    h('div', { class: 'u-row' }, h('span', {}, 'ストリートビュー'), h('b', {}, `${fmtNum(u.sv)} / ${fmtNum(limit)} 枚`)),
    h('div', { class: `u-bar${pct >= 90 ? ' warn' : ''}` }, h('i', { style: { width: `${pct}%` } })),
    h('div', { class: 'u-row' }, h('span', {}, 'あと遊べる目安'), h('b', {}, `約 ${fmtNum(Math.floor(panoramasLeft() / ROUNDS))} ゲーム`)),
    h('div', { class: 'u-row' }, h('span', {}, '地図の読み込み'), h('b', {}, `${fmtNum(u.maps)} / 10,000 回`))
  );
}

function renderHistory() {
  renderUsage();
  const list = $('#history');
  list.innerHTML = '';
  const games = store.games.slice(0, 6);
  if (!games.length) {
    list.append(h('li', { class: 'empty' }, 'まだプレイ記録がありません。最初の旅に出よう！'));
    return;
  }
  for (const g of games) {
    const map = MAPS.find((m) => m.id === g.map);
    const d = new Date(g.t);
    list.append(
      h('li', {},
        h('span', { class: 'h-map' }, map ? map.name : g.map),
        h('span', { class: 'h-mode' }, `${MODES[g.mode] || ''}${g.view && g.view !== 'sat' ? ' · ' + VIEWS[g.view] : ''}`),
        h('span', { class: 'h-score' }, g.mode === 'streak' ? `${g.score}連続` : fmtNum(g.score)),
        h('span', { class: 'h-date' }, `${d.getMonth() + 1}/${d.getDate()}`)
      )
    );
  }
  const n = store.games.length;
  const classic = store.games.filter((g) => g.mode === 'classic');
  const avg = classic.length ? classic.reduce((s, g) => s + g.score, 0) / classic.length : 0;
  $('#stat-games').textContent = n;
  $('#stat-avg').textContent = classic.length ? fmtNum(avg) : '—';
  $('#stat-best').textContent = classic.length ? fmtNum(Math.max(...classic.map((g) => g.score))) : '—';
}

// ───────────────────────────── settings ─────────────────────────────

let settingsFor = null;
function openSettings(which = null) {
  settingsFor = typeof which === 'string' ? which : null;
  const dlg = $('#settings');
  $('#set-sound').checked = store.settings.sound;
  $('#set-token').value = store.settings.mapillaryToken;
  $('#set-gkey').value = store.settings.googleKey;
  $('#set-svlimit').value = store.settings.svLimit;
  $('#token-note').classList.toggle('highlight', which === 'street');
  $('#gkey-note').classList.toggle('highlight', which === 'gsv');
  dlg.showModal();
  if (which === 'street') $('#set-token').focus();
  if (which === 'gsv') $('#set-gkey').focus();
}

function bindSettings() {
  $('#settings-form').addEventListener('submit', (e) => {
    e.preventDefault();
    store.settings.sound = $('#set-sound').checked;
    const token = $('#set-token').value.trim();
    const gkey = $('#set-gkey').value.trim();
    if (token !== store.settings.mapillaryToken) streetView = null;
    if (gkey !== store.settings.googleKey && gsvView) {
      toast('APIキーを変更しました。反映のためページを再読み込みします');
      setTimeout(() => location.reload(), 1200);
    }
    store.settings.mapillaryToken = token;
    store.settings.googleKey = gkey;
    store.settings.svLimit = Math.max(0, Math.round(Number($('#set-svlimit').value) || 0));
    setSound(store.settings.sound);
    if (needsKey(cfg.view)) cfg.view = 'sat';
    else if (settingsFor && !needsKey(settingsFor)) cfg.view = settingsFor;
    save();
    $('#settings').close();
    refreshTitle();
  });
  $('#set-cancel').addEventListener('click', () => $('#settings').close());
  $('#set-clear').addEventListener('click', () => {
    if (!confirm('プレイ履歴とベスト記録をすべて削除しますか？')) return;
    store.games = [];
    store.best = {};
    store.streakBest = {};
    save();
    refreshTitle();
  });
  $('#how-close').addEventListener('click', () => $('#how').close());
}

// ───────────────────────────── game ─────────────────────────────

let useGoogleMaps = null;
/** With a Google key the answer maps are Google Maps; without one (or if it fails) they are OpenStreetMap. */
async function googleMapsReady() {
  if (useGoogleMaps !== null) return useGoogleMaps;
  if (!store.settings.googleKey) return (useGoogleMaps = false);
  try {
    await loadGoogle(store.settings.googleKey);
    useGoogleMaps = !window.__gmAuthError;
  } catch {
    useGoogleMaps = false;
  }
  return useGoogleMaps;
}

async function ensureViews() {
  if (!satView) satView = new SatelliteView($('#sat-view'));
  const g = await googleMapsReady();
  if (!guessMap) guessMap = g ? new GoogleGuessMap($('#guess-map'), onGuessChange) : new GuessMap($('#guess-map'), onGuessChange);
  if (!revealMap) revealMap = g ? new GoogleRevealMap($('#reveal-map')) : new RevealMap($('#reveal-map'));
}

async function startGame(c, seed, challenge = null) {
  if (c.view === 'gsv' && panoramasLeft() < (c.mode === 'classic' ? ROUNDS : 1)) {
    toast(`今月のストリートビュー上限（${fmtNum(store.settings.svLimit)}枚）に達しました。設定で上限を変えるか、衛星写真で遊んでください。`, 6000);
    return;
  }
  sfx.start();
  cfg = { ...c };
  store.last = { ...c };
  save();
  showScreen('game');
  setLoading(true, '準備中…');
  await ensureViews();
  let view;
  if (c.view === 'street') {
    if (!streetView) streetView = new MapillaryView($('#street-view'), store.settings.mapillaryToken);
    view = streetView;
  } else if (c.view === 'gsv') {
    if (!gsvView) gsvView = new GoogleStreetView($('#gsv-view'), store.settings.googleKey);
    view = gsvView;
  } else view = satView;
  for (const v of [satView, streetView, gsvView]) if (v && v !== view) v.setVisible(false);
  view.setVisible(true);
  const map = MAPS.find((m) => m.id === c.map);
  const p = pool(map, { needPolygon: c.mode === 'streak' });
  game = {
    cfg: c,
    seed,
    rng: mulberry32(seed),
    pool: p,
    map,
    view,
    rounds: [],
    index: -1,
    total: 0,
    streak: 0,
    challenge,
    state: 'loading',
  };
  guessMap.setMode(c.mode === 'streak', p.bounds);
  $('#hud-map').textContent = map.name + (c.mode === 'streak' ? ' · 国当て' : '');
  $('#game').classList.toggle('streak', c.mode === 'streak');
  $('#game').classList.toggle('no-zoom', c.rule === 'nmpz');
  $('#game').classList.toggle('street', c.view !== 'sat');
  updateHud();
  await nextRound();
}

function updateHud() {
  if (!game) return;
  if (game.cfg.mode === 'streak') {
    $('#hud-round-label').textContent = 'ストリーク';
    $('#hud-round').textContent = game.streak;
    $('#hud-score-label').textContent = 'ベスト';
    $('#hud-score').textContent = store.streakBest[configKey(game.cfg)] || 0;
  } else {
    $('#hud-round-label').textContent = 'ラウンド';
    $('#hud-round').textContent = `${Math.max(1, game.index + 1)} / ${ROUNDS}`;
    $('#hud-score-label').textContent = 'スコア';
    $('#hud-score').textContent = fmtNum(game.total);
  }
}

function setLoading(on, text) {
  const el = $('#loading');
  el.classList.toggle('on', on);
  if (text) $('#loading-text').textContent = text;
}

async function findLocation() {
  const g = game;
  for (let tries = 0; tries < 30; tries++) {
    const loc = sampleLocation(g.pool, g.rng);
    if (g.cfg.view === 'sat') return loc;
    $('#loading-text').textContent = `ストリート画像を探索中…（${tries + 1}）`;
    const ans = await g.view.prepare(loc, g.rng);
    if (game !== g) return null;
    if (ans) {
      if (g.cfg.mode === 'streak') {
        const a2 = countryAt(ans.lat, ans.lng);
        if (a2 && a2 !== ans.a2) continue;
      }
      return ans;
    }
  }
  throw new Error('近くにストリート画像が見つかりませんでした。別のマップで試してください。');
}

async function nextRound() {
  const g = game;
  g.index++;
  g.state = 'loading';
  $('#result').hidden = true;
  $('#game').classList.remove('revealing');
  closeMobileMap();
  setLoading(true, LOADING_LINES[Math.floor(Math.random() * LOADING_LINES.length)]);
  updateHud();
  if (g.cfg.view === 'gsv' && panoramasLeft() < 1) {
    setLoading(false);
    toast('今月のストリートビュー上限に達したので、ここで終了します。', 6000);
    if (g.rounds.length) finishGame();
    else quitToTitle(true);
    return;
  }
  let loc;
  try {
    loc = await findLocation();
  } catch (e) {
    setLoading(false);
    toast(e.message, 5000);
    quitToTitle(true);
    return;
  }
  if (game !== g || !loc) return;
  g.current = loc;
  try {
    await g.view.show(loc, DIFFICULTY[g.cfg.diff], g.cfg.rule, g.rng);
  } catch (e) {
    toast(e.message, 5000);
    quitToTitle(true);
    return;
  }
  guessMap.reset();
  guessMap.invalidate();
  await sleep(g.cfg.view === 'sat' ? 350 : 100);
  if (game !== g) return;
  setLoading(false);
  g.state = 'guessing';
  g.roundStart = performance.now();
  startTimer();
}

function onGuessChange(guess) {
  const btn = $('#guess-btn');
  if (guess) sfx.pin();
  btn.disabled = !guess;
  if (game?.cfg.mode === 'streak') {
    const c = guess?.a2 && db.byA2.get(guess.a2);
    btn.textContent = c ? `${c.flag} ${c.ja} で回答` : '国をクリックして選択';
  } else btn.textContent = guess ? '回答する' : '地図をクリックしてピンを置く';
  $('#map-fab').classList.toggle('has-pin', !!guess);
}

// timer
let timerId = null;
function startTimer() {
  stopTimer();
  const el = $('#hud-timer');
  const limit = game.cfg.time;
  el.parentElement.hidden = !limit;
  if (!limit) return;
  const end = performance.now() + limit * 1000;
  let lastSec = null;
  const tick = () => {
    const left = (end - performance.now()) / 1000;
    el.textContent = fmtTime(left);
    const sec = Math.ceil(left);
    el.parentElement.classList.toggle('urgent', left <= 10);
    if (left <= 10 && sec !== lastSec && left > 0) sfx.tick();
    lastSec = sec;
    if (left <= 0) {
      stopTimer();
      submitGuess(true);
    }
  };
  tick();
  timerId = setInterval(tick, 200);
}
function stopTimer() {
  clearInterval(timerId);
  timerId = null;
}

async function submitGuess(timeout = false) {
  const g = game;
  if (!g || g.state !== 'guessing') return;
  const guess = guessMap.guess;
  if (!guess && !timeout) return;
  g.state = 'revealing';
  stopTimer();
  sfx.guess();
  closeMobileMap();
  const ans = g.current;
  const dist = guess ? haversine(guess, ans) : null;
  const seconds = (performance.now() - g.roundStart) / 1000;
  const round = { answer: ans, guess: guess ? { lat: guess.lat, lng: guess.lng } : null, dist, seconds, timeout: timeout && !guess };

  if (g.cfg.mode === 'streak') {
    round.guessA2 = guess?.a2 || null;
    round.correct = round.guessA2 === ans.a2;
    if (round.correct) g.streak++;
  } else {
    round.score = guess ? scoreFor(dist, g.pool.size) : 0;
    round.guessA2 = guess ? countryAt(guess.lat, guess.lng) : null;
    g.total += round.score;
  }
  g.rounds.push(round);
  await showResult(round);
}

async function showResult(round) {
  const g = game;
  const res = $('#result');
  res.hidden = false;
  $('#game').classList.add('revealing');
  const panel = $('#result-panel');
  panel.innerHTML = '';
  const c = db.byA2.get(round.answer.a2);
  const answerLine = h('div', { class: 'r-answer' },
    h('span', { class: 'r-flag' }, c.flag),
    h('div', {}, h('b', {}, c.ja), h('small', {}, `${round.answer.near} 付近`))
  );
  const gmaps = `https://www.google.com/maps/@${round.answer.lat.toFixed(5)},${round.answer.lng.toFixed(5)},16z/data=!3m1!1e3`;
  const isLastClassic = g.cfg.mode === 'classic' && g.index + 1 >= ROUNDS;
  const gameOver = g.cfg.mode === 'streak' ? !round.correct : isLastClassic;
  const nextBtn = h('button', { class: 'btn btn-primary btn-next', onclick: () => (gameOver ? finishGame() : nextRound()) },
    gameOver ? '結果を見る' : '次のラウンドへ', h('kbd', {}, 'Space'));

  if (g.cfg.mode === 'streak') {
    const gc = round.guessA2 && db.byA2.get(round.guessA2);
    panel.append(
      h('div', { class: `r-head ${round.correct ? 'ok' : 'ng'}` }, round.correct ? '正解！' : round.timeout ? '時間切れ' : '残念…'),
      round.correct
        ? h('div', { class: 'r-streak' }, h('b', {}, g.streak), h('span', {}, '連続正解'))
        : h('div', { class: 'r-sub' }, gc ? `あなたの回答: ${gc.flag} ${gc.ja}` : '回答なし'),
      answerLine,
      h('div', { class: 'r-actions' }, nextBtn, h('a', { class: 'btn btn-ghost', href: gmaps, target: '_blank', rel: 'noopener' }, 'Google マップで見る'))
    );
    round.correct ? sfx.reveal(5000) : sfx.wrong();
  } else {
    const scoreEl = h('b', {}, '0');
    const barFill = h('i');
    const sameCountry = round.guessA2 && round.guessA2 === round.answer.a2;
    panel.append(
      h('div', { class: 'r-round' }, `ラウンド ${g.index + 1} / ${ROUNDS}`),
      h('div', { class: 'r-score' }, '+', scoreEl, h('span', {}, '点')),
      h('div', { class: 'r-bar' }, barFill),
      h('div', { class: 'r-sub' }, round.guess ? h('span', {}, '正解まで ', h('b', {}, fmtDist(round.dist))) : '時間切れ — 回答なし'),
      answerLine,
      h('div', { class: 'r-chips' },
        sameCountry ? h('span', { class: 'chip ok' }, '✓ 国は正解') : round.guess ? h('span', { class: 'chip' }, '国は不正解') : null,
        round.guess ? h('span', { class: 'chip' }, `⏱ ${Math.round(round.seconds)}秒`) : null,
        round.score === 5000 ? h('span', { class: 'chip gold' }, '★ パーフェクト') : null
      ),
      h('div', { class: 'r-actions' }, nextBtn, h('a', { class: 'btn btn-ghost', href: gmaps, target: '_blank', rel: 'noopener' }, 'Google マップで見る'))
    );
    requestAnimationFrame(() => (barFill.style.width = `${(round.score / 5000) * 100}%`));
    countUp(scoreEl, round.score, 1000);
    setTimeout(() => (round.score === 5000 ? (sfx.perfect(), confetti()) : sfx.reveal(round.score)), 350);
    updateHud();
  }
  updateHud();
  revealMap.invalidate();
  await revealMap.reveal(round.guess, round.answer, { country: g.cfg.mode === 'streak', a2Guess: round.guessA2 });
  g.state = 'result';
}

function finishGame() {
  const g = game;
  stopTimer();
  const max = ROUNDS * 5000;
  const score = g.cfg.mode === 'streak' ? g.streak : g.total;
  const pins = g.rounds.map((r) => [+r.answer.lat.toFixed(2), +r.answer.lng.toFixed(2)]);
  const isBest = recordGame(g.cfg, { score, max, pins, seed: g.seed });
  renderSummary(g, score, isBest);
  showScreen('summary');
  if (!summaryMap) summaryMap = useGoogleMaps ? new GoogleRevealMap($('#summary-map')) : new RevealMap($('#summary-map'));
  requestAnimationFrame(() => summaryMap.summary(g.rounds));
  game = { ...g, state: 'done' };
}

function rankFor(g, score) {
  if (g.cfg.mode === 'streak') {
    const t = [[25, '国境なき賢者'], [15, '歩く世界地図'], [10, '国当て名人'], [5, 'なかなかの旅人'], [2, '駆け出しの旅人'], [0, '迷子の観光客']];
    return t.find(([n]) => score >= n)[1];
  }
  const pct = score / (ROUNDS * 5000);
  const t = [[0.95, '地球の申し子'], [0.85, '伝説の旅人'], [0.7, '熟練エクスプローラー'], [0.5, '旅慣れた冒険家'], [0.3, '見習いトラベラー'], [0, '迷子の観光客']];
  return t.find(([n]) => pct >= n)[1];
}

function emojiFor(r) {
  if (r.score >= 4500) return '🟩';
  if (r.score >= 3000) return '🟨';
  if (r.score >= 1500) return '🟧';
  return '🟥';
}

function challengeUrl(g, score) {
  const payload = { ...g.cfg, seed: g.seed, score };
  return `${location.origin}${location.pathname}#c=${b64urlEncode(payload)}`;
}

function renderSummary(g, score, isBest) {
  const root = $('#summary-panel');
  root.innerHTML = '';
  const streak = g.cfg.mode === 'streak';
  const ch = g.challenge;
  const totalEl = h('b', {}, '0');
  const parts = [
    h('div', { class: 's-config' }, cfgLabel(g.cfg)),
    h('div', { class: 's-rank' }, rankFor(g, score)),
    h('div', { class: 's-total' }, totalEl, h('span', {}, streak ? '連続正解' : `/ ${fmtNum(ROUNDS * 5000)}`)),
    isBest && score > 0 ? h('div', { class: 'chip gold s-best' }, '★ 自己ベスト更新！') : null,
    ch && ch.score != null
      ? h('div', { class: 's-vs' }, score > ch.score ? '🏆 チャレンジに勝利！' : score === ch.score ? '🤝 引き分け' : '😤 あと一歩…', h('small', {}, `相手: ${streak ? ch.score + '連続' : fmtNum(ch.score) + '点'}`))
      : null,
    streak ? null : h('ol', { class: 's-rounds' },
      g.rounds.map((r, i) => {
        const c = db.byA2.get(r.answer.a2);
        return h('li', {},
          h('span', { class: 's-n' }, i + 1),
          h('span', { class: 's-place' }, `${c.flag} ${c.ja}`, h('small', {}, r.answer.near)),
          h('span', { class: 's-dist' }, r.guess ? fmtDist(r.dist) : '—'),
          h('span', { class: 's-pts' }, fmtNum(r.score)),
          h('i', { class: 's-bar', style: { width: `${(r.score / 5000) * 100}%` } })
        );
      })
    ),
    streak ? h('ol', { class: 's-countries' }, g.rounds.map((r) => {
      const c = db.byA2.get(r.answer.a2);
      return h('li', { class: r.correct ? 'ok' : 'ng' }, `${c.flag} ${c.ja}`);
    })) : null,
    h('div', { class: 's-actions' },
      h('button', { class: 'btn btn-primary', onclick: () => share(g, score) }, '結果をシェア'),
      h('button', { class: 'btn', onclick: () => copyChallenge(g, score) }, '挑戦URLをコピー'),
      h('button', { class: 'btn', onclick: () => startGame({ ...g.cfg }, randomSeed()) }, 'もう一度'),
      h('button', { class: 'btn btn-ghost', onclick: () => quitToTitle(true) }, 'タイトルへ')
    ),
  ];
  root.append(...parts.filter(Boolean));
  countUp(totalEl, score, 1400, streak ? (x) => String(Math.round(x)) : fmtNum);
  if (!streak && score / (ROUNDS * 5000) >= 0.85) setTimeout(confetti, 600);
}

function shareText(g, score) {
  const head = `GLOBETROT 🌏 ${cfgLabel(g.cfg)}`;
  if (g.cfg.mode === 'streak') {
    return `${head}\n${g.rounds.map((r) => (r.correct ? '🟩' : '🟥')).join('')} ${score}連続正解！`;
  }
  return `${head}\n${g.rounds.map(emojiFor).join('')}  ${fmtNum(score)} / ${fmtNum(ROUNDS * 5000)}`;
}

async function share(g, score) {
  const text = shareText(g, score);
  const url = challengeUrl(g, score);
  if (navigator.share) {
    try {
      await navigator.share({ title: 'GLOBETROT', text, url });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  await copy(`${text}\n同じ場所に挑戦 → ${url}`);
  toast('結果をコピーしました');
}

async function copyChallenge(g, score) {
  await copy(challengeUrl(g, score));
  toast('チャレンジURLをコピーしました。友達に送って同じ場所で勝負！');
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: 0 } }, text);
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

function quitToTitle(force = false) {
  if (!force && game && game.state !== 'done' && !confirm('ゲームを中断してタイトルに戻りますか？')) return;
  stopTimer();
  game = null;
  setLoading(false);
  $('#result').hidden = true;
  showScreen('title');
}

// ───────────────────────────── guess-map widget ─────────────────────────────

function bindGameUi() {
  $('#guess-btn').addEventListener('click', () => submitGuess());
  $('#btn-reset').addEventListener('click', () => game?.view.reset());
  $('#btn-zoom-in').addEventListener('click', () => game?.view.zoom(1));
  $('#btn-zoom-out').addEventListener('click', () => game?.view.zoom(-1));
  $('#btn-quit').addEventListener('click', () => quitToTitle());
  const wrap = $('#guess-wrap');
  const sizes = ['s', 'm', 'l'];
  let size = 1;
  const setSize = (i) => {
    size = Math.max(0, Math.min(2, i));
    wrap.dataset.size = sizes[size];
    setTimeout(() => guessMap?.invalidate(), 260);
  };
  setSize(1);
  $('#gm-bigger').addEventListener('click', () => setSize(size + 1));
  $('#gm-smaller').addEventListener('click', () => setSize(size - 1));
  $('#gm-pin').addEventListener('click', () => {
    wrap.classList.toggle('pinned');
    $('#gm-pin').classList.toggle('active', wrap.classList.contains('pinned'));
  });
  wrap.addEventListener('mouseenter', () => setTimeout(() => guessMap?.invalidate(), 260));
  $('#map-fab').addEventListener('click', () => {
    wrap.classList.add('open');
    setTimeout(() => guessMap?.invalidate(), 50);
  });
  $('#gm-close').addEventListener('click', closeMobileMap);
}

function closeMobileMap() {
  $('#guess-wrap').classList.remove('open');
}

function bindGlobalKeys() {
  window.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, dialog')) return;
    const st = game?.state;
    if (e.code === 'Space' || e.code === 'Enter') {
      if (st === 'guessing' && guessMap.guess) {
        e.preventDefault();
        submitGuess();
      } else if (st === 'result') {
        e.preventDefault();
        $('.btn-next')?.click();
      }
    } else if (st === 'guessing') {
      if (e.key === 'r' || e.key === 'R') game.view.reset();
      else if (e.key === '+' || e.key === '=') game.view.zoom(1);
      else if (e.key === '-') game.view.zoom(-1);
      else if (e.key === 'Escape') closeMobileMap();
    }
  });
}

// ───────────────────────────── bits ─────────────────────────────

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}

function confetti() {
  const c = h('canvas', { class: 'confetti' });
  document.body.append(c);
  const ctx = c.getContext('2d');
  const W = (c.width = innerWidth), H = (c.height = innerHeight);
  const colors = ['#5eead4', '#fbbf24', '#f472b6', '#60a5fa', '#a3e635', '#fff'];
  const parts = Array.from({ length: 160 }, () => ({
    x: W / 2 + (Math.random() - 0.5) * 200,
    y: H * 0.45,
    vx: (Math.random() - 0.5) * 16,
    vy: -Math.random() * 16 - 4,
    r: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    s: 5 + Math.random() * 6,
    c: colors[(Math.random() * colors.length) | 0],
  }));
  const start = performance.now();
  const frame = (now) => {
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.vy += 0.42;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    }
    if (now - start < 2600) requestAnimationFrame(frame);
    else c.remove();
  };
  requestAnimationFrame(frame);
}

bindSettings();
bindGameUi();
boot();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// handy for debugging from the console
window.__globetrot = { get game() { return game; }, db, store };
