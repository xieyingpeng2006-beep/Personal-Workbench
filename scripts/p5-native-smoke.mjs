// Run against a freshly started dev window with CDP enabled. Imports only the
// repository's synthetic fixtures, removes its own rows, and never reads accounts.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.connectOverCDP('http://127.0.0.1:19227');
const page = browser.contexts().flatMap(context => context.pages()).find(page => page.url().startsWith('http://localhost:1420'));
assert(page, 'dev window is required');
try {
  const paths = ['mp3', 'flac', 'ogg'].map(ext => fileURLToPath(new URL(`../src-tauri/tests/fixtures/local-audio/tone.${ext}`, import.meta.url)));
  const result = await page.evaluate(async paths => {
    const { invoke } = await import('/node_modules/@tauri-apps/api/core.js');
    const { player } = await import('/src/lib/player.ts');
    const { libraryTrack } = await import('/src/lib/music/library.ts');
    const { toSong } = await import('/src/lib/music/bridge.ts');
    if (player.song || player.queue.length) throw Error('Use a fresh idle player for this smoke test');
    const originalAudio = player.audio, muted = originalAudio.muted;
    const before = await invoke('library_list');
    const existing = new Set(before.tracks.map(track => track.id));
    const created = [];
    let playlistId;
    const ensure = (value, message) => { if (!value) throw Error(message); };
    const until = async check => {
      const start = Date.now();
      while (!check()) { if (Date.now() - start > 10000) throw Error('audio progress timeout'); await new Promise(resolve => setTimeout(resolve, 50)); }
    };
    try {
      player.audio.muted = true;
      const imported = await invoke('library_import_files', { paths: [...paths, paths[0] + '.ncm'], requestId: crypto.randomUUID() });
      ensure(imported.persisted && imported.track_count === 3, 'three files must persist');
      ensure(imported.skipped_count === 1 && imported.warnings[0].includes('检测到加密格式文件'), 'encrypted warning');
      const after = await invoke('library_list');
      created.push(...after.tracks.filter(track => !existing.has(track.id)));
      ensure(created.length === 3 && after.roots.length === before.roots.length, 'files must not import a folder');
      const songs = created.map(track => toSong(libraryTrack(track)));
      const added = await invoke('playlist_add', { id: null, name: 'P5 native smoke fixture', songs });
      playlistId = added.id;
      const items = await invoke('playlist_items', { id: playlistId, requestId: crypto.randomUUID() });
      ensure(added.persisted && items.length === 3 && items.every(item => item.valid), 'playlist batch');
      const playback = [];
      for (const song of songs) {
        await player.setQueue([song], 0);
        await until(() => player.audio.currentTime > 0.12 || !!player.error);
        ensure(!player.error && player.audio.duration > 2, 'native codec playback');
        const url = player.audio.src;
        const range = await fetch(url, { headers: { Range: 'bytes=0-63' } });
        ensure(range.status === 206 && (await range.arrayBuffer()).byteLength === 64, 'asset Range');
        player.toggle();
        ensure(player.audio.paused, 'pause');
        player.seek(1.25);
        await until(() => !player.audio.seeking);
        ensure(Math.abs(player.audio.currentTime - 1.25) < 0.1, 'seek');
        player.toggle();
        await until(() => player.audio.currentTime > 1.4);
        ensure(player.audio === originalAudio && player.audio.src === url, 'singleton and resume URL');
        playback.push({ format: created.find(track => track.id === song.id).canonical_path.split('.').pop(), range: range.status, duration: player.audio.duration, seek: true, resume: true });
        player.clearQueue('local');
      }
      return { imported: created.length, encryptedSkipped: imported.skipped_count, playlistItems: items.length, singleton: true, playback };
    } finally {
      player.clearQueue('local'); player.audio.muted = muted;
      if (playlistId) await invoke('playlist_delete', { id: playlistId });
      for (const track of created) await invoke('library_remove_track', { trackId: track.id });
      const final = await invoke('library_list');
      ensure(final.tracks.length === before.tracks.length && final.roots.length === before.roots.length, 'fixture cleanup');
      window.dispatchEvent(new Event('wb-playlists-changed'));
    }
  }, paths);
  console.log(JSON.stringify(result, null, 2));
} finally { await browser.close(); }
