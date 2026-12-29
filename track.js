// Pure functions: turning GPS fixes into points, summaries and export files.

// A silence longer than this starts a new segment, so that no line is drawn
// (or distance counted) across ground that was never actually recorded.
export const GAP_MS = 15000;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const iso = (ms) => new Date(ms).toISOString();

// Browser GeolocationPosition -> stored point. Values are kept exactly as reported.
export function toPoint(pos, { rec, seq, segment, received }) {
  const c = pos.coords;
  return {
    rec, seq, segment,
    t: pos.timestamp,
    received,
    latitude: c.latitude,
    longitude: c.longitude,
    accuracy: num(c.accuracy),
    altitude: num(c.altitude),
    altitudeAccuracy: num(c.altitudeAccuracy),
    heading: num(c.heading),
    speed: num(c.speed),
  };
}

export function metres(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.latitude - a.latitude) * r) / 2) ** 2 +
    Math.cos(a.latitude * r) * Math.cos(b.latitude * r) *
    Math.sin(((b.longitude - a.longitude) * r) / 2) ** 2;
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function segments(points) {
  const out = [];
  let id;
  for (const p of points) {
    if (!out.length || p.segment !== id) { out.push([]); id = p.segment; }
    out.at(-1).push(p);
  }
  return out;
}

// Approximate: movement smaller than the likely GPS wobble is not counted.
export function distance(points) {
  let total = 0;
  for (const seg of segments(points)) {
    let from = seg[0];
    for (const p of seg) {
      const d = metres(from, p);
      if (d > Math.max(3, Math.min(p.accuracy ?? 0, 30) / 2)) { total += d; from = p; }
    }
  }
  return total;
}

export function medianAccuracy(points) {
  const a = points.map((p) => p.accuracy).filter((v) => v !== null).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

// A few dozen points, enough to draw the shape in the list.
export function preview(points, max = 80) {
  const step = Math.max(1, points.length / max);
  const out = [];
  for (let i = 0; i < points.length; i += step) {
    const p = points[Math.floor(i)];
    out.push([p.latitude, p.longitude, p.segment]);
  }
  const l = points.at(-1);
  if (l) out.push([l.latitude, l.longitude, l.segment]);
  return out;
}

const row = (recording, p) => ({
  label: recording.label,
  recording_id: recording.id,
  point_index: p.seq,
  segment: p.segment,
  timestamp: iso(p.t),
  timestamp_ms: Math.round(p.t),
  received_at: iso(p.received),
  latitude: p.latitude,
  longitude: p.longitude,
  accuracy_m: p.accuracy,
  altitude_m: p.altitude,
  altitude_accuracy_m: p.altitudeAccuracy,
  heading_deg: p.heading,
  speed_mps: p.speed,
});

const info = (r) => ({
  label: r.label,
  recording_id: r.id,
  notes: r.notes || '',
  started_at: iso(r.startedAt),
  ended_at: r.endedAt ? iso(r.endedAt) : null,
  device: r.device || '',
});

// Every exporter takes [{ recording, points }], so one file can hold many recordings.
export function toGeoJSON(items) {
  const features = [];
  for (const { recording, points } of items) {
    const lines = segments(points).filter((s) => s.length > 1)
      .map((s) => s.map((p) => [p.longitude, p.latitude]));
    features.push({
      type: 'Feature',
      geometry: lines.length ? { type: 'MultiLineString', coordinates: lines } : null,
      properties: { kind: 'track', ...info(recording), point_count: points.length },
    });
    for (const p of points) {
      const { latitude, longitude, ...rest } = row(recording, p);
      const coordinates = [longitude, latitude];
      if (p.altitude !== null) coordinates.push(p.altitude);
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates },
        properties: { kind: 'point', ...rest },
      });
    }
  }
  return JSON.stringify({ type: 'FeatureCollection', features });
}

const COLUMNS = ['label', 'recording_id', 'point_index', 'segment', 'timestamp', 'timestamp_ms',
  'received_at', 'latitude', 'longitude', 'accuracy_m', 'altitude_m', 'altitude_accuracy_m',
  'heading_deg', 'speed_mps', 'notes', 'device'];

export function toCSV(items) {
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = [COLUMNS.join(',')];
  for (const { recording, points } of items) {
    const { notes, device } = info(recording);
    for (const p of points) {
      const r = { ...row(recording, p), notes, device };
      lines.push(COLUMNS.map((c) => cell(r[c])).join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
}

const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const xml = (s) => String(s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/[&<>"']/g, (c) => ENT[c]);

// GPX has no standard field for accuracy, speed or heading: use CSV or GeoJSON for those.
export function toGPX(items) {
  const trk = ({ recording: r, points }) => `<trk><name>${xml(r.label)}</name>` +
    (r.notes ? `<desc>${xml(r.notes)}</desc>` : '') +
    segments(points).map((s) => '<trkseg>' + s.map((p) =>
      `<trkpt lat="${p.latitude}" lon="${p.longitude}">` +
      (p.altitude !== null ? `<ele>${p.altitude}</ele>` : '') +
      `<time>${iso(p.t)}</time></trkpt>`).join('\n') + '</trkseg>').join('\n') + '</trk>';
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<gpx version="1.1" creator="Groundtrack" xmlns="http://www.topografix.com/GPX/1/1">\n' +
    items.map(trk).join('\n') + '\n</gpx>\n';
}

export const FORMATS = {
  geojson: { make: toGeoJSON, type: 'application/geo+json' },
  csv: { make: toCSV, type: 'text/csv' },
  gpx: { make: toGPX, type: 'application/gpx+xml' },
};

export function fileName(label, ms, ext) {
  const d = new Date(ms);
  const z = (n) => String(n).padStart(2, '0');
  const slug = label.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${slug || 'recording'}_${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_` +
    `${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.${ext}`;
}
