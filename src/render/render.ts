import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { loadConfig } from '../core/config.js';
import { paths } from '../core/paths.js';
import { logger } from '../core/logger.js';
import { emit } from '../core/events.js';
import { probe } from '../core/media.js';
import { ErrorCode, PipelineError } from '../core/errors.js';
import type { Product } from '../core/product.js';
import type { VideoProps } from '../shared/types.js';

const log = logger('render');

/**
 * Remotion serves assets from one public dir, so for each product we stage
 * media + voice-overs + music into .cache/public/<product>/ and bundle once.
 */
export async function prepareBundle(product: Product, voiceFiles: string[]): Promise<{ serveUrl: string; music?: string }> {
  const cfg = loadConfig().video;
  const pub = path.join(paths.cache, 'public', product.id);
  fs.rmSync(pub, { recursive: true, force: true });
  for (const sub of ['media', 'audio', 'music']) fs.mkdirSync(path.join(pub, sub), { recursive: true });
  for (const m of product.media) fs.copyFileSync(m.abs, path.join(pub, 'media', m.file));
  for (const v of voiceFiles) fs.copyFileSync(v, path.join(pub, 'audio', path.basename(v)));

  let music: string | undefined;
  const musicDir = path.resolve(paths.root, cfg.musicDir);
  const tracks = fs.existsSync(musicDir) ? fs.readdirSync(musicDir).filter((f) => /\.(mp3|wav|m4a|aac|ogg)$/i.test(f)) : [];
  if (tracks.length) {
    const pick = tracks[Math.floor(Math.random() * tracks.length)];
    fs.copyFileSync(path.join(musicDir, pick), path.join(pub, 'music', pick));
    music = `music/${pick}`;
  } else log.warn(`Brak muzyki w ${musicDir} — filmy bez podkładu`);

  log.info('Bundluję kompozycję Remotion…');
  const serveUrl = await bundle({
    entryPoint: path.join(paths.root, 'src', 'remotion', 'index.ts'),
    publicDir: pub,
    outDir: path.join(paths.cache, 'bundle', product.id),
    onProgress: () => undefined,
  });
  return { serveUrl, music };
}

export async function renderVideo(serveUrl: string, props: VideoProps, outFile: string, label: string, meta?: { product: string; video: number; attempt: number }): Promise<void> {
  // Optional: use an existing Chrome/Chromium instead of Remotion's downloaded headless shell.
  const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE || null;
  const composition = await selectComposition({ serveUrl, id: 'ProductVideo', inputProps: props, browserExecutable });
  let lastPct = -1;
  await renderMedia({
    serveUrl,
    composition,
    inputProps: props,
    codec: 'h264',
    audioCodec: 'aac',
    outputLocation: outFile,
    overwrite: true,
    concurrency: Math.max(1, Math.floor(os.cpus().length / (2 * Math.max(1, loadConfig().video.renderParallel)))),
    chromiumOptions: { gl: 'angle' },
    browserExecutable,
    onProgress: ({ progress }) => {
      if (meta) emit('render.progress', { ...meta, pct: Math.round(progress * 100) });
      const pct = Math.floor(progress * 10) * 10;
      if (pct !== lastPct) {
        lastPct = pct;
        log.info(`${label}: ${pct}%`);
      }
    },
  });
}

export interface QaReport {
  ok: boolean;
  problems: string[];
  width?: number;
  height?: number;
  fps?: number;
  durationMs?: number;
  expectedMs: number;
  hasAudio: boolean;
}

/** ffprobe QA: resolution, frame rate, duration vs. voice-over, audio track present. */
export async function qaVideo(file: string, expectedMs: number): Promise<QaReport> {
  const cfg = loadConfig().video;
  const problems: string[] = [];
  if (!fs.existsSync(file)) return { ok: false, problems: ['plik nie istnieje'], expectedMs, hasAudio: false };
  const p = await probe(file);
  if (!p.video) problems.push('brak ścieżki wideo');
  if (p.video && (p.video.width !== cfg.width || p.video.height !== cfg.height)) problems.push(`rozdzielczość ${p.video.width}x${p.video.height}, oczekiwano ${cfg.width}x${cfg.height}`);
  if (p.video && Math.abs(p.video.fps - cfg.fps) > 0.5) problems.push(`fps ${p.video.fps.toFixed(2)}, oczekiwano ${cfg.fps}`);
  if (!p.audio) problems.push('brak ścieżki dźwiękowej');
  // Rounding up to whole frames adds < 1 frame; tolerance comes from config.
  if (Math.abs(p.durationMs - expectedMs) > cfg.durationToleranceMs) problems.push(`długość ${p.durationMs} ms, oczekiwano ${expectedMs} ms (audio + ogon ${cfg.tailMs} ms)`);
  return { ok: problems.length === 0, problems, width: p.video?.width, height: p.video?.height, fps: p.video?.fps, durationMs: p.durationMs, expectedMs, hasAudio: !!p.audio };
}

export function assertQa(r: QaReport) {
  if (!r.ok) throw new PipelineError(ErrorCode.QA, `QA nie przeszło: ${r.problems.join('; ')}`);
}
