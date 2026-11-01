import fs from 'node:fs';
import { loadConfig } from '../core/config.js';
import { ErrorCode, PipelineError } from '../core/errors.js';
import { getToken } from '../auth/platforms.js';
import { apiCall, type Publisher } from './types.js';

/**
 * YouTube Shorts via Data API v3 resumable upload. A vertical video up to 3 min is
 * classified as a Short automatically; "#Shorts" in title/description helps discovery.
 */
export const youtube: Publisher = {
  id: 'youtube',
  async publish({ file, captions }) {
    const cfg = loadConfig().publish.platforms.youtube;
    const t = await getToken('youtube');
    const size = fs.statSync(file).size;
    let title = captions.youtube.title.replace(/[<>]/g, '');
    if (!/#shorts/i.test(title) && title.length <= 92) title += ' #Shorts';
    const meta = {
      snippet: { title: title.slice(0, 100), description: captions.youtube.description.replace(/[<>]/g, '').slice(0, 4900), tags: captions.youtube.tags.slice(0, 15), categoryId: cfg.categoryId, defaultLanguage: 'pl', defaultAudioLanguage: 'pl' },
      status: { privacyStatus: cfg.privacyStatus, selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
    };
    const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      headers: { Authorization: `Bearer ${t.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' },
      body: JSON.stringify(meta),
    });
    if (!init.ok) await apiCall('youtube', 'init', init);
    const location = init.headers.get('location');
    if (!location) throw new PipelineError(ErrorCode.PUBLISH, 'YouTube: brak adresu sesji uploadu', true);
    const up = await fetch(location, { method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(size) }, body: fs.readFileSync(file) });
    const v = await apiCall<{ id: string; status?: { uploadStatus?: string; privacyStatus?: string } }>('youtube', 'upload', up);
    return {
      postId: v.id,
      url: `https://www.youtube.com/shorts/${v.id}`,
      note: v.status?.privacyStatus !== cfg.privacyStatus ? `YouTube ustawił prywatność: ${v.status?.privacyStatus} (niezweryfikowany projekt API?)` : undefined,
    };
  },
};
