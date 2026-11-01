import fs from 'node:fs';
import { loadConfig, type PlatformId } from '../core/config.js';
import { paths } from '../core/paths.js';
import { state, type PublishState } from '../core/state.js';
import { logger } from '../core/logger.js';
import { emit } from '../core/events.js';
import { errInfo } from '../core/errors.js';
import { readJson, safeName, writeJsonAtomic } from '../core/fsutil.js';
import { pool, sleep, withRetry } from '../core/retry.js';
import { productBrief, loadProduct, type Product } from '../core/product.js';
import { runAgent, loadPrompt } from '../agents/runner.js';
import { ask } from '../auth/oauth.js';
import { PUBLISHERS, type Captions } from '../publishers/index.js';
import { readScript } from './scripts.js';
import { ctaCaptionInstruction, ctaConfig } from '../core/cta.js';
import { videoPath } from './video.js';

const log = logger('etap4:publikacja');
const PLATFORMS: PlatformId[] = ['tiktok', 'facebook', 'youtube', 'instagram'];

export const enabledPlatforms = () => PLATFORMS.filter((p) => loadConfig().publish.platforms[p].enabled);
const captionsPath = (p: string, n: number) => paths.out(p, 'captions', `captions_${n}.json`);
const publishedPath = (p: string) => paths.out(p, 'published.json');

function fallbackCaptions(product: Product, hook: string): Captions {
  const tag = '#' + safeName(product.name).replace(/-/g, '');
  const base = `${hook}`.slice(0, 150);
  const c = ctaConfig();
  const cta = c.mode === 'comment' ? `Napisz „${c.keyword}” w komentarzu, a wyślę Ci link.` : c.mode === 'website' && c.url ? `Wejdź na ${c.url}.` : c.mode === 'custom' && c.text ? c.text : 'Link w profilu.';
  return {
    tiktok: { caption: `${base} ${cta} ${tag} #tiktokmademebuyit #fyp #polska` },
    instagram: { caption: `${base}\n\n${cta}\n\n${tag} #reels #gadżety #polska #musthave` },
    facebook: { description: `${base} Sprawdź tutaj: ${product.url} ${tag}` },
    youtube: { title: `${product.name} #Shorts`.slice(0, 100), description: `${base}\n${product.url}\n${tag} #shorts`, tags: [product.name, 'gadżety', 'shorts'] },
  };
}

/** Claude writes platform-specific description + hashtags; cached per video. */
export async function captionsFor(product: Product, n: number): Promise<Captions> {
  const file = captionsPath(product.id, n);
  if (fs.existsSync(file)) return readJson<Captions>(file);
  const s = readScript(product.id, n);
  let c: Captions;
  try {
    const r = await runAgent<Captions>({
      role: 'captions',
      meta: { product: product.id, video: n },
      name: `captions-${product.id}-${n}`,
      systemPrompt: loadPrompt('captions.system.md') + ctaCaptionInstruction(),
      prompt: loadPrompt('captions.user.md', { product: productBrief(product), angle: s.kat_narracji, hook: s.hook, text: s.tekst, url: product.url, shopName: loadConfig().shopName }),
    });
    c = r.data;
    if (!c?.tiktok?.caption || !c?.instagram?.caption || !c?.facebook?.description || !c?.youtube?.title) throw new Error('niekompletny JSON opisów');
    c.youtube.tags = Array.isArray(c.youtube.tags) ? c.youtube.tags.map(String) : [];
  } catch (e) {
    // Fallback is not cached, so a later run retries the agent.
    log.warn(`Opisy dla filmu ${n}: agent zawiódł (${errInfo(e).message}) — używam opisów awaryjnych`);
    return fallbackCaptions(product, s.hook);
  }
  writeJsonAtomic(file, c);
  return c;
}

/** Next free slot per platform: spaced minHours–maxHours after the last scheduled post on that platform. */
function makeScheduler() {
  const sp = loadConfig().publish.spacing;
  const last: Partial<Record<PlatformId, number>> = {};
  for (const p of Object.values(state.get().products))
    for (const v of Object.values(p.videos))
      for (const [pl, ps] of Object.entries(v.publish) as [PlatformId, PublishState][])
        if (ps?.scheduledAt && ps.status !== 'skipped') last[pl] = Math.max(last[pl] ?? 0, Date.parse(ps.scheduledAt));
  const earliest = Date.now() + sp.firstPostDelayMinutes * 60_000;
  return (pl: PlatformId) => {
    const gap = (sp.minHours + Math.random() * (sp.maxHours - sp.minHours)) * 3_600_000;
    const t = last[pl] ? Math.max(earliest, last[pl]! + gap) : earliest;
    last[pl] = t;
    return new Date(t).toISOString();
  };
}

export interface PublishFlags {
  dryRun: boolean;
  approve: boolean;
  wait: boolean;
  /** CLI/GUI override of config.publish.autoAfterRender for this run */
  publish?: boolean;
}

const GUI = () => process.env.DROPSHIP_GUI === '1';

/** Platforms that get videos queued automatically after render (enabled + not set to manual). */
export const autoPlatforms = () => enabledPlatforms().filter((p) => loadConfig().publish.platforms[p].auto !== false);

/**
 * Put videos into the publish queue for the given platforms, spaced per platform.
 * Used by the pipeline after render and by the GUI ("Zatwierdź", "Opublikuj teraz").
 */
export async function enqueueVideos(
  product: Product,
  nums: number[],
  platforms: PlatformId[],
  opts: { dryRun?: boolean; now?: boolean; requiresConfirm?: boolean } = {},
) {
  const caps = await pool(nums, loadConfig().agents.parallel, (n) => captionsFor(product, n));
  const next = makeScheduler();
  const plan: Array<{ video: number; platform: PlatformId; scheduledAt: string }> = [];
  for (const [i, n] of nums.entries()) {
    if (caps[i].status === 'rejected') {
      log.error(`Film ${n}: nie udało się przygotować opisów — film zostaje na dysku: ${videoPath(product.id, n)}`);
      continue;
    }
    for (const pl of platforms) {
      const cur = state.video(product.id, n).publish[pl];
      if (cur && cur.status !== 'skipped' && cur.status !== 'failed' && !opts.now) continue;
      if (cur?.status === 'done') continue;
      const at = opts.now ? new Date().toISOString() : next(pl);
      plan.push({ video: n, platform: pl, scheduledAt: at });
      if (!opts.dryRun)
        await state.publish(product.id, n, pl, { status: 'pending', attempts: cur?.attempts ?? 0, scheduledAt: at, error: undefined, requiresConfirm: opts.requiresConfirm || undefined, confirmedAt: undefined });
    }
    if (!opts.dryRun) await state.update(() => void delete state.video(product.id, n).unpublished);
  }
  return { plan, caps };
}

async function markUnpublished(product: Product, n: number, reason: string) {
  const file = videoPath(product.id, n);
  await state.patchVideo(product.id, n, { unpublished: { reason, at: new Date().toISOString() } });
  emit('video.unpublished', { product: product.id, video: n, path: file, reason });
  log.info(`Film gotowy, NIE został opublikowany (${reason}). Plik jest tutaj: ${file}`);
}

/** After render: queue videos (respecting autoAfterRender, per-platform auto, --approve, dry-run). */
export async function runPublishStage(product: Product, nums: number[], flags: PublishFlags) {
  const cfg = loadConfig().publish;
  const auto = flags.publish ?? cfg.autoAfterRender ?? true;
  let candidates = nums.filter((n) => fs.existsSync(videoPath(product.id, n)));
  if (!auto) {
    for (const n of candidates) if (!flags.dryRun) await markUnpublished(product, n, 'publikacja po renderze wyłączona');
    return;
  }
  const platforms = autoPlatforms();
  const manual = enabledPlatforms().filter((p) => !platforms.includes(p));
  if (manual.length) log.info(`Platformy ustawione na ręczną publikację: ${manual.join(', ')}`);
  if (!platforms.length) {
    for (const n of candidates) if (!flags.dryRun) await markUnpublished(product, n, 'żadna platforma nie ma publikacji automatycznej');
    return;
  }
  candidates = candidates.filter((n) => platforms.some((pl) => !state.video(product.id, n).publish[pl]) && state.video(product.id, n).approval !== 'rejected');
  if (!candidates.length) {
    log.info('Brak nowych filmów do zaplanowania.');
    return;
  }

  if (flags.approve) {
    if (GUI() || !process.stdin.isTTY) {
      // GUI approval: mark as waiting; the GUI "Zatwierdź" button enqueues the video.
      for (const n of candidates) if (!flags.dryRun) await state.patchVideo(product.id, n, { approval: 'pending' });
      emit('approval.pending', { product: product.id, videos: candidates });
      log.info(`Filmy ${candidates.join(', ')} czekają na zatwierdzenie w panelu (zakładka Filmy).`);
      if (!flags.dryRun) return;
    } else {
      console.log('\n=== FILMY DO ZATWIERDZENIA ===');
      for (const n of candidates) {
        const s = readScript(product.id, n);
        console.log(`\n[${n}] ${s.kat_narracji} — ${s.liczba_slow} słów\n    Hook: ${s.hook}\n    Plik: ${videoPath(product.id, n)}`);
      }
      const ans = (await ask('\nKtóre opublikować? (np. "1,3,5", "all" = wszystkie, "none" = żadne): ')).toLowerCase();
      const chosen = ans === 'all' ? candidates : ans === 'none' || !ans ? [] : ans.split(/[,\s]+/).map(Number).filter((n) => candidates.includes(n));
      for (const n of candidates)
        if (!chosen.includes(n) && !flags.dryRun) {
          await state.patchVideo(product.id, n, { approval: 'rejected' });
          await markUnpublished(product, n, 'odrzucony przy zatwierdzaniu');
        }
      candidates = chosen;
      log.info(`Zatwierdzono: ${chosen.join(', ') || 'żadnego'}`);
    }
  }

  log.info(`Generuję opisy i hashtagi dla ${candidates.length} filmów…`);
  const { plan, caps } = await enqueueVideos(product, candidates, platforms, { dryRun: flags.dryRun, requiresConfirm: GUI() });
  console.log('\n=== HARMONOGRAM PUBLIKACJI' + (flags.dryRun ? ' (DRY-RUN — nic nie zostanie wysłane)' : '') + ' ===');
  console.table(plan.map((p) => ({ film: `video_${p.video}`, platforma: p.platform, kiedy: new Date(p.scheduledAt).toLocaleString('pl-PL') })));
  emit('publish.planned', { product: product.id, plan, dryRun: flags.dryRun });
  if (flags.dryRun) {
    writeJsonAtomic(paths.out(product.id, 'publish-plan.dryrun.json'), { generatedAt: new Date().toISOString(), plan, captions: Object.fromEntries(candidates.map((n, i) => [n, caps[i].status === 'fulfilled' ? caps[i].value : null])) });
    log.info(`Dry-run: plan i opisy zapisane w ${paths.out(product.id, 'publish-plan.dryrun.json')}`);
  }
}

function appendPublished(product: string, entry: Record<string, unknown>) {
  const list = readJson<Record<string, unknown>[]>(publishedPath(product), []);
  list.push(entry);
  writeJsonAtomic(publishedPath(product), list);
}

/**
 * Upload worker: publishes due items from state.json, oldest first.
 * Waits for future slots when wait=true; otherwise exits leaving them queued
 * (re-run `npm run publish:worker` later, e.g. from Windows Task Scheduler).
 */
export async function runPublishWorker(opts: { wait: boolean; dryRun?: boolean }) {
  const cfg = loadConfig().publish;
  for (;;) {
    const queue: Array<{ product: string; n: number; pl: PlatformId; at: number }> = [];
    for (const [pid, p] of Object.entries(state.get().products))
      for (const [n, v] of Object.entries(p.videos))
        for (const [pl, ps] of Object.entries(v.publish) as [PlatformId, PublishState][])
          if (ps?.status === 'pending' && !(ps.requiresConfirm && !ps.confirmedAt) && loadConfig().publish.platforms[pl]?.enabled) queue.push({ product: pid, n: Number(n), pl, at: Date.parse(ps.scheduledAt ?? '0') });
    if (!queue.length) {
      log.info('Kolejka publikacji pusta.');
      return;
    }
    queue.sort((a, b) => a.at - b.at);
    const item = queue[0];
    const waitMs = item.at - Date.now();
    if (waitMs > 0) {
      if (!opts.wait) {
        log.info(`Następna publikacja: ${item.pl} video_${item.n} o ${new Date(item.at).toLocaleString('pl-PL')}. W kolejce: ${queue.length}. Uruchom później: npm run publish:worker`);
        return;
      }
      log.info(`Czekam do ${new Date(item.at).toLocaleString('pl-PL')} (${item.pl} video_${item.n}); w kolejce ${queue.length}. Ctrl+C przerywa — stan zostaje zapisany.`);
      await sleep(Math.min(waitMs, 60_000));
      continue;
    }

    const product = loadProduct(item.product);
    const file = videoPath(item.product, item.n);
    const prev = state.video(item.product, item.n).publish[item.pl]!;
    await state.publish(item.product, item.n, item.pl, { status: 'running', attempts: prev.attempts + 1 });
    try {
      const captions = await captionsFor(product, item.n);
      const res = await withRetry(() => PUBLISHERS[item.pl].publish({ file, captions, productUrl: product.url }), {
        retries: cfg.maxRetries,
        baseMs: cfg.retryBaseMs,
        onRetry: (e, k, w) => log.warn(`${item.pl} video_${item.n}: ponawiam (${k}/${cfg.maxRetries}) za ${Math.round(w / 1000)} s — ${errInfo(e).message}`),
      });
      await state.publish(item.product, item.n, item.pl, { status: 'done', postId: res.postId, url: res.url, error: undefined });
      appendPublished(item.product, { video: item.n, platform: item.pl, postId: res.postId, url: res.url ?? null, note: res.note ?? null, publishedAt: new Date().toISOString() });
      emit('publish.done', { product: item.product, video: item.n, platform: item.pl, postId: res.postId, url: res.url });
      log.ok(`${item.pl} video_${item.n} opublikowany: ${res.postId}${res.url ? ` ${res.url}` : ''}${res.note ? ` (${res.note})` : ''}`);
    } catch (e) {
      const info = errInfo(e);
      await state.publish(item.product, item.n, item.pl, { status: 'failed', error: info });
      emit('publish.error', { product: item.product, video: item.n, platform: item.pl, error: info.message, path: file });
      log.error(`${item.pl} video_${item.n}: ${info.code} ${info.message} — film zostaje na dysku: ${file}`);
    }
  }
}
