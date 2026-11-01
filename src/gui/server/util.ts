import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { paths } from '../../core/paths.js';

/** Resolve a user-supplied path and make sure it stays inside one of the allowed roots. */
export function insideAllowed(p: string, roots = [paths.output, paths.products, paths.root]): string | null {
  const abs = path.resolve(p);
  return roots.some((r) => abs === r || abs.startsWith(r + path.sep)) ? abs : null;
}

export function openInExplorer(p: string) {
  const abs = insideAllowed(p);
  if (!abs || !fs.existsSync(abs)) return false;
  if (process.platform === 'win32') {
    const isFile = fs.statSync(abs).isFile();
    spawn('explorer.exe', isFile ? [`/select,${abs}`] : [abs], { detached: true, stdio: 'ignore' }).unref();
  } else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [fs.statSync(abs).isFile() ? path.dirname(abs) : abs], { detached: true, stdio: 'ignore' }).unref();
  return true;
}

/** Show only that a secret exists plus its last 4 characters. */
export const mask = (v?: string) => (v && v.trim() ? `••••${v.trim().slice(-4)}` : null);

export function moveToArchive(src: string, archiveRoot: string): string {
  fs.mkdirSync(archiveRoot, { recursive: true });
  const target = path.join(archiveRoot, `${path.basename(src)}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.renameSync(src, target);
  return target;
}
