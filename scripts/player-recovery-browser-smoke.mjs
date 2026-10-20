// Real Edge Audio regression using synthetic media and isolated IPC; requires npm run dev.
// WB_RECOVERY_MODE=stalled checks no-progress recovery; default truncates the stream.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const rate = 8000, duration = 180, wav = Buffer.alloc(44 + rate * duration * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
const requests = [], streams = new Set();
const mode = process.env.WB_RECOVERY_MODE === 'stalled' ? 'stalled' : 'truncated';
const server = http.createServer((req, res) => {
  const start = Number(/^bytes=(\d+)-/.exec(req.headers.range || '')?.[1] || 0);
  const expired = req.url === '/expired.wav';
  requests.push({ old: expired, start });
  if (expired && start > 0) { res.writeHead(403, { 'Content-Length': 0 }); res.end(); return; }
  res.writeHead(req.headers.range ? 206 : 200, {
    'Content-Type': 'audio/wav', 'Content-Length': wav.length - start,
    'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*',
    ...(req.headers.range ? { 'Content-Range': `bytes ${start}-${wav.length - 1}/${wav.length}` } : {}),
  });
  if (expired) {
    res.write(wav.subarray(0, 44 + rate * 6 * 2));
    streams.add(res); res.on('close', () => streams.delete(res));
  } else res.end(wav.subarray(start));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const mediaBase = `http://localhost:${server.address().port}`;
const dev = process.env.WB_VITE_URL || 'http://localhost:1420';
let browser;
let page;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--no-proxy-server'] });
  page = await browser.newPage();
  // Edge's headless test profile requires permission for loopback fixture requests.
  const cdp = await page.context().newCDPSession(page);
  const { targetInfo } = await cdp.send('Target.getTargetInfo');
  await cdp.send('Browser.grantPermissions', { origin: mediaBase,
    browserContextId: targetInfo.browserContextId, permissions: ['localNetworkAccess', 'loopbackNetwork'] });
  page.on('pageerror', error => console.error('fixture pageerror:', error.message));
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
  await page.route('**/recovery-fixture', route => route.fulfill({ contentType: 'text/html',
    body: `<script type="module">import {player} from "${dev}/src/lib/player.ts"; window.fixturePlayer=player;</script>` }));
  await page.route(/\/(?:node_modules\/(?:\.vite\/deps\/@tauri-apps_api_core|@tauri-apps\/api\/core))\.js/, route => route.fulfill({ contentType: 'text/javascript',
    body: `export async function invoke(command) {
      if(command==='music_play_url') {
        window.fixtureResolves=(window.fixtureResolves||0)+1;
        return ${JSON.stringify(mediaBase)}+(window.fixtureResolves===1?'/expired.wav':'/fresh.wav');
      } return '';
    }` }));
  await page.goto(`${mediaBase}/recovery-fixture`, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForFunction(() => window.fixturePlayer, null, { timeout: 15000 });
  await page.evaluate(() => {
    const p = window.fixturePlayer; window.originalAudio = p.audio; p.audio.muted = true;
    void p.setQueue([{ id: 'fixture', source: 'netease', name: 'synthetic', artist: '', album: '', pic: '', durationMs: 180000 }], 0);
  });
  await page.waitForFunction(() => window.fixturePlayer.audio.currentTime > .2);
  await page.evaluate(() => window.fixturePlayer.seek(69));
  if (mode === 'truncated') for (const response of streams) response.destroy();
  await page.waitForFunction(() => window.fixtureResolves === 2 && !window.fixturePlayer.loading && window.fixturePlayer.audio.currentTime >= 69, null, { timeout: 30000 });
  const result = await page.evaluate(() => ({ sameAudio: window.originalAudio === window.fixturePlayer.audio,
    position: window.fixturePlayer.audio.currentTime, paused: window.fixturePlayer.audio.paused,
    error: window.fixturePlayer.error, resolves: window.fixtureResolves }));
  assert.equal(result.sameAudio, true); assert.equal(result.paused, false); assert.equal(result.error, '');
  assert.ok(result.position < 73); assert.ok(requests.some(r => r.old) && requests.some(r => !r.old));
  await page.evaluate(() => window.fixturePlayer.dispose());
  console.log(JSON.stringify({ ...result, fault: mode, syntheticOnly: true }));
} catch(error) {
  console.error(error.message);
  if (page) console.error(await page.evaluate(() => {
    const p = window.fixturePlayer;
    return p ? { error: p.error, position: p.audio.currentTime, ready: p.audio.readyState,
      mediaCode: p.audio.error?.code, loading: p.loading, resolves: window.fixtureResolves } : 'no player';
  }).catch(() => 'page unavailable'), requests);
  throw error;
}
finally {
  await browser?.close(); for (const response of streams) response.destroy(); server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
