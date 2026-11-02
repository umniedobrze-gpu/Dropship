import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from './paths.js';

/** ffmpeg/ffprobe: env override → system PATH → binaries bundled with Remotion's compositor. */
function findBin(name: 'ffmpeg' | 'ffprobe'): string {
  const env = process.env[name.toUpperCase() + '_PATH'];
  if (env && fs.existsSync(env)) return env;
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.split(/\r?\n/)[0].trim();
  const nm = path.join(paths.root, 'node_modules', '@remotion');
  if (fs.existsSync(nm))
    for (const d of fs.readdirSync(nm).filter((d) => d.startsWith('compositor-'))) {
      const p = path.join(nm, d, exe);
      if (fs.existsSync(p)) return p;
    }
  throw new Error(`Nie znaleziono ${name}. Zainstaluj zależności (npm install) albo ustaw ${name.toUpperCase()}_PATH.`);
}

export const ffmpegPath = () => findBin('ffmpeg');
export const ffprobePath = () => findBin('ffprobe');

export function run(cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, windowsHide: true, env: opts.env ? { ...process.env, ...opts.env } : process.env });
    let stdout = '';
    let stderr = '';
    const timer = opts.timeoutMs ? setTimeout(() => child.kill(), opts.timeoutMs) : null;
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => {
      if (timer) clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export interface ProbeResult {
  durationMs: number;
  video?: { width: number; height: number; fps: number; codec: string };
  audio?: { codec: string; channels: number };
}

export async function probe(file: string): Promise<ProbeResult> {
  const r = await run(ffprobePath(), ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]);
  if (r.code !== 0) throw new Error(`ffprobe nie odczytał ${file}: ${r.stderr.slice(0, 300)}`);
  const j = JSON.parse(r.stdout);
  const v = j.streams?.find((s: { codec_type: string }) => s.codec_type === 'video');
  const a = j.streams?.find((s: { codec_type: string }) => s.codec_type === 'audio');
  const [num, den] = String(v?.r_frame_rate ?? '0/1').split('/').map(Number);
  return {
    durationMs: Math.round(parseFloat(j.format?.duration ?? '0') * 1000),
    video: v ? { width: v.width, height: v.height, fps: den ? num / den : 0, codec: v.codec_name } : undefined,
    audio: a ? { codec: a.codec_name, channels: a.channels } : undefined,
  };
}

export async function toMp3(input: string, output: string) {
  const r = await run(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', input, '-codec:a', 'libmp3lame', '-b:a', '192k', output]);
  if (r.code !== 0) throw new Error(`ffmpeg: konwersja do mp3 nie powiodła się: ${r.stderr.slice(0, 300)}`);
}
