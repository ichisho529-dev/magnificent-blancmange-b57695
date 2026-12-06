// Builds geo/data/*.json from npm packages.
// Usage: npm i all-the-cities i18n-iso-countries countries-list world-atlas && node build-data.cjs <outDir>
const fs = require('fs');
const path = require('path');
const cities = require('all-the-cities');
const iso = require('i18n-iso-countries');
const { countries: CL, getEmojiFlag } = require('countries-list');
const topo = JSON.parse(JSON.stringify(require('world-atlas/countries-50m.json')));

const out = process.argv[2] || path.join(__dirname, '..', 'data');
const CAP = 300, TOP = 60;
const CAP_OVERRIDE = { JP: 1500, US: 900 };

// deterministic rng
let s = 123456789;
const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

const byCountry = new Map();
for (const c of cities) {
  if (!c.country || !CL[c.country]) continue;
  if (!byCountry.has(c.country)) byCountry.set(c.country, []);
  byCountry.get(c.country).push(c);
}
const codes = [...byCountry.keys()].sort();
const countries = codes.map(a2 => {
  const ja = iso.getName(a2, 'ja') || CL[a2].name;
  return [a2, ja, CL[a2].name, CL[a2].continent, getEmojiFlag(a2)];
});
const idx = Object.fromEntries(codes.map((c, i) => [c, i]));
const locs = [];
for (const a2 of codes) {
  const list = byCountry.get(a2).sort((a, b) => b.population - a.population);
  let pick = list.slice(0, TOP);
  const rest = list.slice(TOP);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  pick = pick.concat(rest.slice(0, (CAP_OVERRIDE[a2] || CAP) - TOP));
  for (const c of pick) {
    const [lon, lat] = c.loc.coordinates;
    locs.push([+lat.toFixed(4), +lon.toFixed(4), idx[a2], c.population, c.name]);
  }
}
fs.writeFileSync(path.join(out, 'locations.json'), JSON.stringify({ c: countries, l: locs }));

const fix = { 'Somaliland': 'SO', 'Kosovo': 'XK', 'N. Cyprus': 'CY', 'Indian Ocean Ter.': 'AU', 'Siachen Glacier': 'IN' };
for (const g of topo.objects.countries.geometries) {
  const a2 = g.id ? iso.numericToAlpha2(g.id) : fix[g.properties.name];
  g.id = a2 || null;
  g.properties = {};
}
fs.writeFileSync(path.join(out, 'countries.json'), JSON.stringify(topo));
console.log('countries', countries.length, 'locations', locs.length);
