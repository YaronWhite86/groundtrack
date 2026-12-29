# Groundtrack

A phone web app that records labelled GPS tracks, shows them on a map and exports them as files.
Plain HTML, CSS and JavaScript: no build step, no server, no account.

## Put it on a phone

Phones only give GPS to pages on `https://`, so the folder has to be hosted. Any static host works
(GitHub Pages, Netlify, Cloudflare Pages): upload the folder as it is, with `index.html` at the top.

Then open the address on the phone and add it to the home screen (iPhone: Safari, Share, Add to Home
Screen. Android: Chrome menu, Add to Home screen). Allow location, with **precise** location on.

To try it on a computer: `npm start`, then open http://localhost:8080.

## Limits

- **The app must stay open and the screen on.** Browsers stop GPS when the phone locks or you switch
  apps. The app keeps the screen awake, and Pocket mode blacks it out and ignores touches. If GPS
  stops for over 15 seconds, the track gets a break (a new `segment`), not an invented line.
- **Recordings live only in that phone's browser.** Clearing site data deletes them, and iPhones can
  clear sites that are not on the home screen after about a week without use. Download what matters.
- Phone GPS is typically good to several metres in the open and worse near buildings or trees.
  Filter on `accuracy_m` before treating points as ground truth.
- Map images come from OpenStreetMap, so its servers see which area is viewed. Without signal the
  background is blank but recording still works. Heavy use needs another tile provider (`app.js`).

## Files

CSV and GeoJSON hold every field. GPX holds only position, altitude and time.

| Field | Meaning |
| --- | --- |
| `label`, `notes`, `recording_id` | What you typed, and a unique id per recording |
| `point_index`, `segment` | Order of the point; `segment` goes up after each break |
| `timestamp`, `timestamp_ms` | When the position was measured (UTC, and Unix milliseconds) |
| `received_at` | When the app received it, by the phone's clock (UTC) |
| `latitude`, `longitude` | WGS84 degrees, exactly as the phone reported them |
| `accuracy_m` | Phone's own estimate of horizontal error (95% confidence by the web standard) |
| `altitude_m`, `altitude_accuracy_m` | As reported by the phone; empty if unavailable |
| `heading_deg`, `speed_mps` | Direction and speed; empty when standing still or unavailable |
| `device` | Browser and phone description |

Points are not smoothed or filtered. Only repeated fixes, and old cached fixes at the start, are skipped.
Distances in the app are approximate and are not exported.

## Tests

`npm test` covers the file formats. `npm run test:e2e` simulates a walk (needs Playwright and Chromium).
