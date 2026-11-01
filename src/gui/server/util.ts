import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { paths } from '../../core/paths.js';

/** Resolve a user-supplied path and make sure it stays inside one of the allowed roots. */
export function insideAllowed(p: string, roots = [paths.output, paths.products, paths.root]): string | null {
  const abs = path.resolve(p);
  // Windows paths are case-insensitive (D:\DROPSHIP vs d:\Dropship).
  const norm = (x: string) => (process.platform === 'win32' ? path.resolve(x).toLowerCase() : path.resolve(x));
  const a = norm(abs);
  return roots.some((r) => a === norm(r) || a.startsWith(norm(r) + path.sep)) ? abs : null;
}

/**
 * Opens the folder (a file: its folder with the file selected). Returns an error text or null.
 * A file that no longer exists (e.g. moved to _archiwum) falls back to the nearest existing folder.
 */
export function openInExplorer(p: string): string | null {
  const abs = insideAllowed(p);
  if (!abs) return `Ścieżka jest poza folderem projektu: ${p}`;
  let target = abs;
  while (!fs.existsSync(target) && path.dirname(target) !== target) target = path.dirname(target);
  if (!fs.existsSync(target) || !insideAllowed(target)) return `Nie ma takiego pliku ani folderu: ${abs}`;
  const isFile = fs.statSync(target).isFile();
  try {
    if (process.platform === 'win32') {
      // Verbatim arguments: Node would otherwise wrap "/select,<path>" in quotes when the path has
      // spaces, and explorer.exe then ignores it and opens "Documents" instead.
      const arg = isFile ? `/select,"${target}"` : `"${target}"`;
      spawn('explorer.exe', [arg], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
    } else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [isFile ? path.dirname(target) : target], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  } catch (e) {
    return `Nie udało się otworzyć eksploratora: ${(e as Error).message}`;
  }
  return null;
}

/** Show only that a secret exists plus its last 4 characters. */
export const mask = (v?: string) => (v && v.trim() ? `••••${v.trim().slice(-4)}` : null);

export function moveToArchive(src: string, archiveRoot: string): string {
  fs.mkdirSync(archiveRoot, { recursive: true });
  const target = path.join(archiveRoot, `${path.basename(src)}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.renameSync(src, target);
  return target;
}
