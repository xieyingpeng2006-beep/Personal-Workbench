// First-frame and resize checks use computed geometry, not only inline target coordinates.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { installAgentFixture } from './agent-browser-fixture.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_UI_OUTPUT; assert(output); await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const report = { scenarios: [], errors: [] };
try {
  for (const [width, height] of [[1440, 900], [960, 640]]) for (const dark of [false, true]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript(installAgentFixture, { dark });
    await context.addInitScript(() => {
      localStorage.setItem('wb_agent_open', '0'); localStorage.setItem('wb_chat_channel', 'api');
      localStorage.setItem('wb_pet_pos', JSON.stringify({ x: 8, y: 64 }));
      window.__petFrames = [];
      const frame = () => {
        const el = document.querySelector('.pet-wrap');
        if (el && !el.classList.contains('moving')) {
          const rect = el.getBoundingClientRect(), target = new DOMMatrix(el.style.transform);
          window.__petFrames.push({ x: rect.x, y: rect.y, tx: target.m41, ty: target.m42 });
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    const page = await context.newPage(); page.on('pageerror', e => report.errors.push(e.message));
    const nav = page.getByRole('navigation', { name: '主入口' });
    const enter = async () => {
      await nav.getByRole('button', { name: 'Agent', exact: true }).click();
      await page.locator('.pet-wrap').waitFor();
    };
    const geometry = () => page.locator('.pet-wrap').evaluate(el => {
      const r = el.getBoundingClientRect(); return { x: r.x, y: r.y };
    });
    const checkFrames = async () => {
      await page.waitForFunction(() => window.__petFrames.length > 2);
      const frames = await page.evaluate(() => window.__petFrames.splice(0));
      assert(frames.every(f => Math.abs(f.x - f.tx) < .1 && Math.abs(f.y - f.ty) < .1), 'Pet must be at its target on every rendered frame');
      return frames.length;
    };
    const shot = name => page.screenshot({ path: `${output}/${dark ? 'dark' : 'light'}-${width}-${name}.png` });
    await page.goto(process.env.WB_UI_URL || 'http://127.0.0.1:1423'); await enter();
    const initial = { x: width - 328, y: Math.round(height * .55 - 300 * 9 / 32) };
    assert.deepEqual(await geometry(), initial);
    let frames = await checkFrames(); await shot('initial');
    await nav.getByRole('button', { name: '设置', exact: true }).click(); await enter();
    frames += await checkFrames(); assert.deepEqual(await geometry(), initial);
    await page.setViewportSize({ width: width - 120, height: height - 80 });
    await page.waitForFunction(w => document.querySelector('.pet-wrap').style.transform.includes(`${w - 328}px`), width - 120);
    frames += await checkFrames(); await shot('resized');
    await page.setViewportSize({ width, height });
    await page.waitForFunction(w => document.querySelector('.pet-wrap').style.transform.includes(`${w - 328}px`), width);
    const pet = page.locator('.pet-video:visible').first(), rect = await pet.boundingBox();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2); await page.mouse.down();
    await page.mouse.move(rect.x + rect.width / 2 - 180, rect.y + rect.height / 2 - 100, { steps: 8 }); await page.mouse.up();
    const manual = await geometry(); assert.notDeepEqual(manual, initial);
    await nav.getByRole('button', { name: '设置', exact: true }).click(); await enter();
    frames += await checkFrames(); assert.deepEqual(await geometry(), manual); await shot('manual-retained');
    await page.reload(); await enter(); frames += await checkFrames(); assert.deepEqual(await geometry(), initial); await shot('restart');
    report.scenarios.push({ width, height, dark, frames, firstFrameAndResizeStable: true, manualRetained: true, restartReset: true });
    await context.close();
  }
  assert.deepEqual(report.errors, []);
} catch (error) { report.failure = String(error); throw error; }
finally { await writeFile(output + '/report.json', JSON.stringify(report, null, 2)); await browser.close(); }
console.log(JSON.stringify(report, null, 2));
