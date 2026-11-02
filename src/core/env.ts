import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

/**
 * Keys live in .env (panel: Ustawienia → Klucze w .env). .env.local is read too — tools such as
 * `npx @elevenlabs/cli onboard` write their key there. Values already set in the process win,
 * then .env.local, then .env. Paths are absolute (the project root), not the current directory.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ENV_FILES = ['.env.local', '.env'].map((f) => path.join(ROOT, f));

export function loadEnv() {
  for (const f of ENV_FILES) if (fs.existsSync(f)) dotenv.config({ path: f, override: false });
}

/** Merged view of the env files (for the panel's status), .env.local first. */
export function readEnvFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of [...ENV_FILES].reverse()) if (fs.existsSync(f)) Object.assign(out, dotenv.parse(fs.readFileSync(f)));
  return out;
}

loadEnv();
