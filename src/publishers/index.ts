import type { PlatformId } from '../core/config.js';
import type { Publisher } from './types.js';
import { tiktok } from './tiktok.js';
import { facebook } from './facebook.js';
import { youtube } from './youtube.js';
import { instagram } from './instagram.js';

export const PUBLISHERS: Record<PlatformId, Publisher> = { tiktok, facebook, youtube, instagram };
export * from './types.js';
