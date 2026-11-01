import { initLogFile, logger } from '../core/logger.js';
import { authMeta, authTiktok, authYoutube } from '../auth/platforms.js';
import { tokenFile } from '../auth/tokens.js';

const log = logger('auth');
const platform = process.argv[2];
initLogFile(`auth-${platform}`);

try {
  if (platform === 'tiktok') await authTiktok();
  else if (platform === 'facebook' || platform === 'instagram') await authMeta(platform);
  else if (platform === 'youtube') await authYoutube();
  else throw new Error('Użycie: npm run auth:tiktok | auth:facebook | auth:youtube | auth:instagram');
  log.ok(`Token zapisany w ${tokenFile(platform)} (poza repozytorium).`);
  process.exit(0);
} catch (e) {
  log.error(`E_AUTH ${(e as Error).message}`);
  process.exit(1);
}
