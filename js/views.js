// The "where am I" views: satellite imagery (no key) and Mapillary street-level imagery (token).
import { destination } from './util.js';
import { trackPanorama } from './store.js';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

export class SatelliteView {
  constructor(container) {
    this.container = container;
    this.map = L.map(container, {
      zoomControl: false,
      attributionControl: true,
      worldCopyJump: false,
      zoomSnap: 0.5,
      inertia: true,
      fadeAnimation: true,
    });
    this.map.attributionControl.setPrefix(false);
    L.tileLayer(ESRI, {
      maxNativeZoom: 17,
      maxZoom: 19,
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
      crossOrigin: true,
    }).addTo(this.map);
    L.control.scale({ position: 'bottomleft', imperial: false }).addTo(this.map);
  }

  /** Satellite imagery exists everywhere; the sampled point is the answer as-is. */
  async prepare(loc) {
    return loc;
  }

  show(loc, diff, rule) {
    this.loc = loc;
    this.diff = diff;
    this.rule = rule;
    const m = this.map;
    const canMove = rule === 'move';
    const canZoom = rule !== 'nmpz';
    m.setMaxBounds(null);
    m.setMinZoom(canZoom ? diff.minZoom : diff.zoom);
    m.setMaxZoom(canZoom ? 19 : diff.zoom);
    m.setView([loc.lat, loc.lng], diff.zoom, { animate: false });
    const zoomMode = canMove ? true : 'center';
    canMove ? m.dragging.enable() : m.dragging.disable();
    m.keyboard[canMove ? 'enable' : 'disable']();
    for (const hnd of ['scrollWheelZoom', 'doubleClickZoom', 'touchZoom']) {
      m[hnd].disable();
      m.options[hnd] = zoomMode;
      if (canZoom) m[hnd].enable();
    }
    m.boxZoom.disable();
    if (canMove) {
      const r = diff.radiusKm;
      const n = destination(loc, 0, r), s = destination(loc, 180, r);
      const e = destination(loc, 90, r), w = destination(loc, 270, r);
      m.setMaxBounds(L.latLngBounds([s.lat, w.lng], [n.lat, e.lng]).pad(0.05));
      m.options.maxBoundsViscosity = 0.9;
    }
    setTimeout(() => m.invalidateSize(), 0);
  }

  zoom(delta) {
    if (this.rule === 'nmpz') return;
    this.rule === 'move' ? this.map.setZoom(this.map.getZoom() + delta) : this.map.setZoomAround(this.map.getCenter(), this.map.getZoom() + delta);
  }

  reset() {
    if (this.loc) this.map.flyTo([this.loc.lat, this.loc.lng], this.diff.zoom, { duration: 0.6 });
  }

  get canZoom() {
    return this.rule !== 'nmpz';
  }

  setVisible(v) {
    this.container.style.display = v ? '' : 'none';
    if (v) this.map.invalidateSize();
  }
}

let mapillaryLoading = null;
function loadMapillary() {
  if (window.mapillary) return Promise.resolve();
  if (mapillaryLoading) return mapillaryLoading;
  mapillaryLoading = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('../vendor/mapillary.css', import.meta.url).href;
    document.head.append(css);
    const s = document.createElement('script');
    s.src = new URL('../vendor/mapillary.js', import.meta.url).href;
    s.onload = () => resolve();
    s.onerror = () => {
      mapillaryLoading = null;
      reject(new Error('Mapillary ビューアを読み込めませんでした'));
    };
    document.head.append(s);
  });
  return mapillaryLoading;
}

export class MapillaryView {
  constructor(container, token) {
    this.container = container;
    this.token = token;
    this.viewer = null;
  }

  async search(lat, lng, half) {
    const bbox = [lng - half, lat - half, lng + half, lat + half].map((x) => x.toFixed(6)).join(',');
    const url = `https://graph.mapillary.com/images?access_token=${encodeURIComponent(this.token)}&fields=id,computed_geometry,geometry,is_pano&bbox=${bbox}&limit=60`;
    const r = await fetch(url);
    if (r.status === 401 || r.status === 403) throw new Error('Mapillary トークンが無効です（設定を確認してください）');
    if (!r.ok) return [];
    const j = await r.json();
    return j.data || [];
  }

  /** Find a street-level image near the sampled location; returns the answer (the image's own position) or null. */
  async prepare(loc, rng) {
    for (const half of [0.004, 0.015, 0.04]) {
      let imgs;
      try {
        imgs = await this.search(loc.lat, loc.lng, half);
      } catch (e) {
        if (/トークン/.test(e.message)) throw e;
        continue;
      }
      if (!imgs.length) continue;
      const panos = imgs.filter((i) => i.is_pano);
      const pick = (panos.length ? panos : imgs)[Math.floor(rng() * (panos.length || imgs.length))];
      const g = (pick.computed_geometry || pick.geometry).coordinates;
      return { ...loc, lat: g[1], lng: g[0], imageId: pick.id };
    }
    return null;
  }

  async show(loc, diff, rule) {
    await loadMapillary();
    this.loc = loc;
    this.rule = rule;
    const canMove = rule === 'move';
    if (!this.viewer) {
      this.viewer = new mapillary.Viewer({
        accessToken: this.token,
        container: this.container,
        imageId: loc.imageId,
        component: { cover: false, bearing: true, zoom: true, sequence: canMove, direction: canMove, keyboard: canMove, spatial: false, image: true },
      });
    } else {
      await this.viewer.moveTo(loc.imageId).catch(() => {});
    }
    const v = this.viewer;
    for (const c of ['sequence', 'direction', 'keyboard']) {
      try {
        canMove ? v.activateComponent(c) : v.deactivateComponent(c);
      } catch {}
    }
    try {
      const pointer = v.getComponent('pointer');
      for (const k of ['scrollZoom', 'touchZoom', 'dragPan']) {
        const handler = pointer[k];
        if (!handler) continue;
        rule !== 'nmpz' ? handler.enable() : handler.disable();
      }
    } catch {}
    try {
      rule === 'nmpz' ? v.deactivateComponent('zoom') : v.activateComponent('zoom');
    } catch {}
    v.resize();
  }

  zoom(delta) {
    if (!this.viewer || this.rule === 'nmpz') return;
    this.viewer.getZoom().then((z) => this.viewer.setZoom(Math.max(0, Math.min(3, z + delta))));
  }

  reset() {
    if (this.viewer && this.loc) this.viewer.moveTo(this.loc.imageId).catch(() => {});
  }

  get canZoom() {
    return this.rule !== 'nmpz';
  }

  setVisible(v) {
    this.container.style.display = v ? '' : 'none';
    if (v && this.viewer) this.viewer.resize();
  }
}

let googleLoading = null;
export function loadGoogle(key) {
  if (window.google?.maps?.StreetViewPanorama) return Promise.resolve();
  if (googleLoading) return googleLoading;
  googleLoading = new Promise((resolve, reject) => {
    window.__gmReady = () => resolve();
    window.gm_authFailure = () => {
      const e = new Error('Google APIキーが無効です（Maps JavaScript API の有効化・請求先・ウェブサイト制限を確認してください）');
      window.__gmAuthError = e;
      reject(e);
    };
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&language=ja&callback=__gmReady`;
    s.async = true;
    s.onerror = () => {
      googleLoading = null;
      reject(new Error('Google マップを読み込めませんでした'));
    };
    document.head.append(s);
  });
  return googleLoading;
}

/** Google Street View (needs the player's own Maps JavaScript API key). */
export class GoogleStreetView {
  constructor(container, key) {
    this.container = container;
    this.key = key;
    this.pano = null;
  }

  _find(location, radius) {
    const sv = (this.sv ||= new google.maps.StreetViewService());
    const S = google.maps.StreetViewSource;
    return new Promise((resolve) => {
      sv.getPanorama(
        { location, radius, source: (S && (S.GOOGLE || S.OUTDOOR)) || undefined, preference: google.maps.StreetViewPreference?.NEAREST },
        (data, status) => resolve(status === 'OK' ? data : null)
      );
    });
  }

  async prepare(loc) {
    await loadGoogle(this.key);
    if (window.__gmAuthError) throw window.__gmAuthError;
    for (const radius of [800, 6000]) {
      const data = await this._find({ lat: loc.lat, lng: loc.lng }, radius);
      if (window.__gmAuthError) throw window.__gmAuthError;
      if (data?.location?.pano) {
        const ll = data.location.latLng;
        return { ...loc, lat: ll.lat(), lng: ll.lng(), panoId: data.location.pano };
      }
    }
    return null;
  }

  async show(loc, diff, rule, rng = Math.random) {
    await loadGoogle(this.key);
    this.loc = loc;
    this.rule = rule;
    this.heading = Math.floor(rng() * 360);
    const canMove = rule === 'move';
    const opts = {
      pano: loc.panoId,
      pov: { heading: this.heading, pitch: 0 },
      zoom: 0,
      addressControl: false,
      showRoadLabels: false,
      linksControl: canMove,
      clickToGo: canMove,
      keyboardShortcuts: canMove,
      scrollwheel: rule !== 'nmpz',
      disableDoubleClickZoom: rule === 'nmpz',
      zoomControl: false,
      panControl: false,
      fullscreenControl: false,
      enableCloseButton: false,
      motionTracking: false,
      motionTrackingControl: false,
      imageDateControl: false,
    };
    if (!this.pano) this.pano = new google.maps.StreetViewPanorama(this.container, opts);
    else {
      this.pano.setOptions(opts);
      this.pano.setPano(loc.panoId);
      this.pano.setPov(opts.pov);
      this.pano.setZoom(0);
    }
    this.pano.setVisible(true);
    trackPanorama();
    document.getElementById('game').classList.toggle('lock-view', rule === 'nmpz');
  }

  zoom(delta) {
    if (!this.pano || this.rule === 'nmpz') return;
    this.pano.setZoom(Math.max(0, Math.min(4, this.pano.getZoom() + delta)));
  }

  reset() {
    if (!this.pano || !this.loc) return;
    this.pano.setPano(this.loc.panoId);
    this.pano.setPov({ heading: this.heading, pitch: 0 });
    this.pano.setZoom(0);
  }

  get canZoom() {
    return this.rule !== 'nmpz';
  }

  setVisible(v) {
    this.container.style.display = v ? '' : 'none';
    if (!v) document.getElementById('game').classList.remove('lock-view');
    if (v && this.pano) google.maps.event.trigger(this.pano, 'resize');
  }
}
