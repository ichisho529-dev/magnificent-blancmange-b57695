// The guessing map (corner widget) and the reveal map.
import { db } from './data.js';
import { greatCircle, sleep } from './util.js';

// Keyless basemaps. Each list is tried in order: if a provider fails, the next one takes over.
const OSM = { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '© OpenStreetMap contributors', maxNativeZoom: 19 };
const ESRI_STREET = { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', attribution: 'Tiles © Esri', maxNativeZoom: 18 };
const ESRI_GRAY = { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', attribution: 'Tiles © Esri', maxNativeZoom: 16 };
export const BASEMAP = [OSM, ESRI_STREET];
export const BASEMAP_NOLABEL = [ESRI_GRAY, OSM];

/** A tile layer that switches to the next provider when the current one keeps failing. */
export function basemapLayer(list) {
  let i = 0, ok = 0, bad = 0;
  const layer = L.tileLayer(list[0].url, { attribution: list[0].attribution, maxNativeZoom: list[0].maxNativeZoom, maxZoom: 19, crossOrigin: false });
  const use = (j) => {
    i = j;
    ok = 0;
    bad = 0;
    layer.options.maxNativeZoom = list[i].maxNativeZoom;
    if (layer._map) layer._map.attributionControl.removeAttribution(layer.getAttribution());
    layer.options.attribution = list[i].attribution;
    if (layer._map) layer._map.attributionControl.addAttribution(list[i].attribution);
    layer.setUrl(list[i].url);
  };
  layer.on('tileload', () => ok++);
  layer.on('tileerror', () => {
    if (++bad >= 3 && ok === 0 && i < list.length - 1) use(i + 1);
  });
  layer.setList = (l) => {
    if (l === list) return;
    list = l;
    use(0);
  };
  return layer;
}

export function pinIcon(kind, label = '') {
  return L.divIcon({
    className: '',
    html: `<div class="pin pin-${kind}"><span>${label}</span></div>`,
    iconSize: [30, 40],
    iconAnchor: [15, 38],
  });
}

export function flagIcon(flag = '') {
  return L.divIcon({
    className: '',
    html: `<div class="answer-pin"><div class="answer-dot"></div><div class="answer-flag">${flag}</div></div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

export class GuessMap {
  constructor(container, onChange) {
    this.onChange = onChange;
    this.map = L.map(container, { zoomControl: false, worldCopyJump: true, attributionControl: true, minZoom: 1 });
    this.map.attributionControl.setPrefix(false);
    this.tiles = basemapLayer(BASEMAP).addTo(this.map);
    L.control.zoom({ position: 'topleft' }).addTo(this.map);
    this.marker = null;
    this.guess = null;
    this.countryMode = false;
    this.countryLayer = null;
    this.selected = null;
    this.map.on('click', (e) => this._click(e));
  }

  setMode(countryMode, bounds) {
    this.countryMode = countryMode;
    this.bounds = bounds;
    if (countryMode && !this.countryLayer) {
      const fc = { type: 'FeatureCollection', features: [...db.features.values()] };
      this.countryLayer = L.geoJSON(fc, {
        style: () => ({ color: '#0f766e', weight: 0.6, fillColor: '#14b8a6', fillOpacity: 0.04, opacity: 0.5 }),
        onEachFeature: (f, layer) => {
          layer.on('mouseover', () => {
            if (f.id !== this.selected) layer.setStyle({ fillOpacity: 0.22 });
          });
          layer.on('mouseout', () => {
            if (f.id !== this.selected) layer.setStyle({ fillOpacity: 0.04 });
          });
          layer.on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            this._selectCountry(f.id, e.latlng);
          });
          const c = db.byA2.get(f.id);
          if (c) layer.bindTooltip(`${c.flag} ${c.ja}`, { sticky: true, direction: 'top', className: 'country-tip', opacity: 1 });
        },
      });
    }
    if (countryMode) {
      this.countryLayer.addTo(this.map);
      this.tiles.setList(BASEMAP_NOLABEL);
    } else {
      this.countryLayer?.remove();
      this.tiles.setList(BASEMAP);
    }
  }

  reset() {
    this.marker?.remove();
    this.marker = null;
    this.guess = null;
    this.selected = null;
    this.countryLayer?.setStyle({ fillOpacity: 0.04, fillColor: '#14b8a6', weight: 0.6 });
    this.map.fitBounds(this.bounds, { animate: false });
    this.onChange(null);
  }

  _click(e) {
    if (this.countryMode) return;
    this.place(e.latlng);
  }

  place(latlng) {
    const ll = L.latLng(latlng.lat, ((((latlng.lng + 180) % 360) + 360) % 360) - 180);
    if (!this.marker) this.marker = L.marker(latlng, { icon: pinIcon('guess'), draggable: true }).addTo(this.map);
    else this.marker.setLatLng(latlng);
    this.marker.off('dragend').on('dragend', () => {
      const p = this.marker.getLatLng();
      this.guess = { lat: p.lat, lng: ((((p.lng + 180) % 360) + 360) % 360) - 180 };
      this.onChange(this.guess);
    });
    this.guess = { lat: ll.lat, lng: ll.lng };
    this.onChange(this.guess);
  }

  _selectCountry(a2, latlng) {
    this.selected = a2;
    this.countryLayer.eachLayer((l) => {
      const on = l.feature.id === a2;
      l.setStyle(on ? { fillOpacity: 0.55, fillColor: '#f59e0b', weight: 1.4 } : { fillOpacity: 0.04, fillColor: '#14b8a6', weight: 0.6 });
    });
    this.guess = { lat: latlng.lat, lng: latlng.lng, a2 };
    this.onChange(this.guess);
  }

  invalidate() {
    this.map.invalidateSize({ pan: false });
  }
}

/** Big map shown after a guess: draws the guess-to-answer arc and markers. */
export class RevealMap {
  constructor(container) {
    this.map = L.map(container, { zoomControl: false, worldCopyJump: false, attributionControl: true, minZoom: 1 });
    this.map.attributionControl.setPrefix(false);
    basemapLayer(BASEMAP).addTo(this.map);
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    this.layer = L.layerGroup().addTo(this.map);
  }

  clear() {
    this.layer.clearLayers();
  }

  /** Keep the drawn content clear of the floating panel that sits over this map. */
  padding() {
    const el = this.map.getContainer();
    const panel = el.parentElement.querySelector('.panel');
    const w = el.clientWidth, hgt = el.clientHeight;
    if (!panel || w <= 720) return { paddingTopLeft: [40, 60], paddingBottomRight: [40, panel ? Math.min(hgt * 0.6, panel.offsetHeight + 30) : 40] };
    const r = panel.getBoundingClientRect();
    const right = r.left > w / 2 ? w - r.left + 40 : 40;
    const bottom = r.left > w / 2 ? 40 : hgt - r.top + 30;
    return { paddingTopLeft: [50, 60], paddingBottomRight: [right, bottom] };
  }

  _wrapNear(lng, ref) {
    while (lng - ref > 180) lng -= 360;
    while (lng - ref < -180) lng += 360;
    return lng;
  }

  /** Animate a single round's reveal. */
  async reveal(guess, answer, { country, a2Guess } = {}) {
    this.clear();
    this.map.invalidateSize();
    const ans = [answer.lat, answer.lng];
    if (country) {
      const f = db.features.get(answer.a2);
      if (f) L.geoJSON(f, { style: { color: '#10b981', weight: 1.5, fillColor: '#10b981', fillOpacity: 0.25 }, interactive: false }).addTo(this.layer);
      if (a2Guess && a2Guess !== answer.a2) {
        const g = db.features.get(a2Guess);
        if (g) L.geoJSON(g, { style: { color: '#ef4444', weight: 1.5, fillColor: '#ef4444', fillOpacity: 0.25 }, interactive: false }).addTo(this.layer);
      }
    }
    const flag = db.byA2.get(answer.a2)?.flag || '';
    if (!guess) {
      this.map.setView(ans, 5, { animate: false });
      L.marker(ans, { icon: flagIcon(flag) }).addTo(this.layer);
      return;
    }
    const pts = greatCircle(guess, answer);
    const all = L.latLngBounds(pts);
    this.map.fitBounds(all, { animate: false, maxZoom: 14, ...this.padding() });
    L.marker([guess.lat, guess.lng], { icon: pinIcon('guess') }).addTo(this.layer);
    const line = L.polyline([], { color: '#111827', weight: 3, dashArray: '2 8', lineCap: 'round', opacity: 0.85 }).addTo(this.layer);
    const steps = 40;
    for (let i = 1; i <= steps; i++) {
      line.setLatLngs(pts.slice(0, Math.ceil((pts.length * i) / steps)));
      await sleep(14);
    }
    const end = pts[pts.length - 1];
    L.marker([end[0], end[1]], { icon: flagIcon(flag) }).addTo(this.layer);
  }

  /** All rounds at once, for the game summary. */
  summary(rounds) {
    this.clear();
    this.map.invalidateSize();
    const b = L.latLngBounds([]);
    rounds.forEach((r, i) => {
      const flag = db.byA2.get(r.answer.a2)?.flag || '';
      const ans = [r.answer.lat, r.answer.lng];
      b.extend(ans);
      L.marker(ans, { icon: flagIcon(flag) }).bindTooltip(`R${i + 1} ${r.answer.near}`).addTo(this.layer);
      if (r.guess) {
        const pts = greatCircle(r.answer, r.guess);
        L.polyline(pts, { color: '#111827', weight: 2.5, dashArray: '2 7', opacity: 0.8 }).addTo(this.layer);
        const end = pts[pts.length - 1];
        L.marker(end, { icon: pinIcon('guess', i + 1) }).addTo(this.layer);
        b.extend(end);
      }
    });
    if (b.isValid()) this.map.fitBounds(b, { animate: false, maxZoom: 8, ...this.padding() });
  }

  invalidate() {
    this.map.invalidateSize();
  }
}
