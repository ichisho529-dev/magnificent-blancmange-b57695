// Google Maps versions of the guess map and the reveal map (used when a Google API key is set).
// Same interface as the Leaflet classes in guessmap.js.
import { db } from './data.js';
import { greatCircle, sleep } from './util.js';
import { pinIcon, flagIcon } from './guessmap.js';
import { trackMapLoad } from './store.js';

const NO_LABELS = [
  { elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative', elementType: 'geometry', stylers: [{ visibility: 'off' }] },
];
const HIDE_POI = [{ featureType: 'poi', stylers: [{ visibility: 'off' }] }, { featureType: 'transit', stylers: [{ visibility: 'off' }] }];

function baseOptions() {
  return {
    disableDefaultUI: true,
    zoomControl: true,
    gestureHandling: 'greedy',
    clickableIcons: false,
    streetViewControl: false,
    mapTypeControl: false,
    fullscreenControl: false,
    keyboardShortcuts: false,
    minZoom: 1,
    center: { lat: 20, lng: 0 },
    zoom: 2,
    styles: HIDE_POI,
  };
}

function newMap(container, extra = {}) {
  trackMapLoad();
  return new google.maps.Map(container, { ...baseOptions(), ...extra });
}

/** HTML marker (reuses the Leaflet pin markup and CSS). */
let HtmlMarker = null;
function makeMarker(map, pos, iconHtml, anchor) {
  if (!HtmlMarker) {
    HtmlMarker = class extends google.maps.OverlayView {
      constructor(p, html, a) {
        super();
        this.p = p;
        this.a = a;
        this.el = document.createElement('div');
        this.el.style.position = 'absolute';
        this.el.innerHTML = html;
      }
      onAdd() {
        this.getPanes().overlayMouseTarget.append(this.el);
      }
      draw() {
        const pt = this.getProjection()?.fromLatLngToDivPixel(new google.maps.LatLng(this.p.lat, this.p.lng));
        if (!pt) return;
        this.el.style.left = `${pt.x - this.a[0]}px`;
        this.el.style.top = `${pt.y - this.a[1]}px`;
      }
      onRemove() {
        this.el.remove();
      }
      setPosition(p) {
        this.p = p;
        this.draw();
      }
    };
  }
  const m = new HtmlMarker(pos, iconHtml, anchor);
  m.setMap(map);
  return m;
}
const guessPin = (map, pos, label = '') => makeMarker(map, pos, pinIcon('guess', label).options.html, [15, 38]);
const answerPin = (map, pos, flag) => makeMarker(map, pos, flagIcon(flag).options.html, [18, 18]);

function toBounds([[s, w], [n, e]]) {
  return new google.maps.LatLngBounds({ lat: s, lng: w }, { lat: n, lng: e });
}

export class GoogleGuessMap {
  constructor(container, onChange) {
    this.onChange = onChange;
    this.map = newMap(container);
    this.marker = null;
    this.guess = null;
    this.countryMode = false;
    this.selected = null;
    this.hover = null;
    this.map.addListener('click', (e) => {
      if (!this.countryMode) this.place({ lat: e.latLng.lat(), lng: e.latLng.lng() });
    });
  }

  _loadCountries() {
    if (this.countriesLoaded) return;
    this.countriesLoaded = true;
    const fc = { type: 'FeatureCollection', features: [...db.features.values()].map((f) => ({ ...f, id: f.id })) };
    this.map.data.addGeoJson(fc, { idPropertyName: 'a2' });
    this.map.data.setStyle((f) => {
      const id = f.getProperty('a2');
      const sel = id === this.selected;
      return {
        visible: this.countryMode,
        fillColor: sel ? '#f59e0b' : '#14b8a6',
        fillOpacity: sel ? 0.55 : id === this.hover ? 0.25 : 0.05,
        strokeColor: sel ? '#b45309' : '#0f766e',
        strokeWeight: sel ? 1.6 : 0.6,
        strokeOpacity: 0.7,
        cursor: 'pointer',
      };
    });
    this.map.data.addListener('mouseover', (e) => {
      this.hover = e.feature.getProperty('a2');
      this.map.data.setStyle(this.map.data.getStyle());
    });
    this.map.data.addListener('mouseout', () => {
      this.hover = null;
      this.map.data.setStyle(this.map.data.getStyle());
    });
    this.map.data.addListener('click', (e) => {
      if (!this.countryMode) return;
      this.selected = e.feature.getProperty('a2');
      this.map.data.setStyle(this.map.data.getStyle());
      this.guess = { lat: e.latLng.lat(), lng: e.latLng.lng(), a2: this.selected };
      this.onChange(this.guess);
    });
  }

  setMode(countryMode, bounds) {
    this.countryMode = countryMode;
    this.bounds = bounds;
    if (countryMode) this._loadCountries();
    this.map.setOptions({ styles: countryMode ? [...HIDE_POI, ...NO_LABELS] : HIDE_POI });
    if (this.countriesLoaded) this.map.data.setStyle(this.map.data.getStyle());
  }

  reset() {
    this.marker?.setMap(null);
    this.marker = null;
    this.guess = null;
    this.selected = null;
    if (this.countriesLoaded) this.map.data.setStyle(this.map.data.getStyle());
    this.map.fitBounds(toBounds(this.bounds), 0);
    this.onChange(null);
  }

  place(p) {
    const lng = ((((p.lng + 180) % 360) + 360) % 360) - 180;
    if (!this.marker) this.marker = guessPin(this.map, p);
    else this.marker.setPosition(p);
    this.guess = { lat: p.lat, lng };
    this.onChange(this.guess);
  }

  invalidate() {
    google.maps.event.trigger(this.map, 'resize');
  }
}

export class GoogleRevealMap {
  constructor(container) {
    this.container = container;
    this.map = newMap(container, { zoomControl: false });
    this.items = [];
  }

  clear() {
    for (const it of this.items) it.setMap(null);
    this.items = [];
  }

  padding() {
    const el = this.container;
    const panel = el.parentElement.querySelector('.panel');
    const w = el.clientWidth, hgt = el.clientHeight;
    if (!panel) return { top: 60, left: 40, right: 40, bottom: 40 };
    if (w <= 720) return { top: 60, left: 30, right: 30, bottom: Math.min(hgt * 0.6, panel.offsetHeight + 30) };
    const r = panel.getBoundingClientRect();
    return r.left > w / 2
      ? { top: 60, left: 50, right: w - r.left + 40, bottom: 40 }
      : { top: 60, left: 50, right: 40, bottom: hgt - r.top + 30 };
  }

  _fit(latlngs, maxZoom) {
    const b = new google.maps.LatLngBounds();
    for (const [lat, lng] of latlngs) b.extend({ lat, lng });
    this.map.fitBounds(b, this.padding());
    google.maps.event.addListenerOnce(this.map, 'idle', () => {
      if (this.map.getZoom() > maxZoom) this.map.setZoom(maxZoom);
    });
  }

  _country(a2, color) {
    const f = db.features.get(a2);
    if (!f) return;
    const layer = new google.maps.Data({ map: this.map });
    layer.addGeoJson(f);
    layer.setStyle({ fillColor: color, fillOpacity: 0.25, strokeColor: color, strokeWeight: 1.5, clickable: false });
    this.items.push(layer);
  }

  _line(pts, weight = 3) {
    const line = new google.maps.Polyline({
      map: this.map,
      path: pts.map(([lat, lng]) => ({ lat, lng })),
      geodesic: true,
      strokeOpacity: 0,
      icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.85, strokeColor: '#111827', scale: weight }, offset: '0', repeat: '12px' }],
      clickable: false,
    });
    this.items.push(line);
    return line;
  }

  async reveal(guess, answer, { country, a2Guess } = {}) {
    this.clear();
    this.invalidate();
    if (country) {
      this._country(answer.a2, '#10b981');
      if (a2Guess && a2Guess !== answer.a2) this._country(a2Guess, '#ef4444');
    }
    const flag = db.byA2.get(answer.a2)?.flag || '';
    if (!guess) {
      this.map.setCenter({ lat: answer.lat, lng: answer.lng });
      this.map.setZoom(5);
      this.items.push(answerPin(this.map, answer, flag));
      return;
    }
    const pts = greatCircle(guess, answer);
    this._fit(pts, 14);
    await sleep(250);
    this.items.push(guessPin(this.map, guess));
    const line = this._line([pts[0]]);
    const steps = 40;
    for (let i = 1; i <= steps; i++) {
      line.setPath(pts.slice(0, Math.ceil((pts.length * i) / steps)).map(([lat, lng]) => ({ lat, lng })));
      await sleep(14);
    }
    this.items.push(answerPin(this.map, answer, flag));
  }

  summary(rounds) {
    this.clear();
    this.invalidate();
    const all = [];
    rounds.forEach((r, i) => {
      const flag = db.byA2.get(r.answer.a2)?.flag || '';
      all.push([r.answer.lat, r.answer.lng]);
      this.items.push(answerPin(this.map, r.answer, flag));
      if (r.guess) {
        const pts = greatCircle(r.answer, r.guess);
        this._line(pts, 2.5);
        this.items.push(guessPin(this.map, r.guess, i + 1));
        all.push([r.guess.lat, r.guess.lng]);
      }
    });
    if (all.length) this._fit(all, 8);
  }

  invalidate() {
    google.maps.event.trigger(this.map, 'resize');
  }
}
