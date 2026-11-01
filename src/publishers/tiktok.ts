import fs from 'node:fs';
import { loadConfig } from '../core/config.js';
import { ErrorCode, PipelineError } from '../core/errors.js';
import { sleep } from '../core/retry.js';
import { logger } from '../core/logger.js';
import { getToken } from '../auth/platforms.js';
import { apiCall, type Publisher } from './types.js';

const log = logger('tiktok');
const API = 'https://open.tiktokapis.com/v2/post/publish';
const MAX_SINGLE_CHUNK = 64 * 1024 * 1024;
const CHUNK = 10 * 1024 * 1024;

/**
 * TikTok Content Posting API.
 * mode "direct": /video/init/ with post_info (needs video.publish; unaudited apps may post SELF_ONLY only).
 * mode "inbox":  /inbox/video/init/ → the user finishes posting in the TikTok app (video.upload).
 */
export const tiktok: Publisher = {
  id: 'tiktok',
  async publish({ file, captions }) {
    const cfg = loadConfig().publish.platforms.tiktok;
    const token = await getToken('tiktok');
    const auth = { Authorization: `Bearer ${token.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' };
    const size = fs.statSync(file).size;
    const chunkSize = size <= MAX_SINGLE_CHUNK ? size : CHUNK;
    const chunks = size <= MAX_SINGLE_CHUNK ? 1 : Math.floor(size / CHUNK);
    const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: chunks };

    let initBody: Record<string, unknown>;
    let initUrl: string;
    if (cfg.mode === 'direct') {
      const info = await apiCall<{ data: { privacy_level_options: string[]; max_video_post_duration_sec: number } }>(
        'tiktok', 'creator_info', await fetch(`${API}/creator_info/query/`, { method: 'POST', headers: auth }),
      );
      const options = info.data.privacy_level_options ?? [];
      if (!options.includes(cfg.privacyLevel))
        throw new PipelineError(ErrorCode.PUBLISH, `TikTok: poziom prywatności ${cfg.privacyLevel} niedozwolony dla tego konta/aplikacji (dostępne: ${options.join(', ')}). Niezaudytowana aplikacja może publikować tylko SELF_ONLY.`, false);
      initUrl = `${API}/video/init/`;
      initBody = {
        post_info: { title: captions.tiktok.caption.slice(0, 2200), privacy_level: cfg.privacyLevel, disable_duet: false, disable_comment: false, disable_stitch: false, video_cover_timestamp_ms: 1000 },
        source_info,
      };
    } else {
      initUrl = `${API}/inbox/video/init/`;
      initBody = { source_info };
    }
    const init = await apiCall<{ data: { publish_id: string; upload_url: string } }>('tiktok', 'init', await fetch(initUrl, { method: 'POST', headers: auth, body: JSON.stringify(initBody) }));

    const fd = fs.openSync(file, 'r');
    try {
      for (let i = 0; i < chunks; i++) {
        const start = i * chunkSize;
        const end = i === chunks - 1 ? size - 1 : start + chunkSize - 1;
        const buf = Buffer.alloc(end - start + 1);
        fs.readSync(fd, buf, 0, buf.length, start);
        const r = await fetch(init.data.upload_url, { method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(buf.length), 'Content-Range': `bytes ${start}-${end}/${size}` }, body: buf });
        if (!r.ok && r.status !== 206 && r.status !== 201) throw new PipelineError(ErrorCode.PUBLISH, `TikTok upload chunk ${i + 1}/${chunks}: HTTP ${r.status}`, r.status >= 500);
      }
    } finally {
      fs.closeSync(fd);
    }

    // Poll processing status (up to ~5 min).
    for (let i = 0; i < 60; i++) {
      await sleep(5000);
      const s = await apiCall<{ data: { status: string; fail_reason?: string; publicaly_available_post_id?: string[] } }>(
        'tiktok', 'status', await fetch(`${API}/status/fetch/`, { method: 'POST', headers: auth, body: JSON.stringify({ publish_id: init.data.publish_id }) }),
      );
      const st = s.data.status;
      if (st === 'FAILED') throw new PipelineError(ErrorCode.PUBLISH, `TikTok odrzucił film: ${s.data.fail_reason}`, false);
      if (st === 'PUBLISH_COMPLETE' || (cfg.mode === 'inbox' && st === 'SEND_TO_USER_INBOX')) {
        const postId = s.data.publicaly_available_post_id?.[0];
        return {
          postId: postId ?? init.data.publish_id,
          url: postId ? `https://www.tiktok.com/video/${postId}` : undefined,
          note: cfg.mode === 'inbox' ? 'Wysłano do skrzynki TikTok — dokończ publikację w aplikacji' : postId ? undefined : `publish_id (post prywatny/niedostępny publicznie)`,
        };
      }
      log.debug(`status: ${st}`);
    }
    throw new PipelineError(ErrorCode.PUBLISH, 'TikTok: przetwarzanie trwa zbyt długo', true);
  },
};
