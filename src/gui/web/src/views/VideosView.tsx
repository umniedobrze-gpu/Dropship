import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Film, CheckCircle2, XCircle, RefreshCw, ThumbsUp, ThumbsDown, Send, Clock, AlertTriangle, ShieldCheck, Play } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useConfig } from '../lib/hooks';
import { useStore } from '../lib/store';
import { dateTime, mb, PLATFORM_LABEL, secs } from '../lib/format';
import { Badge, Button, Empty, Modal, PathActions } from '../components/ui';
import type { VideoRow } from './CompareModal';

const PLATFORMS = ['tiktok', 'facebook', 'youtube', 'instagram'];

function PublishNowModal({ v, onClose }: { v: VideoRow | null; onClose: () => void }) {
  const toast = useStore((s) => s.toast);
  const { config } = useConfig();
  const enabled = PLATFORMS.filter((p) => config?.publish.platforms[p]?.enabled);
  const [sel, setSel] = useState<string[]>([]);
  const [now, setNow] = useState(true);
  React.useEffect(() => setSel(enabled), [v, config]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return null;
  return (
    <Modal open={!!v} onClose={onClose} title={`Publikacja: ${v.product} · video_${v.n}`}>
      <p className="mb-4 text-sm text-ink-300">To jest <b className="text-rose-300">publikacja na żywo</b>. Wybierz platformy — film zostanie wysłany {now ? 'od razu' : 'w najbliższym wolnym slocie harmonogramu'}.</p>
      <div className="grid grid-cols-2 gap-2">
        {PLATFORMS.map((p) => (
          <label key={p} className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-sm ${enabled.includes(p) ? 'cursor-pointer border-white/[0.08] hover:bg-white/[0.03]' : 'cursor-not-allowed border-white/[0.04] opacity-40'}`}>
            <input type="checkbox" disabled={!enabled.includes(p)} className="h-4 w-4 accent-[#7c5cff]" checked={sel.includes(p)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, p] : s.filter((x) => x !== p)))} />
            <b>{PLATFORM_LABEL[p]}</b>
            {v.publish?.[p]?.status === 'done' && <Badge color="#34d399">już opublikowany</Badge>}
            {!enabled.includes(p) && <span className="text-xs">wyłączona</span>}
          </label>
        ))}
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-[#7c5cff]" checked={now} onChange={(e) => setNow(e.target.checked)} />Opublikuj teraz (zamiast według harmonogramu)</label>
      <div className="mt-6 flex justify-end gap-2">
        <Button onClick={onClose}>Anuluj</Button>
        <Button variant="primary" icon={<Send size={15} />} disabled={!sel.length} onClick={async () => {
          try {
            await api.post(`/api/videos/${encodeURIComponent(v.product)}/${v.n}/publish`, { platforms: sel, confirmed: true, now });
            toast({ kind: 'ok', title: now ? 'Wysyłam…' : 'Dodano do kolejki', body: sel.map((p) => PLATFORM_LABEL[p]).join(', ') });
            onClose();
          } catch (e) {
            toast({ kind: 'error', title: 'Nie udało się', body: (e as Error).message });
          }
        }}>Potwierdzam publikację</Button>
      </div>
    </Modal>
  );
}

export function VideosView() {
  const { data, reload } = useApi<VideoRow[]>('/api/videos', { refreshOn: /video_|QA|opublik|zatwierdz|Film gotowy/i, intervalMs: 30000 });
  const st = useStore();
  const [publishFor, setPublishFor] = useState<VideoRow | null>(null);
  const [filter, setFilter] = useState<'all' | 'approval' | 'unpublished' | 'published'>('all');
  const rows = (data ?? []).filter((v) => v.video || v.steps?.video?.status === 'failed');
  const shown = rows.filter((v) => filter === 'all' || (filter === 'approval' && v.approval === 'pending') || (filter === 'unpublished' && v.unpublished) || (filter === 'published' && Object.values(v.publish ?? {}).some((p: any) => p?.status === 'done')));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Filmy</h1>
          <p className="mt-1 text-sm text-ink-400">Wyrenderowane filmy, kontrola jakości, zatwierdzanie i publikacja. Żaden film nie znika — zawsze widzisz plik na dysku.</p>
        </div>
        <div className="flex gap-1 rounded-xl border border-white/[0.06] bg-ink-900 p-1 text-xs font-semibold">
          {([['all', 'Wszystkie'], ['approval', 'Do zatwierdzenia'], ['unpublished', 'Nieopublikowane'], ['published', 'Opublikowane']] as const).map(([id, l]) => (
            <button key={id} onClick={() => setFilter(id)} className={`rounded-lg px-3 py-1.5 ${filter === id ? 'bg-white/[0.08] text-white' : 'text-ink-400 hover:text-ink-200'}`}>{l}</button>
          ))}
        </div>
      </div>
      {!shown.length && <Empty icon={<Film size={32} />} title="Brak filmów">Uruchom pipeline na zakładce Pipeline — gotowe filmy pojawią się tutaj.</Empty>}
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {shown.map((v, i) => (
          <motion.div key={`${v.product}-${v.n}`} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }} className="card flex flex-col overflow-hidden">
            <div className="relative aspect-[9/16] max-h-[520px] bg-black">
              {v.video ? <video src={`${v.video.url}?t=${v.video.mtime}`} controls preload="metadata" className="h-full w-full object-contain" /> : <div className="grid h-full place-items-center text-sm text-rose-300"><XCircle className="mb-2" />Render nieudany</div>}
              {v.approval === 'pending' && <span className="absolute left-3 top-3"><Badge color="#fbbf24" className="bg-ink-950/80">czeka na zatwierdzenie</Badge></span>}
            </div>
            <div className="flex flex-1 flex-col gap-3 p-4">
              <div>
                <div className="flex items-center gap-2"><b>{v.product}</b><span className="text-ink-400">· video_{v.n}</span></div>
                {v.script && <div className="mt-1 line-clamp-2 text-sm text-ink-300">„{v.script.hook}”</div>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {v.script && <Badge color="#a78bfa">{v.script.angle}</Badge>}
                  {v.voice && <Badge color="#34d399">{v.voice.provider} · {secs(v.voice.durationMs)}</Badge>}
                  {v.timelineSource && <Badge color="#22d3ee">{v.timelineSource === 'agent' ? 'montaż agenta' : 'montaż awaryjny'}</Badge>}
                </div>
              </div>
              {v.qa ? (
                <div className={`rounded-xl px-3 py-2 text-xs ${v.qa.ok ? 'bg-emerald-500/10 text-emerald-200' : 'bg-rose-500/10 text-rose-200'}`}>
                  <div className="flex items-center gap-1.5 font-bold">{v.qa.ok ? <ShieldCheck size={13} /> : <AlertTriangle size={13} />}QA ffprobe {v.qa.ok ? 'OK' : 'BŁĄD'}</div>
                  <div className="mt-1 font-mono">{v.qa.width}×{v.qa.height} · {Math.round(v.qa.fps)} fps · {secs(v.qa.durationMs)} (oczek. {secs(v.qa.expectedMs)}) · audio {v.qa.hasAudio ? '✓' : '✗'}</div>
                  {v.qa.problems?.map((p: string) => <div key={p}>• {p}</div>)}
                </div>
              ) : v.steps?.video?.error ? <div className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{v.steps.video.error.message}</div> : null}
              <div className="flex flex-wrap gap-1.5">
                {PLATFORMS.map((p) => {
                  const ps = v.publish?.[p];
                  if (!ps) return <span key={p} className="rounded-md bg-white/[0.03] px-2 py-1 text-[11px] text-ink-500">{PLATFORM_LABEL[p]} —</span>;
                  const map: Record<string, [string, React.ReactNode]> = {
                    done: ['bg-emerald-400/15 text-emerald-300', <CheckCircle2 size={11} key="i" />],
                    failed: ['bg-rose-500/15 text-rose-300', <XCircle size={11} key="i" />],
                    pending: ['bg-sky-400/10 text-sky-300', <Clock size={11} key="i" />],
                    running: ['bg-publish/15 text-publish', <RefreshCw size={11} className="animate-spin" key="i" />],
                    skipped: ['bg-white/[0.04] text-ink-400', <XCircle size={11} key="i" />],
                  };
                  const [cls, icon] = map[ps.status] ?? map.pending;
                  return (
                    <a key={p} href={ps.url} target="_blank" rel="noreferrer" title={ps.error?.message ?? (ps.scheduledAt ? `zaplanowano ${dateTime(ps.scheduledAt)}${ps.requiresConfirm && !ps.confirmedAt ? ' · czeka na potwierdzenie' : ''}` : '')} className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold ${cls}`}>
                      {icon}{PLATFORM_LABEL[p]}
                    </a>
                  );
                })}
              </div>
              {(v.unpublished || Object.values(v.publish ?? {}).some((p: any) => p?.status === 'failed')) && v.video && (
                <div className="rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3 text-xs text-amber-100">
                  <div className="mb-2">{v.unpublished ? `Film gotowy, NIE został opublikowany (${v.unpublished.reason}).` : `Publikacja nieudana: ${Object.entries(v.publish).filter(([, p]: any) => p?.status === 'failed').map(([pl, p]: any) => `${PLATFORM_LABEL[pl]} — ${p.error?.message}`).join('; ')}`} Plik jest tutaj:</div>
                  <PathActions path={v.video.path} />
                </div>
              )}
              {v.video && <div className="text-[11px] text-ink-500">{mb(v.video.size)} · {dateTime(v.video.mtime)}</div>}
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                {v.approval === 'pending' && (
                  <>
                    <Button size="sm" variant="success" icon={<ThumbsUp size={13} />} onClick={() => setPublishFor(v)}>Zatwierdź do publikacji</Button>
                    <Button size="sm" variant="danger" icon={<ThumbsDown size={13} />} onClick={() => api.post(`/api/videos/${encodeURIComponent(v.product)}/${v.n}/reject`).then(reload)}>Odrzuć</Button>
                  </>
                )}
                {v.video && v.approval !== 'pending' && <Button size="sm" variant="primary" icon={<Send size={13} />} onClick={() => setPublishFor(v)}>Opublikuj teraz</Button>}
                {v.video && <Button size="sm" icon={<Play size={13} />} onClick={() => window.open(v.video!.url, '_blank')}>Odtwórz</Button>}
                <Button size="sm" variant="ghost" disabled={st.running} icon={<RefreshCw size={13} />} onClick={() => api.post('/api/run/agent', { product: v.product, video: v.n, role: 'render', dryRun: true }).then(() => st.toast({ kind: 'info', title: `Renderuję ponownie video_${v.n}`, body: 'Ten sam montaż, nowy render + QA. Stary plik trafia do _archiwum.' })).catch((e) => st.toast({ kind: 'error', title: 'Nie ruszyło', body: e.message }))}>Wyrenderuj ponownie</Button>
              </div>
            </div>
          </motion.div>
        ))}
      </div>
      <PublishNowModal v={publishFor} onClose={() => { setPublishFor(null); reload(); }} />
    </div>
  );
}
