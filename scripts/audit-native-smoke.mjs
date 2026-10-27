// Requires the isolated audit identifier, never run this against personal data.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, open, writeFile, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_UI_OUTPUT;
assert(output); await mkdir(output, { recursive: true });
const large = path.join(output, 'large-silence.wav');
const bytes = 40 * 1024 * 1024, header = Buffer.alloc(44);
header.write('RIFF'); header.writeUInt32LE(bytes + 36, 4); header.write('WAVEfmt ', 8);
header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
header.writeUInt32LE(48000, 24); header.writeUInt32LE(192000, 28); header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34);
header.write('data', 36); header.writeUInt32LE(bytes, 40);
const file = await open(large, 'w'); await file.write(header); await file.truncate(bytes + 44); await file.close();
await writeFile(path.join(output, 'probe.ps1'), 'param([string]$Marker,[string]$Report)\n@{marker=$Marker;cwd=(Get-Location).Path}|ConvertTo-Json|Set-Content -LiteralPath $Report -Encoding utf8\n');
await writeFile(path.join(output, 'shortcut.ps1'), `param([string]$Folder)
$link=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $Folder 'probe.lnk'))
$link.TargetPath=Join-Path $PSHOME 'powershell.exe'
$link.WorkingDirectory=$Folder
$link.Arguments='-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+(Join-Path $Folder 'probe.ps1')+'" -Marker "literal & ver" -Report "'+(Join-Path $Folder 'launch.json')+'"'
$link.Save()
`);
execFileSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', path.join(output, 'shortcut.ps1'), '-Folder', output], { windowsHide: true });
const browser = await chromium.connectOverCDP('http://127.0.0.1:19227');
const page = browser.contexts().flatMap(context => context.pages()).find(p => p.url().startsWith('http://localhost:1420'));
assert(page);
try {
  const fixture = name => fileURLToPath(new URL(`../src-tauri/tests/fixtures/local-audio/tone.${name}`, import.meta.url));
  const result = await page.evaluate(async ({ large, fixtures, shortcut }) => {
    const { invoke } = await import('/node_modules/@tauri-apps/api/core.js');
    const { getIdentifier } = await import('/node_modules/@tauri-apps/api/app.js');
    if (await getIdentifier() !== 'com.personal.workbench.audit20261026') throw Error('Refusing non-isolated app');
    const { player } = await import('/src/lib/player.ts');
    const { libraryTrack } = await import('/src/lib/music/library.ts');
    const { toSong } = await import('/src/lib/music/bridge.ts');
    const ensure = (value, message) => { if (!value) throw Error(message); };
    const until = async check => { const limit = Date.now() + 12000; while (!check()) { if (Date.now() > limit) throw Error('media timeout'); await new Promise(r => setTimeout(r, 50)); } };
    ensure(!player.song && !player.queue.length, 'Player must start idle');
    const originalAudio = player.audio; player.audio.muted = true;
    const before = await invoke('library_list'); const ids = new Set(before.tracks.map(t => t.id)); let created = [];
    try {
      await invoke('library_import_files', { paths: [large, ...fixtures], requestId: crypto.randomUUID() });
      created = (await invoke('library_list')).tracks.filter(t => !ids.has(t.id));
      ensure(created.length === 3, 'three synthetic imports');
      const big = created.find(t => t.canonical_path.endsWith('large-silence.wav'));
      const next = created.find(t => t.canonical_path.endsWith('.flac'));
      const keeper = created.find(t => t.canonical_path.endsWith('.mp3'));
      const song = t => toSong(libraryTrack(t));
      await player.setQueue([song(big), song(next)], 0);
      await until(() => player.audio.currentTime > .15 || !!player.error);
      ensure(!player.error && player.audio.duration > 200, 'large native audio plays through Range');
      const url = player.audio.src;
      const full = await fetch(url), head = await fetch(url, { method: 'HEAD' });
      const ranges = await Promise.all(Array.from({ length: 8 }, async () => {
        const response = await fetch(url, { headers: { Range: 'bytes=0-' } });
        return { status: response.status, bytes: (await response.arrayBuffer()).byteLength };
      }));
      ensure(full.status === 413 && head.status === 200, 'bounded full GET and metadata-only HEAD');
      ensure(ranges.every(r => r.status === 206 && r.bytes === 1024 * 1024), 'bounded concurrent ranges');
      player.remapLocalTracks({ [big.id]: keeper.id });
      ensure(player.audio === originalAudio && player.audio.src === url, 'remap preserves Audio and resource');
      player.toggle(); ensure(player.audio.paused, 'pause after remap');
      player.seek(player.audio.duration - .2); await until(() => !player.audio.seeking);
      player.toggle(); await until(() => player.song?.id === next.id && player.audio.currentTime > .1);
      ensure(!player.error && player.audio === originalAudio, 'natural ended after remap advances with same Audio');
      await invoke('launch_app', { target: shortcut, localName: 'ignored explicit shortcut name' });
      return { isolated: true, largeBytes: Number(head.headers.get('content-length')), fullGet: full.status, head: head.status, ranges, remapNaturalEnd: true, singleton: true, pauseSeekResume: true };
    } finally {
      player.clearQueue('local');
      for (const track of created) await invoke('library_remove_track', { trackId: track.id });
    }
  }, { large, fixtures: [fixture('mp3'), fixture('flac')], shortcut: path.join(output, 'probe.lnk') });
  let launch;
  for (let i = 0; i < 100; i++) {
    try { launch = JSON.parse((await readFile(path.join(output, 'launch.json'), 'utf8')).replace(/^\uFEFF/, '')); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  assert.equal(launch?.marker, 'literal & ver'); assert.equal(launch.cwd.toLowerCase(), output.toLowerCase());
  result.shortcutArgumentsAndCwd = true;
  await writeFile(path.join(output, 'report.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
} finally { await browser.close(); }
