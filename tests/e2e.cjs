// Walks a simulated phone round a block. Needs Playwright with Chromium.
// Set SHOTS=<folder> to save screenshots.
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const server = http.createServer((q, s) => {
  const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': types[path.extname(f)] || 'text/plain' });
  s.end(fs.readFileSync(f));
});
const tile = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#f2efe9" stroke="#fff" stroke-width="14"/></svg>';

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, permissions: ['geolocation'], geolocation: { latitude: 51.5, longitude: -0.12, accuracy: 6 } });
  const tiles = (c) => c.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: tile }));
  await tiles(ctx);
  ctx.setDefaultTimeout(8000);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (n) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) }); };
  const points = async (n) => page.waitForFunction((n) => +document.getElementById('rec-points').textContent >= n, n);
  let made = 0;
  const walk = async (n) => {
    for (let i = 0; i < n; i++, made++) {
      const a = made / 24 * 2 * Math.PI;
      await ctx.setGeolocation({ latitude: 51.5 + 0.0006 * Math.sin(a), longitude: -0.12 + 0.0012 * Math.cos(a), accuracy: 6 });
      await page.waitForTimeout(120);
    }
  };

  await page.goto(base);
  await page.waitForSelector('.empty');
  await shot('1-home-empty');
  await page.fill('#label', 'North field, perimeter');
  await page.click('.big');
  await points(1); await walk(12); await points(10);
  await shot('2-recording');

  // pocket mode ignores taps, opens on a long hold
  await page.click('#pocket');
  await page.click('#unlock');
  assert(await page.isVisible('#pocket-screen'));
  await page.hover('#unlock'); await page.mouse.down(); await page.waitForTimeout(1400); await page.mouse.up();
  assert(await page.isHidden('#pocket-screen'));

  // the app is killed mid-walk, then resumed
  const before = +(await page.textContent('#rec-points'));
  page.on('dialog', (d) => d.accept());
  await page.reload();
  await page.getByText('Resume').waitFor();
  await shot('3-interrupted');
  await page.getByText('Resume').click();
  await walk(12); await points(before + 8);
  await page.click('#stop');
  await page.waitForSelector('#files button');
  await page.waitForTimeout(500);
  assert.match(await page.textContent('#det-gaps'), /1 break /);
  await shot('4-detail');

  const get = async (sel) => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]);
    return { name: d.suggestedFilename(), text: fs.readFileSync(await d.path(), 'utf8') };
  };
  const csv = await get('[aria-label="Download CSV"]');
  assert.match(csv.name, /^North-field-perimeter_.*\.csv$/);
  const total = +(await page.textContent('#det-stats div:nth-child(3) dd'));
  assert.equal(csv.text.trim().split('\r\n').length, total + 1);
  assert(total >= 20, `only ${total} points`);
  const geo = JSON.parse((await get('[aria-label="Download GeoJSON"]')).text);
  assert.equal(geo.features[0].geometry.coordinates.length, 2);
  assert((await get('[aria-label="Download GPX"]')).text.includes('<trkpt'));

  // rename and notes survive a reload, also offline
  await page.fill('#det-label', 'North field <b>'); await page.fill('#det-notes', 'phone in hand');
  await page.locator('#det-notes').blur();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('#files button');
  assert.equal(await page.inputValue('#det-label'), 'North field <b>');
  assert.equal(await page.inputValue('#det-notes'), 'phone in hand');
  await ctx.setOffline(false);

  await page.click('#back');
  await page.waitForSelector('#list a');
  await shot('5-home');
  await page.selectOption('#all-format', 'csv');
  assert((await get('#all-go')).text.includes('phone in hand'));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);

  await page.click('#list a');
  await page.click('#delete'); await page.click('#confirm [value=yes]');
  await page.waitForSelector('.empty');

  // location refused
  const ctx2 = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
  await tiles(ctx2);
  ctx2.setDefaultTimeout(8000);
  const p2 = await ctx2.newPage();
  await p2.goto(base); await p2.waitForSelector('.empty'); await p2.click('.big');
  await p2.waitForFunction(() => /blocked/.test(document.getElementById('toast').textContent) && !document.getElementById('home').hidden);

  assert.deepEqual(errors, []);
  await browser.close(); server.close();
  console.log('e2e passed');
})().catch((e) => { console.error(e); process.exit(1); });
