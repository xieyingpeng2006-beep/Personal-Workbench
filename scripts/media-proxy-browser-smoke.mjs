// Started by the ignored Rust fixture test; never uses the user's app/profile/accounts.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.newPage();
  const result = await page.evaluate(async url => {
    const audio = new Audio(url);
    audio.muted = true;
    const wait = event => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(`${event} timed out`)), 10000);
      audio.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
      audio.addEventListener('error', () => { clearTimeout(timer); reject(Error(`audio ${audio.error?.code}`)); }, { once: true });
    });
    try {
      const loaded = wait('loadedmetadata');
      audio.load(); await loaded; await audio.play();
      await new Promise(resolve => setTimeout(resolve, 250));
      const progressed = audio.currentTime > 0;
      audio.pause();
      const seeked = wait('seeked'); audio.currentTime = 7; await seeked;
      const position = audio.currentTime, paused = audio.paused;
      await audio.play(); await new Promise(resolve => setTimeout(resolve, 150));
      return { progressed, duration: audio.duration, position, paused, resumed: audio.currentTime > position };
    } finally { audio.pause(); audio.removeAttribute('src'); audio.load(); }
  }, process.env.WB_MEDIA_FIXTURE_URL);
  assert(result.progressed && result.resumed && result.paused);
  assert(Math.abs(result.duration - 10) < 0.01 && Math.abs(result.position - 7) < 0.1);
  console.log(JSON.stringify(result));
} finally { await browser.close(); }
