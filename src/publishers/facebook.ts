import fs from 'node:fs';
import { ErrorCode, PipelineError } from '../core/errors.js';
import { sleep } from '../core/retry.js';
import { getToken } from '../auth/platforms.js';
import { apiCall, type Publisher } from './types.js';

const ver = () => process.env.META_GRAPH_VERSION || 'v23.0';

/** Facebook Page Reels: start → binary upload to rupload → finish(PUBLISHED) → poll status. */
export const facebook: Publisher = {
  id: 'facebook',
  async publish({ file, captions }) {
    const t = await getToken('facebook');
    const pageId = t.extra?.pageId;
    if (!pageId) throw new PipelineError(ErrorCode.AUTH, 'Brak pageId — uruchom npm run auth:facebook', false);
    const G = `https://graph.facebook.com/${ver()}`;

    const start = await apiCall<{ video_id: string; upload_url: string }>(
      'facebook', 'start',
      await fetch(`${G}/${pageId}/video_reels`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ upload_phase: 'start', access_token: t.accessToken }) }),
    );
    const data = fs.readFileSync(file);
    await apiCall('facebook', 'upload', await fetch(start.upload_url ?? `https://rupload.facebook.com/video-upload/${ver()}/${start.video_id}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${t.accessToken}`, offset: '0', file_size: String(data.length) },
      body: data,
    }));
    await apiCall('facebook', 'finish', await fetch(`${G}/${pageId}/video_reels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upload_phase: 'finish', video_id: start.video_id, video_state: 'PUBLISHED', description: captions.facebook.description, access_token: t.accessToken }),
    }));

    for (let i = 0; i < 60; i++) {
      await sleep(5000);
      const s = await apiCall<{ status?: { video_status?: string; processing_phase?: { status?: string; error?: { message: string } }; publishing_phase?: { status?: string } } }>(
        'facebook', 'status', await fetch(`${G}/${start.video_id}?fields=status&access_token=${encodeURIComponent(t.accessToken)}`),
      );
      const st = s.status;
      if (st?.video_status === 'error' || st?.processing_phase?.status === 'error')
        throw new PipelineError(ErrorCode.PUBLISH, `Facebook: błąd przetwarzania ${st.processing_phase?.error?.message ?? ''}`, false);
      if (st?.publishing_phase?.status === 'complete' || st?.video_status === 'ready')
        return { postId: start.video_id, url: `https://www.facebook.com/reel/${start.video_id}` };
    }
    return { postId: start.video_id, url: `https://www.facebook.com/reel/${start.video_id}`, note: 'Wysłano; przetwarzanie jeszcze trwa' };
  },
};
