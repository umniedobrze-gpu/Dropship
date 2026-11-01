import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Optional folder overrides from config.json → paths.{output,products} (read raw: config.ts depends on this module).
function configured(key: 'output' | 'products', fallback: string): string {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8').replace(/^﻿/, ''));
    const v = raw?.paths?.[key];
    if (typeof v === 'string' && v.trim()) return path.resolve(ROOT, v.trim());
  } catch {
    /* config errors are reported by loadConfig */
  }
  return fallback;
}

const OUTPUT = configured('output', path.join(ROOT, 'output'));
const PRODUCTS = configured('products', path.join(ROOT, 'products'));

export const paths = {
  root: ROOT,
  config: path.join(ROOT, 'config.json'),
  state: path.join(ROOT, 'state.json'),
  prompts: path.join(ROOT, 'prompts'),
  products: PRODUCTS,
  output: OUTPUT,
  logs: path.join(ROOT, 'logs'),
  cache: path.join(ROOT, '.cache'),
  python: path.join(ROOT, 'python'),
  assets: path.join(ROOT, 'assets'),
  productMedia: (p: string) => path.join(PRODUCTS, p, 'media'),
  out: (p: string, ...rest: string[]) => path.join(OUTPUT, p, ...rest),
};

/** Tokens and sessions live outside the repo. */
export function secretsDir(): string {
  return process.env.SECRETS_DIR && process.env.SECRETS_DIR.trim()
    ? path.resolve(process.env.SECRETS_DIR)
    : path.join(os.homedir(), '.dropship-secrets');
}
