import fs from 'node:fs';
import { loadConfig } from '../core/config.js';
import { ErrorCode, PipelineError } from '../core/errors.js';
import { sleep } from '../core/retry.js';
import { getToken } from '../auth/platforms.js';
import { apiCall, type Publisher } from './types.js';

const ver = () => process.env.META_GRAPH_VERSION || 'v23.0';

/**
 * Instagram Reels (Graph API, business/creator account linked to a Page).
 * Resumable upload: create REELS container → push bytes to rupload → wait FINISHED → media_publish.
 * No public video hosting needed.
 */
export const instagram: Publisher = {
  id: 'instagram',
  async publish({ file, captions }) {
    const t = await getToken('instagram');
    const ig = t.extra?.igUserId;
    if (!ig) throw new PipelineError(ErrorCode.AUTH, 'Brak igUserId — uruchom npm run auth:instagram', false);
    const G = `https://graph.facebook.com/${ver()}`;
    const tok = encodeURIComponent(t.accessToken);

    const limit = await apiCall<{ data?: Array<{ quota_usage: number; config?: { quota_total: number } }> }>(
      'instagram', 'publishing_limit', await fetch(`${G}/${ig}/content_publishing_limit?fields=quota_usage,config&access_token=${tok}`),
    ).catch(() => null);
    const l = limit?.data?.[0];
    if (l?.config && l.quota_usage >= l.config.quota_total)
      throw new PipelineError(ErrorCode.PUBLISH_RATE_LIMIT, `Instagram: wyczerpany dzienny limit publikacji (${l.quota_usage}/${l.config.quota_total})`, true);

    const params = new URLSearchParams({
      media_type: 'REELS', upload_type: 'resumable', caption: captions.instagram.caption,
      share_to_feed: String(loadConfig().publish.platforms.instagram.shareToFeed), access_token: t.accessToken,
    });
    const container = await apiCall<{ id: string; uri?: string }>('instagram', 'container', await fetch(`${G}/${ig}/media`, { method: 'POST', body: params }));
    const data = fs.readFileSync(file);
    await apiCall('instagram', 'upload', await fetch(container.uri ?? `https://rupload.facebook.com/ig-api-upload/${ver()}/${container.id}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${t.accessToken}`, offset: '0', file_size: String(data.length) },
      body: data,
    }));

    for (let i = 0; i < 60; i++) {
      await sleep(5000);
      const s = await apiCall<{ status_code: string; status?: string }>('instagram', 'status', await fetch(`${G}/${container.id}?fields=status_code,status&access_token=${tok}`));
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new PipelineError(ErrorCode.PUBLISH, `Instagram: kontener ${s.status_code} ${s.status ?? ''}`, false);
      if (s.status_code === 'FINISHED') {
        const pub = await apiCall<{ id: string }>('instagram', 'media_publish', await fetch(`${G}/${ig}/media_publish`, { method: 'POST', body: new URLSearchParams({ creation_id: container.id, access_token: t.accessToken }) }));
        const link = await apiCall<{ permalink?: string }>('instagram', 'permalink', await fetch(`${G}/${pub.id}?fields=permalink&access_token=${tok}`)).catch(() => ({ permalink: undefined }));
        return { postId: pub.id, url: link.permalink };
      }
    }
    throw new PipelineError(ErrorCode.PUBLISH, 'Instagram: przetwarzanie trwa zbyt długo', true);
  },
};
