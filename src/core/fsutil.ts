import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Safe slug for file and folder names (Polish letters transliterated). */
export function safeName(s: string): string {
  const map: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
  return s
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (c) => map[c] ?? c)
    .normalize('NFKD')
    .replace(/[^\w-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'item';
}

/** Write via temp file + rename so a crash never leaves a half-written file. */
export function writeFileAtomic(file: string, data: string | Buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export function writeJsonAtomic(file: string, obj: unknown) {
  writeFileAtomic(file, JSON.stringify(obj, null, 2) + '\n');
}

export function readJson<T>(file: string, fallback?: T): T {
  if (!fs.existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Brak pliku: ${file}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) as T;
}

/** Move a finished temp file into place, never overwriting an existing result. */
export function moveNoOverwrite(tmp: string, target: string) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target)) throw new Error(`Plik już istnieje, nie nadpisuję: ${target}`);
  fs.renameSync(tmp, target);
}

export function tmpPathFor(target: string): string {
  return `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
}

export const exists = (p: string) => fs.existsSync(p);
