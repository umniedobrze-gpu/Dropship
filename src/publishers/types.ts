import { ErrorCode, PipelineError } from '../core/errors.js';

export interface Captions {
  tiktok: { caption: string };
  instagram: { caption: string };
  facebook: { description: string };
  youtube: { title: string; description: string; tags: string[] };
}

export interface PublishInput {
  file: string;
  captions: Captions;
  productUrl: string;
}

export interface PublishResult {
  postId: string;
  url?: string;
  note?: string;
}

export interface Publisher {
  id: 'tiktok' | 'facebook' | 'youtube' | 'instagram';
  publish(input: PublishInput): Promise<PublishResult>;
}

/** Map HTTP failures to retryable / non-retryable pipeline errors. */
export async function apiCall<T>(platform: string, what: string, r: Response): Promise<T> {
  const text = await r.text();
  let body: any;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text.slice(0, 300) };
  }
  const fbCode = body?.error?.code;
  const ttCode = body?.error?.code && typeof body.error.code === 'string' ? body.error.code : undefined;
  const ok = r.ok && !(body?.error && fbCode !== undefined && typeof fbCode === 'number') && !(ttCode && ttCode !== 'ok');
  if (ok) return body as T;
  const msg = `${platform} ${what}: HTTP ${r.status} ${JSON.stringify(body?.error ?? body).slice(0, 400)}`;
  if (r.status === 401 || fbCode === 190 || ttCode === 'access_token_invalid') throw new PipelineError(ErrorCode.AUTH, `${msg} — uruchom npm run auth:${platform}`, false);
  if (r.status === 429 || fbCode === 4 || fbCode === 32 || fbCode === 613 || ttCode === 'rate_limit_exceeded' || ttCode === 'spam_risk_too_many_posts')
    throw new PipelineError(ErrorCode.PUBLISH_RATE_LIMIT, msg, true);
  if (r.status >= 500 || body?.error?.is_transient) throw new PipelineError(ErrorCode.PUBLISH, msg, true);
  throw new PipelineError(ErrorCode.PUBLISH, msg, false);
}
