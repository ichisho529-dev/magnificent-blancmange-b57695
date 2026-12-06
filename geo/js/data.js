// Location data, map definitions and location sampling.
import { haversine, destination } from './util.js';

export const MAPS = [
  { id: 'world', name: '世界', sub: '246の国と地域', test: () => true, proj: 'world' },
  { id: 'japan', name: '日本', sub: '北海道から沖縄まで', test: (l, c) => c.a2 === 'JP' },
  { id: 'europe', name: 'ヨーロッパ', sub: '石畳と畑のパッチワーク', test: (l, c) => c.cont === 'EU' && !(c.a2 === 'RU' && l.lng > 60) },
  { id: 'asia', name: 'アジア', sub: '砂漠から熱帯雨林まで', test: (l, c) => c.cont === 'AS' || (c.a2 === 'RU' && l.lng > 60) },
  { id: 'namerica', name: '北アメリカ', sub: 'カリブ海と中米を含む', test: (l, c) => c.cont === 'NA' },
  { id: 'samerica', name: '南アメリカ', sub: 'アンデスとアマゾン', test: (l, c) => c.cont === 'SA' },
  { id: 'africa', name: 'アフリカ', sub: 'サハラからケープまで', test: (l, c) => c.cont === 'AF' },
  { id: 'oceania', name: 'オセアニア', sub: '豪州と太平洋の島々', test: (l, c) => c.cont === 'OC', bounds: [[-47, 108], [2, 192]] },
  { id: 'usa', name: 'アメリカ合衆国', sub: '50州すべて', test: (l, c) => c.a2 === 'US' },
  { id: 'metro', name: '世界の大都市', sub: '人口100万人以上・入門向け', test: (l) => l.pop >= 1e6, proj: 'world' },
];

export const DIFFICULTY = {
  easy: { label: 'かんたん', zoom: 13, minZoom: 10, radiusKm: 40 },
  normal: { label: 'ふつう', zoom: 15, minZoom: 13, radiusKm: 12 },
  hard: { label: 'むずかしい', zoom: 17, minZoom: 15, radiusKm: 3 },
};

export const RULES = {
  move: { label: '移動あり', desc: '自由に移動・ズーム' },
  nomove: { label: '移動なし', desc: 'ズームのみ' },
  nmpz: { label: 'NMPZ', desc: '移動もズームも不可' },
};

export const TIMES = [0, 180, 120, 60, 30];

export const db = {
  countries: [], // {a2, ja, en, cont, flag}
  byA2: new Map(),
  locs: [], // {lat, lng, ci, pop, name}
  topo: null,
  features: new Map(), // a2 -> GeoJSON feature (merged)
  land: null,
  borders: null,
};

export async function loadData(onProgress) {
  const base = new URL('../data/', import.meta.url);
  let done = 0;
  const tick = () => onProgress && onProgress(++done / 2);
  const [locs, topo] = await Promise.all([
    fetch(new URL('locations.json', base)).then((r) => r.json()).then((j) => (tick(), j)),
    fetch(new URL('countries.json', base)).then((r) => r.json()).then((j) => (tick(), j)),
  ]);
  db.countries = locs.c.map(([a2, ja, en, cont, flag]) => ({ a2, ja, en, cont, flag }));
  for (const c of db.countries) db.byA2.set(c.a2, c);
  db.locs = locs.l.map(([lat, lng, ci, pop, name]) => ({ lat, lng, ci, pop, name }));
  db.topo = topo;

  const geoms = topo.objects.countries.geometries;
  const groups = new Map();
  for (const g of geoms) {
    if (!g.id) continue;
    if (!groups.has(g.id)) groups.set(g.id, []);
    groups.get(g.id).push(g);
  }
  for (const [a2, gs] of groups) {
    const geometry = topojson.merge(topo, gs);
    db.features.set(a2, { type: 'Feature', id: a2, properties: { a2 }, geometry });
  }
  db.land = topojson.merge(topo, geoms);
  db.borders = topojson.mesh(topo, topo.objects.countries, (a, b) => a !== b);
}

export function countryOf(loc) {
  return db.countries[loc.ci];
}

/** Which country polygon contains a point (lat/lng)? Returns a2 or null. */
export function countryAt(lat, lng) {
  const p = [lng, lat];
  for (const [a2, f] of db.features) {
    if (d3.geoContains(f, p)) return a2;
  }
  return null;
}

function quantile(sorted, q) {
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

const poolCache = new Map();

/**
 * Locations of a map, grouped by country, with the geometry
 * needed for scoring (size) and framing (bounds).
 */
export function pool(map, { needPolygon = false } = {}) {
  const key = map.id + (needPolygon ? ':p' : '');
  if (poolCache.has(key)) return poolCache.get(key);
  const groups = new Map();
  const lats = [], lngs = [];
  for (const l of db.locs) {
    const c = db.countries[l.ci];
    if (!map.test(l, c)) continue;
    if (needPolygon && !db.features.has(c.a2)) continue;
    if (!groups.has(c.a2)) groups.set(c.a2, []);
    groups.get(c.a2).push(l);
    lats.push(l.lat);
    lngs.push(l.lng);
  }
  lats.sort((a, b) => a - b);
  lngs.sort((a, b) => a - b);
  const q = (arr, v) => quantile(arr, v);
  const bounds = map.bounds || (map.proj === 'world'
    ? [[-56, -168], [72, 180]]
    : [[q(lats, 0.02), q(lngs, 0.02)], [q(lats, 0.98), q(lngs, 0.98)]]);
  const sw = { lat: q(lats, 0.005), lng: q(lngs, 0.005) };
  const ne = { lat: q(lats, 0.995), lng: q(lngs, 0.995) };
  const size = Math.min(14916.862, Math.max(250, haversine(sw, ne)));
  const entries = [...groups.entries()].map(([a2, list]) => ({
    a2,
    list,
    weight: Math.sqrt(list.length),
    popW: list.map((l) => Math.pow(Math.max(l.pop, 1000), 0.25)),
  }));
  const total = entries.reduce((s, e) => s + e.weight, 0);
  const p = { map, entries, total, bounds, size, count: lats.length };
  poolCache.set(key, p);
  return p;
}

function pickWeighted(rng, items, weights, total) {
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

/** Draw a random place from a pool. The point is jittered around a town so it isn't the exact centre. */
export function sampleLocation(p, rng) {
  const e = pickWeighted(rng, p.entries, p.entries.map((x) => x.weight), p.total);
  const wTotal = e.popW.reduce((s, x) => s + x, 0);
  const base = pickWeighted(rng, e.list, e.popW, wTotal);
  const country = db.countries[base.ci];
  const radius = Math.min(6, 0.6 + Math.sqrt(base.pop) / 350);
  const feature = db.features.get(country.a2);
  let pt = { lat: base.lat, lng: base.lng };
  for (let i = 0; i < 6; i++) {
    const cand = destination(base, rng() * 360, radius * Math.sqrt(rng()));
    if (!feature || d3.geoContains(feature, [cand.lng, cand.lat])) {
      pt = cand;
      break;
    }
  }
  return { lat: pt.lat, lng: pt.lng, a2: country.a2, near: base.name, pop: base.pop };
}
