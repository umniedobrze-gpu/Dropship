import { ErrorCode, PipelineError } from '../core/errors.js';
import { logger } from '../core/logger.js';
import { ask, getAuthCode, pkce, randomState, requireEnv } from './oauth.js';
import { loadToken, saveToken, type StoredToken } from './tokens.js';

const log = logger('auth');
const graph = () => `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || 'v23.0'}`;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

async function json<T>(r: Response, what: string): Promise<T> {
  const text = await r.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (!r.ok) throw new Error(`${what}: HTTP ${r.status} ${typeof body === 'string' ? body.slice(0, 300) : JSON.stringify(body).slice(0, 400)}`);
  return body as T;
}

// ───────────────────────────── TikTok ─────────────────────────────
const TT_SCOPES = 'user.info.basic,video.publish,video.upload';

export async function authTiktok() {
  const env = requireEnv('TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET', 'TIKTOK_REDIRECT_URI');
  const state = randomState();
  const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
  url.search = new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, scope: TT_SCOPES, response_type: 'code', redirect_uri: env.TIKTOK_REDIRECT_URI, state }).toString();
  const { code } = await getAuthCode(url.toString(), env.TIKTOK_REDIRECT_URI, state);
  const t = await tiktokTokenRequest({ code: decodeURIComponent(code), grant_type: 'authorization_code', redirect_uri: env.TIKTOK_REDIRECT_URI });
  saveTiktok(t);
  log.ok(`TikTok połączony (open_id ${t.open_id}, zakresy: ${t.scope})`);
  if (!String(t.scope).includes('video.publish')) log.warn('Brak zakresu video.publish — możliwy tylko tryb "inbox" (szkic do dokończenia w aplikacji TikTok).');
}

interface TikTokTokenResp { access_token: string; expires_in: number; refresh_token: string; refresh_expires_in: number; open_id: string; scope: string }

async function tiktokTokenRequest(params: Record<string, string>): Promise<TikTokTokenResp> {
  const env = requireEnv('TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET');
  const r = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET, ...params }),
  });
  const j = await json<TikTokTokenResp & { error?: string; error_description?: string }>(r, 'TikTok token');
  if (j.error) throw new Error(`TikTok token: ${j.error} ${j.error_description ?? ''}`);
  return j;
}

function saveTiktok(t: TikTokTokenResp) {
  saveToken('tiktok', {
    accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000,
    refreshExpiresAt: Date.now() + t.refresh_expires_in * 1000, scope: t.scope, extra: { openId: t.open_id },
  });
}

// ───────────────────────────── Meta (Facebook + Instagram) ─────────────────────────────
const META_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management', 'instagram_basic', 'instagram_content_publish'];

/** One Meta login covers both the Facebook Page (Reels) and the linked Instagram business account. */
export async function authMeta(target: 'facebook' | 'instagram') {
  const env = requireEnv('META_APP_ID', 'META_APP_SECRET', 'META_REDIRECT_URI');
  const state = randomState();
  const url = new URL(`https://www.facebook.com/${process.env.META_GRAPH_VERSION || 'v23.0'}/dialog/oauth`);
  url.search = new URLSearchParams({ client_id: env.META_APP_ID, redirect_uri: env.META_REDIRECT_URI, state, scope: META_SCOPES.join(','), response_type: 'code' }).toString();
  const { code } = await getAuthCode(url.toString(), env.META_REDIRECT_URI, state);

  const short = await json<{ access_token: string }>(
    await fetch(`${graph()}/oauth/access_token?${new URLSearchParams({ client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, redirect_uri: env.META_REDIRECT_URI, code })}`),
    'Meta code→token',
  );
  // Long-lived user token → page tokens derived from it do not expire.
  const long = await json<{ access_token: string; expires_in?: number }>(
    await fetch(`${graph()}/oauth/access_token?${new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, fb_exchange_token: short.access_token })}`),
    'Meta long-lived token',
  );
  const pages = await json<{ data: Array<{ id: string; name: string; access_token: string; instagram_business_account?: { id: string; username?: string } }> }>(
    await fetch(`${graph()}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=100&access_token=${encodeURIComponent(long.access_token)}`),
    'Meta /me/accounts',
  );
  if (!pages.data.length) throw new Error('Konto nie zarządza żadną stroną Facebook (albo nie zaznaczyłeś jej w oknie zgody).');
  pages.data.forEach((p, i) => console.log(`  [${i + 1}] ${p.name} (${p.id})${p.instagram_business_account ? ` — IG: @${p.instagram_business_account.username ?? p.instagram_business_account.id}` : ' — brak połączonego IG'}`));
  const idx = pages.data.length === 1 ? 0 : Number(await ask('Wybierz numer strony: ')) - 1;
  const page = pages.data[idx];
  if (!page) throw new Error('Nieprawidłowy wybór strony.');

  saveToken('facebook', { accessToken: page.access_token, scope: META_SCOPES.join(','), extra: { pageId: page.id, pageName: page.name } });
  log.ok(`Facebook: zapisano token strony „${page.name}” (token strony bez daty wygaśnięcia).`);
  if (page.instagram_business_account) {
    saveToken('instagram', {
      accessToken: page.access_token, scope: META_SCOPES.join(','),
      extra: { igUserId: page.instagram_business_account.id, igUsername: page.instagram_business_account.username ?? '', pageId: page.id },
    });
    log.ok(`Instagram: połączono @${page.instagram_business_account.username ?? page.instagram_business_account.id}.`);
  } else if (target === 'instagram') {
    throw new Error('Wybrana strona nie ma połączonego konta Instagram firmowego/twórcy. Połącz je w ustawieniach strony i powtórz.');
  }
}

// ───────────────────────────── YouTube (Google) ─────────────────────────────
const YT_SCOPES = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';

export async function authYoutube() {
  const env = requireEnv('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET');
  const redirect = 'http://127.0.0.1:8766/callback';
  const state = randomState();
  const p = pkce();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: YT_SCOPES, state,
    access_type: 'offline', prompt: 'consent', code_challenge: p.challengeS256, code_challenge_method: 'S256',
  }).toString();
  const { code } = await getAuthCode(url.toString(), redirect, state);
  const t = await json<{ access_token: string; refresh_token?: string; expires_in: number; scope: string }>(
    await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: p.verifier }),
    }),
    'Google token',
  );
  if (!t.refresh_token) throw new Error('Google nie zwrócił refresh_token. Usuń dostęp aplikacji na myaccount.google.com/permissions i powtórz.');
  const ch = await json<{ items?: Array<{ id: string; snippet: { title: string } }> }>(
    await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: `Bearer ${t.access_token}` } }),
    'YouTube channels',
  );
  const channel = ch.items?.[0];
  saveToken('youtube', { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000, scope: t.scope, extra: { channelId: channel?.id ?? '', channelTitle: channel?.snippet.title ?? '' } });
  log.ok(`YouTube połączony: ${channel?.snippet.title ?? '(brak kanału!)'}`);
}

// ───────────────────────────── token access with auto-refresh ─────────────────────────────
export async function getToken(platform: 'tiktok' | 'facebook' | 'youtube' | 'instagram'): Promise<StoredToken> {
  const t = loadToken(platform);
  if (!t) throw new PipelineError(ErrorCode.AUTH, `Brak tokenu ${platform}. Uruchom: npm run auth:${platform}`, false);
  if (!t.expiresAt || t.expiresAt - Date.now() > REFRESH_MARGIN_MS) return t;
  if (!t.refreshToken) throw new PipelineError(ErrorCode.AUTH, `Token ${platform} wygasł i nie da się go odświeżyć. Uruchom: npm run auth:${platform}`, false);
  try {
    if (platform === 'tiktok') {
      if (t.refreshExpiresAt && t.refreshExpiresAt < Date.now()) throw new Error('refresh token wygasł');
      const r = await tiktokTokenRequest({ grant_type: 'refresh_token', refresh_token: t.refreshToken });
      saveTiktok(r);
    } else if (platform === 'youtube') {
      const env = requireEnv('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET');
      const r = await json<{ access_token: string; expires_in: number; scope: string }>(
        await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: t.refreshToken, grant_type: 'refresh_token' }),
        }),
        'Google refresh',
      );
      saveToken('youtube', { ...t, accessToken: r.access_token, expiresAt: Date.now() + r.expires_in * 1000 });
    }
    log.info(`Odświeżono token ${platform}`);
    return loadToken(platform)!;
  } catch (e) {
    throw new PipelineError(ErrorCode.AUTH, `Nie udało się odświeżyć tokenu ${platform}: ${(e as Error).message}. Uruchom: npm run auth:${platform}`, false);
  }
}
