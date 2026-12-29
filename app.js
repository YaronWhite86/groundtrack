import * as db from './db.js';
import { GAP_MS, toPoint, distance, segments, medianAccuracy, preview, FORMATS, fileName } from './track.js';

const $ = (id) => document.getElementById(id);
const L = window.L;
const TAPE = '#ff5a1f', INK = '#141210';

// ---------- small helpers ----------
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), z = (v) => String(v).padStart(2, '0');
  return h ? `${h}:${z(Math.floor(s / 60) % 60)}:${z(s % 60)}` : `${Math.floor(s / 60)}:${z(s % 60)}`;
};
const length = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`);
const acc = (m) => (m === null || m === undefined ? '–' : `±${m < 10 ? m.toFixed(1) : Math.round(m)} m`);
const when = (ms) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const count = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

let toastTimer;
function toast(text, ms = 7000) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, ms);
}
const guard = (fn) => async (...a) => {
  try { return await fn(...a); }
  catch (e) { console.error(e); toast(`Something went wrong: ${e.message}`); }
};
function show(id) {
  for (const v of ['home', 'recording', 'detail']) $(v).hidden = v !== id;
}

// ---------- map ----------
function makeMap(id) {
  const map = L.map(id, { preferCanvas: true, zoomSnap: 0.5, maxZoom: 21 }).setView([20, 0], 2);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxNativeZoom: 19, maxZoom: 21,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  return map;
}
const ll = (p) => [p.latitude, p.longitude];
const line = () => L.polyline([], { color: TAPE, weight: 5, interactive: false });

// ---------- recording ----------
let live = null; // the recording in progress
let wake = null;

async function keepAwake() {
  if (!live || document.visibilityState !== 'visible' || (wake && !wake.released)) return;
  try {
    wake = await navigator.wakeLock.request('screen');
    if (!live) { wake.release(); wake = null; }
  } catch {
    if (live && !live.warned) {
      live.warned = true;
      toast('This phone will not let the app keep the screen on. Set auto-lock to a longer time before you walk.', 12000);
    }
  }
}

function watch() {
  if (live.watchId !== undefined) navigator.geolocation.clearWatch(live.watchId);
  live.watchId = navigator.geolocation.watchPosition(onFix, onGeoError,
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}

async function begin(recording, points = []) {
  if (live) return;
  if (!window.isSecureContext || !navigator.geolocation) {
    toast('GPS needs a secure page. Open this app from an https:// address.', 12000);
    return;
  }
  live = {
    recording, points,
    segment: points.length ? points.at(-1).segment + 1 : 0,
    // earlier walking time, when a recording is resumed after an interruption
    before: points.length ? points.at(-1).received - recording.startedAt : 0,
    since: Date.now(), dist: distance(points), fixes: 0, failed: false, follow: true,
  };
  show('recording');
  $('rec-label').textContent = recording.label;
  $('rec-status').textContent = 'Finding GPS…';
  live.map = makeMap('rec-map');
  live.map.on('dragstart', () => { live.follow = false; $('recentre').hidden = false; });
  $('recentre').hidden = true;
  live.lines = new Map();
  for (const s of segments(points)) live.lines.set(s[0].segment, line().setLatLngs(s.map(ll)).addTo(live.map));
  live.timer = setInterval(tick, 1000);
  tick();
  // Must run straight from the tap, before any await, or iOS may not ask for permission.
  watch();
  keepAwake();
  navigator.storage?.persist?.().catch(() => {});
  try { await db.saveRecording(recording); }
  catch (e) { storageFailed(e); }
}

function storageFailed(e) {
  console.error(e);
  if (!live || live.failed) return;
  live.failed = true;
  toast('The phone could not save to its storage. Stop now and download this recording before closing the app.', 20000);
}

function onFix(pos) {
  if (!live) return;
  const now = Date.now(), last = live.points.at(-1);
  // Phones often answer first with an old cached position. Skip those at the start.
  if (!live.fixes && now - live.since < GAP_MS && now - pos.timestamp > 10000) return;
  if (last && last.t === pos.timestamp) return;

  if (last && live.fixes && now - last.received > GAP_MS) {
    live.segment++;
    toast(`No GPS for ${clock(now - last.received)}. The track has a break there.`);
  }
  const p = toPoint(pos, {
    rec: live.recording.id, seq: last ? last.seq + 1 : 0, segment: live.segment, received: now,
  });
  live.points.push(p);
  live.fixes++;
  db.savePoints([p]).catch(storageFailed);

  if (!live.lines.has(p.segment)) live.lines.set(p.segment, line().addTo(live.map));
  live.lines.get(p.segment).addLatLng(ll(p));
  if (!live.dot) {
    live.halo = L.circle(ll(p), { radius: 1, stroke: false, fillColor: INK, fillOpacity: 0.12, interactive: false }).addTo(live.map);
    live.dot = L.circleMarker(ll(p), { radius: 9, color: '#fff', weight: 3, fillColor: INK, fillOpacity: 1, interactive: false }).addTo(live.map);
    live.map.setView(ll(p), 18);
  }
  live.dot.setLatLng(ll(p)).bringToFront();
  live.halo.setLatLng(ll(p)).setRadius(p.accuracy ?? 1);
  if (live.follow) live.map.panTo(ll(p));
  tick();
}

function onGeoError(e) {
  if (!live) return;
  if (e.code === 1) {
    const had = live.points.length;
    toast('Location is blocked. Allow location for this site in your phone\'s browser settings, with precise location on, then start again.', 15000);
    if (had) $('rec-status').textContent = 'Location blocked';
    else guard(stop)(true);
  } else if (!live.fixes) $('rec-status').textContent = 'Still finding GPS…';
}

function tick() {
  if (!live) return;
  const { points } = live, p = points.at(-1), now = Date.now();
  const elapsed = live.before + now - live.since;
  // Recomputing the whole distance is cheap but not every second for hours: do it on new points.
  if (live.counted !== points.length) {
    live.counted = points.length;
    if (points.length % 5 === 0 || points.length < 50) live.dist = distance(points);
  }
  $('rec-time').textContent = clock(elapsed);
  $('rec-dist').textContent = length(live.dist);
  $('rec-points').textContent = points.length.toLocaleString();
  if (live.fixes) {
    const quiet = now - p.received;
    $('rec-acc').textContent = acc(p.accuracy);
    $('rec-status').textContent = quiet > GAP_MS ? `No GPS for ${clock(quiet)}`
      : p.accuracy > 100 ? 'Weak GPS. Is precise location on?' : 'Recording';
  }
  if (!$('pocket-screen').hidden) {
    $('pocket-info').textContent = `${$('rec-status').textContent}\n${clock(elapsed)}, ${count(points.length, 'point')}`;
  }
}

async function finish(recording, points) {
  if (!points.length) { await db.removeRecording(recording.id); return false; }
  recording.endedAt = recording.endedAt || points.at(-1).received;
  Object.assign(recording, {
    pointCount: points.length, distance: distance(points), preview: preview(points),
  });
  await db.savePoints(points); // rewrites any point whose first save failed
  await db.saveRecording(recording);
  return true;
}

async function stop(quiet) {
  const done = live;
  if (!done) return;
  if (!quiet) $('toast').hidden = true;
  live = null;
  navigator.geolocation.clearWatch(done.watchId);
  clearInterval(done.timer);
  wake?.release().catch(() => {});
  wake = null;
  lockPocket(false);
  done.map.remove();
  done.recording.endedAt = Date.now();
  let kept = true;
  try { kept = await finish(done.recording, done.points); }
  catch (e) {
    console.error(e);
    // Storage is broken, but the points are still in memory: show them so they can be downloaded.
    await openDetail(done.recording, done.points);
    toast('This recording could not be saved on the phone. Download it now, before closing the app.', 30000);
    return;
  }
  if (kept) { history.pushState(null, '', `#${done.recording.id}`); await openDetail(done.recording, done.points); }
  else {
    if (!quiet) toast('No GPS points arrived, so nothing was saved. Try again outdoors.');
    await openHome();
  }
}

document.addEventListener('visibilitychange', () => {
  if (!live || document.visibilityState !== 'visible') return;
  keepAwake();
  watch(); // iOS can silently drop the watch while the app is in the background
  tick();
});

// ---------- pocket mode: black, touch-proof screen that stays on ----------
function lockPocket(on) {
  $('pocket-screen').hidden = !on;
  $('unlock').classList.remove('held');
  if (on) { keepAwake(); tick(); }
}
let holding;
const hold = (e) => {
  if (e.type === 'keydown' && (e.repeat || !['Enter', ' '].includes(e.key))) return;
  $('unlock').classList.add('held');
  clearTimeout(holding);
  holding = setTimeout(() => lockPocket(false), 1200);
};
const letGo = () => { clearTimeout(holding); $('unlock').classList.remove('held'); };
for (const t of ['pointerdown', 'keydown']) $('unlock').addEventListener(t, hold);
for (const t of ['pointerup', 'pointerleave', 'pointercancel', 'keyup', 'blur']) $('unlock').addEventListener(t, letGo);
$('pocket-screen').addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- downloads ----------
function save(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const FILES = [
  ['geojson', 'GeoJSON', 'Every field. Opens in mapping tools'],
  ['csv', 'CSV', 'Every field. One row per point'],
  ['gpx', 'GPX', 'Position, altitude and time only'],
];
function fileButtons(recording, points) {
  const build = (ext) => ({
    name: fileName(recording.label, recording.startedAt, ext),
    type: FORMATS[ext].type,
    text: FORMATS[ext].make([{ recording, points }]),
  });
  $('files').replaceChildren(...FILES.map(([ext, title, about]) => {
    const row = el('div', {}, el('p', {}, el('strong', { textContent: title }), el('span', { textContent: about })));
    let can = false;
    try { can = navigator.canShare?.({ files: [new File(['x'], `x.${ext}`, { type: FORMATS[ext].type })] }); } catch { /* no sharing */ }
    if (can) {
      row.append(el('button', { textContent: 'Share', ariaLabel: `Share ${title}`, onclick: async () => {
        const f = build(ext);
        try { await navigator.share({ files: [new File([f.text], f.name, { type: f.type })] }); }
        catch (e) { if (e.name !== 'AbortError') toast('Sharing did not work here. Use Download instead.'); }
      } }));
    }
    row.append(el('button', { className: 'dark', textContent: 'Download', ariaLabel: `Download ${title}`, onclick: () => {
      const f = build(ext);
      save(f.name, f.type, f.text);
    } }));
    return row;
  }));
}

// ---------- one recording ----------
let detail = null;

async function openDetail(recording, points) {
  closeDetail();
  show('detail');
  scrollTo(0, 0);
  const map = makeMap('det-map');
  detail = { recording, map };
  $('det-when').textContent = when(recording.startedAt);
  $('det-label').value = recording.label;
  $('det-notes').value = recording.notes || '';

  const segs = segments(points);
  $('det-stats').replaceChildren(...[
    ['Duration', clock(recording.endedAt - recording.startedAt)],
    ['Distance', length(distance(points))],
    ['Points', points.length.toLocaleString()],
    ['Accuracy', acc(medianAccuracy(points))],
  ].map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
  $('det-gaps').hidden = segs.length < 2;
  $('det-gaps').textContent = `The track has ${count(segs.length - 1, 'break')} where no GPS arrived. Points on each side have different segment numbers in the file.`;
  fileButtons(recording, points);

  for (const s of segs) line().setLatLngs(s.map(ll)).addTo(map);
  let ring;
  points.forEach((p, i) => {
    const end = i === points.length - 1, edge = end || i === 0;
    const m = L.circleMarker(ll(p), edge
      ? { radius: 9, weight: 3, color: end ? '#fff' : INK, fillColor: end ? INK : '#fff', fillOpacity: 1 }
      : { radius: 4, weight: 1.5, color: '#fff', fillColor: TAPE, fillOpacity: 1 }).addTo(map);
    m.bindPopup(() => {
      const d = el('div');
      const put = (t) => d.append(el('div', { textContent: t }));
      put(`${i === 0 ? 'Start, ' : end ? 'End, ' : ''}point ${p.seq}`);
      put(new Date(p.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      put(`${p.latitude.toFixed(6)}, ${p.longitude.toFixed(6)}`);
      put(`Accuracy ${acc(p.accuracy)}`);
      if (p.altitude !== null) put(`Altitude ${p.altitude.toFixed(1)} m`);
      return d;
    });
    m.on('popupopen', () => {
      ring?.remove();
      ring = L.circle(ll(p), { radius: p.accuracy ?? 0, weight: 1, color: INK, fillOpacity: 0.08, interactive: false }).addTo(map);
    });
    m.on('popupclose', () => ring?.remove());
  });
  if (points.length) map.fitBounds(L.latLngBounds(points.map(ll)), { padding: [36, 36], maxZoom: 19, animate: false });
}
function closeDetail() { detail?.map.remove(); detail = null; }

$('det-label').addEventListener('change', guard(async () => {
  if (!detail) return;
  detail.recording.label = $('det-label').value.trim() || detail.recording.label;
  $('det-label').value = detail.recording.label;
  await db.saveRecording(detail.recording);
}));
// Saved as you type: closing the app on a phone does not fire "change".
$('det-notes').addEventListener('input', guard(async () => {
  if (!detail) return;
  detail.recording.notes = $('det-notes').value;
  await db.saveRecording(detail.recording);
}));
$('delete').onclick = guard(async () => {
  const { recording } = detail;
  $('confirm-text').textContent = `Delete “${recording.label}” and its GPS points from this phone? This can't be undone.`;
  $('confirm').returnValue = 'no';
  $('confirm').showModal();
  await new Promise((r) => $('confirm').addEventListener('close', r, { once: true }));
  if ($('confirm').returnValue !== 'yes') return;
  await db.removeRecording(recording.id);
  goHome();
});

// ---------- home ----------
let all = [];

async function openHome() {
  closeDetail();
  show('home');
  all = await db.listRecordings();
  if (live) return;
  $('labels').replaceChildren(...[...new Set(all.map((r) => r.label))].map((value) => el('option', { value })));
  $('interrupted').replaceChildren(...all.filter((r) => !r.endedAt).map((r) => el('div', {},
    el('p', { textContent: `“${r.label}” from ${when(r.startedAt)} was cut off before you stopped it. Everything up to then is saved.` }),
    el('div', { className: 'pair' },
      el('button', { textContent: 'Resume', onclick: guard(async () => begin(r, await db.getPoints(r.id))) }),
      el('button', { textContent: 'Finish it', onclick: guard(async () => {
        if (await finish(r, await db.getPoints(r.id))) location.hash = r.id;
        else { toast('It had no GPS points, so it was removed.'); await openHome(); }
      }) })))));
  $('all').hidden = !all.some((r) => r.endedAt);
  $('search').hidden = all.length < 6;
  if ($('search').hidden) $('search').value = '';
  drawList();
}

function shape(r) {
  const pts = r.preview || [], k = Math.cos(((pts[0]?.[0] || 0) * Math.PI) / 180);
  const xs = pts.map((p) => p[1] * k), ys = pts.map((p) => -p[0]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, z = 44 / (Math.max(w, h) || 1);
  const d = pts.map((p, i) => `${i && pts[i - 1][2] === p[2] ? 'L' : 'M'}${(32 + (xs[i] - x0 - w / 2) * z).toFixed(1)} ${(32 + (ys[i] - y0 - h / 2) * z).toFixed(1)}`).join('');
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

function drawList() {
  const q = $('search').value.trim().toLowerCase();
  const rows = all.filter((r) => r.endedAt && `${r.label} ${r.notes || ''}`.toLowerCase().includes(q));
  $('list').replaceChildren(...(rows.length ? rows.map((r) => el('li', {}, el('a', { href: `#${r.id}` }, shape(r),
    el('div', {}, el('strong', { textContent: r.label }),
      el('span', { textContent: `${when(r.startedAt)}. ${clock(r.endedAt - r.startedAt)}, ${length(r.distance)}, ${count(r.pointCount, 'point')}` })))))
    : [el('li', { className: 'empty', textContent: q ? 'No recordings match that search.' : 'Your finished recordings will be listed here, each with its map and files.' })]));
}
$('search').addEventListener('input', drawList);

$('start').addEventListener('submit', (e) => {
  e.preventDefault();
  const now = Date.now();
  const label = $('label').value.trim() || `Recording ${when(now)}`;
  $('label').value = '';
  document.activeElement?.blur();
  guard(begin)({
    id: `r${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    label, notes: '', startedAt: now, endedAt: null, device: navigator.userAgent,
  });
});
$('stop').onclick = guard(() => stop());
$('pocket').onclick = () => lockPocket(true);
$('recentre').onclick = () => {
  live.follow = true;
  $('recentre').hidden = true;
  if (live.dot) live.map.panTo(live.dot.getLatLng());
};
$('all-go').onclick = guard(async () => {
  const ext = $('all-format').value, items = [];
  for (const recording of all.filter((r) => r.endedAt)) items.push({ recording, points: await db.getPoints(recording.id) });
  save(fileName('all-recordings', Date.now(), ext), FORMATS[ext].type, FORMATS[ext].make(items));
});

// ---------- navigation ----------
const goHome = () => { history.pushState(null, '', location.pathname + location.search); return route(); };
$('back').onclick = () => goHome();

const route = guard(async () => {
  if (live) return; // never leave a recording by accident
  const id = location.hash.slice(1);
  const r = id && await db.getRecording(id);
  if (r?.endedAt) await openDetail(r, await db.getPoints(id));
  else await openHome();
});
addEventListener('popstate', route);
addEventListener('beforeunload', (e) => { if (live) e.preventDefault(); });
route();

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Offline use is not available', e));
}
