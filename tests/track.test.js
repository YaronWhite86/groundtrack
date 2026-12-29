import test from 'node:test';
import assert from 'node:assert/strict';
import { toPoint, metres, distance, segments, toGeoJSON, toCSV, toGPX, fileName, medianAccuracy, preview } from '../track.js';

const T = Date.UTC(2026, 0, 2, 3, 4, 5);
const pt = (seq, lat, lon, segment = 0, extra = {}) => toPoint(
  { timestamp: T + seq * 1000, coords: { latitude: lat, longitude: lon, accuracy: 4, altitude: null, altitudeAccuracy: null, heading: NaN, speed: 0, ...extra } },
  { rec: 'r1', seq, segment, received: T + seq * 1000 + 50 });
const recording = { id: 'r1', label: 'A "north", <field>', notes: 'x & y', startedAt: T, endedAt: T + 9000, device: 'ua' };
const points = [pt(0, 10, 20), pt(1, 10.001, 20), pt(2, 11, 20, 1, { altitude: 5.5 }), pt(3, 11.001, 20, 1)];
const items = [{ recording, points }];

test('missing sensor values become null, zero stays zero', () => {
  assert.equal(points[0].heading, null);
  assert.equal(points[0].speed, 0);
});
test('distance skips gaps between segments and ignores wobble', () => {
  assert.ok(Math.abs(metres(points[0], points[1]) - 111.2) < 0.2);
  assert.ok(Math.abs(distance(points) - 222.4) < 0.4);
  assert.equal(distance([pt(0, 10, 20), pt(1, 10.00001, 20), pt(2, 10, 20)]), 0);
  assert.equal(distance([]), 0);
});
test('segments', () => assert.deepEqual(segments(points).map((s) => s.length), [2, 2]));
test('median accuracy', () => { assert.equal(medianAccuracy(points), 4); assert.equal(medianAccuracy([]), null); });
test('preview is bounded and keeps the last point', () => {
  const many = Array.from({ length: 5000 }, (_, i) => pt(i, 10 + i / 1e5, 20));
  const p = preview(many);
  assert.ok(p.length <= 82);
  assert.equal(p.at(-1)[0], many.at(-1).latitude);
});
test('GeoJSON has lon,lat order, label on every feature, split lines', () => {
  const g = JSON.parse(toGeoJSON(items));
  assert.equal(g.features.length, 5);
  assert.deepEqual(g.features[0].geometry.coordinates, [[[20, 10], [20, 10.001]], [[20, 11], [20, 11.001]]]);
  assert.deepEqual(g.features[3].geometry.coordinates, [20, 11, 5.5]);
  assert.ok(g.features.every((f) => f.properties.label === recording.label));
  assert.equal(g.features[1].properties.timestamp, '2026-01-02T03:04:05.000Z');
});
test('CSV quotes labels', () => {
  const lines = toCSV(items).trim().split('\r\n');
  assert.equal(lines.length, 5);
  assert.ok(lines[1].startsWith('"A ""north"", <field>",r1,0,0,2026-01-02T03:04:05.000Z,'));
});
test('GPX escapes text and keeps segments', () => {
  const x = toGPX(items);
  assert.ok(x.includes('<name>A &quot;north&quot;, &lt;field&gt;</name><desc>x &amp; y</desc>'));
  assert.equal(x.match(/<trkseg>/g).length, 2);
  assert.equal(x.match(/<ele>/g).length, 1);
});
test('file names are safe', () => {
  assert.match(fileName('a/b: ../c é', T, 'csv'), /^a-b-c-é_2026-\d\d-\d\d_\d{6}\.csv$/);
  assert.match(fileName('///', T, 'csv'), /^recording_/);
});
