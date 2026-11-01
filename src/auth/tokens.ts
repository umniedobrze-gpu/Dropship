import fs from 'node:fs';
import path from 'node:path';
import { secretsDir } from '../core/paths.js';
import { writeFileAtomic } from '../core/fsutil.js';

export interface StoredToken {
  accessToken: string;
  refreshToken?: string;
  /** epoch ms; undefined = does not expire */
  expiresAt?: number;
  refreshExpiresAt?: number;
  scope?: string;
  /** platform-specific ids (page id, ig user id, open_id, channel id…) */
  extra?: Record<string, string>;
  savedAt: string;
}

const file = (platform: string) => path.join(secretsDir(), `${platform}.json`);

export function saveToken(platform: string, t: Omit<StoredToken, 'savedAt'>) {
  fs.mkdirSync(secretsDir(), { recursive: true, mode: 0o700 });
  writeFileAtomic(file(platform), JSON.stringify({ ...t, savedAt: new Date().toISOString() }, null, 2));
  try {
    fs.chmodSync(file(platform), 0o600);
  } catch {
    /* Windows: ACLs of the user profile apply */
  }
}

export function loadToken(platform: string): StoredToken | null {
  const f = file(platform);
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, 'utf8')) as StoredToken;
}

export const tokenFile = file;
