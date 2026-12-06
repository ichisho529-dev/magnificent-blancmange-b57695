// Spinning, draggable orthographic globe for the title screen (canvas + d3-geo).
import { db } from './data.js';

export class Globe {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.rot = [-20, -18, 0];
    this.vel = 0.06;
    this.running = false;
    this.pins = []; // [{lat,lng,color}]
    this.lights = [];
    this.proj = d3.geoOrthographic().clipAngle(90).precision(0.6);
    this.path = d3.geoPath(this.proj, this.ctx);
    this.graticule = d3.geoGraticule10();
    this._bindDrag();
    this._resize = this.resize.bind(this);
    window.addEventListener('resize', this._resize);
    this.resize();
    // a sparse sample of towns rendered as "city lights"
    const step = Math.max(1, Math.floor(db.locs.length / 1800));
    for (let i = 0; i < db.locs.length; i += step) this.lights.push([db.locs[i].lng, db.locs[i].lat]);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const radius = Math.min(r.width, r.height) * 0.46;
    this.proj.scale(radius).translate([r.width / 2, r.height / 2]);
    this.draw();
  }

  _bindDrag() {
    let last = null;
    const down = (e) => {
      last = [e.clientX, e.clientY];
      this.dragging = true;
      this.canvas.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      if (!last) return;
      const k = 70 / this.proj.scale();
      const dx = e.clientX - last[0], dy = e.clientY - last[1];
      this.rot[0] += dx * k * 4;
      this.rot[1] = Math.max(-80, Math.min(80, this.rot[1] - dy * k * 4));
      this.vel = Math.max(-1.2, Math.min(1.2, dx * k * 1.2));
      last = [e.clientX, e.clientY];
      if (!this.running) this.draw();
    };
    const up = () => {
      last = null;
      this.dragging = false;
    };
    this.canvas.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      if (!this.dragging) {
        this.rot[0] += this.vel;
        this.vel += (0.06 - this.vel) * 0.02;
      }
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  draw() {
    const { ctx, proj, path, w, h } = this;
    if (!w) return;
    proj.rotate(this.rot);
    ctx.clearRect(0, 0, w, h);
    const [cx, cy] = proj.translate();
    const r = proj.scale();

    // atmosphere glow
    const glow = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.25);
    glow.addColorStop(0, 'rgba(80,200,255,0.35)');
    glow.addColorStop(1, 'rgba(80,200,255,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.25, 0, Math.PI * 2);
    ctx.fill();

    // ocean
    const ocean = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
    ocean.addColorStop(0, '#16426b');
    ocean.addColorStop(1, '#06162b');
    ctx.fillStyle = ocean;
    ctx.beginPath();
    path({ type: 'Sphere' });
    ctx.fill();

    ctx.beginPath();
    path(this.graticule);
    ctx.strokeStyle = 'rgba(140,200,255,0.08)';
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // land
    ctx.beginPath();
    path(db.land);
    const land = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    land.addColorStop(0, '#2f7d5b');
    land.addColorStop(1, '#1b4a3c');
    ctx.fillStyle = land;
    ctx.fill();

    ctx.beginPath();
    path(db.borders);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 0.5;
    ctx.stroke();

    // city lights (only the visible hemisphere)
    const rot = proj.rotate();
    const centre = [-rot[0], -rot[1]];
    ctx.fillStyle = 'rgba(255,220,140,0.85)';
    for (const p of this.lights) {
      if (d3.geoDistance(p, centre) > 1.5) continue;
      const xy = proj(p);
      ctx.fillRect(xy[0] - 0.7, xy[1] - 0.7, 1.4, 1.4);
    }

    for (const pin of this.pins) {
      const p = [pin.lng, pin.lat];
      if (d3.geoDistance(p, centre) > 1.55) continue;
      const [x, y] = proj(p);
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = pin.color || '#ffcc33';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // terminator-ish shading for depth
    const shade = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.45, r * 0.2, cx, cy, r * 1.02);
    shade.addColorStop(0, 'rgba(255,255,255,0.08)');
    shade.addColorStop(0.6, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,10,0.55)');
    ctx.fillStyle = shade;
    ctx.beginPath();
    path({ type: 'Sphere' });
    ctx.fill();
  }
}

/** Draw a small preview of a map region on a canvas (used on the map cards). */
export function drawRegion(canvas, pool, highlightA2s) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 160, hgt = canvas.clientHeight || 90;
  canvas.width = w * dpr;
  canvas.height = hgt * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const [[s, wl], [n, e]] = pool.bounds;
  const world = pool.map.proj === 'world';
  const proj = world ? d3.geoEqualEarth() : d3.geoMercator().rotate([-(wl + e) / 2, 0]);
  const frame = world
    ? { type: 'Sphere' }
    : { type: 'MultiPoint', coordinates: [[wl, s], [e, n], [wl, n], [e, s]] };
  proj.fitExtent([[6, 6], [w - 6, hgt - 6]], frame);
  const path = d3.geoPath(proj, ctx);
  ctx.clearRect(0, 0, w, hgt);
  ctx.beginPath();
  path(db.land);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fill();
  ctx.fillStyle = 'rgba(94,234,212,0.75)';
  for (const a2 of highlightA2s) {
    const f = db.features.get(a2);
    if (!f) continue;
    ctx.beginPath();
    path(f);
    ctx.fill();
  }
  if (pool.map.id === 'metro') {
    ctx.beginPath();
    path(db.land);
    ctx.fillStyle = 'rgba(94,234,212,0.25)';
    ctx.fill();
    ctx.fillStyle = '#fde68a';
    for (const e2 of pool.entries) for (const l of e2.list) {
      const xy = proj([l.lng, l.lat]);
      if (xy) ctx.fillRect(xy[0] - 1, xy[1] - 1, 2, 2);
    }
  }
}
