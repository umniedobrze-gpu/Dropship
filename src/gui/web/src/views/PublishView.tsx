import React, { useState } from 'react';
import { Send, AlertTriangle, Info, XCircle, CheckCircle2, Clock, RefreshCw, Ban, Link2, PlayCircle } from 'lucide-react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { useStore } from '../lib/store';
import { dateTime, PLATFORM_LABEL } from '../lib/format';
import { Badge, Button, Empty, PathActions, Section, Toggle } from '../components/ui';
import { ConfirmPublishModal } from './ConfirmPublishModal';

interface PubData {
  items: Array<{ product: string; n: number; platform: string; status: string; scheduledAt?: string; postId?: string; url?: string; error?: { message: string }; requiresConfirm?: boolean; confirmedAt?: string; path: string; attempts: number }>;
  tokens: Record<string, { connected: boolean; savedAt?: string; expiresAt?: number | null; refreshExpiresAt?: number | null; extra?: Record<string, string> }>;
  warnings: Array<{ platform: string; level: 'warn' | 'error' | 'info'; text: string }>;
  waitingConfirm: unknown[];
  spacing: { minHours: number; maxHours: number };
  autoAfterRender: boolean;
  busy: { run: boolean; worker: boolean };
}

const PL_COLOR: Record<string, string> = { tiktok: '#ff2d55', facebook: '#1877f2', youtube: '#ff0000', instagram: '#e1306c' };

export function PublishView() {
  const { data, reload } = useApi<PubData>('/api/publish', { refreshOn: /publik|opublik|kolejk/i, intervalMs: 15000 });
  const sched = useApi<{ on: boolean }>('/api/publish/scheduler');
  const toast = useStore((s) => s.toast);
  const [confirm, setConfirm] = useState(false);
  const act = (url: string, body: unknown, msg: string) => api.post(url, body).then(() => { toast({ kind: 'ok', title: msg }); reload(); }).catch((e) => toast({ kind: 'error', title: 'Błąd', body: e.message }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Publikacja</h1>
          <p className="mt-1 text-sm text-ink-400">Kolejka postów z odstępami {data?.spacing.minHours}–{data?.spacing.maxHours} h na platformę. Publikacja po renderze: <b>{data?.autoAfterRender ? 'włączona' : 'wyłączona'}</b>.</p>
        </div>
        <div className="flex items-center gap-4">
          <Toggle on={!!sched.data?.on} onChange={(on) => api.put('/api/publish/scheduler', { on }).then(sched.reload)} tone="emerald" label="Harmonogram w tle" hint="Gdy panel działa, co minutę publikuje posty, których czas nadszedł (tylko potwierdzone)." />
          <Button icon={<PlayCircle size={15} />} disabled={data?.busy.worker} onClick={() => act('/api/publish/worker', {}, 'Uruchomiono publikację zaległych postów')}>Publikuj zaległe teraz</Button>
        </div>
      </div>

      {(data?.waitingConfirm.length ?? 0) > 0 && (
        <div className="card flex items-center gap-4 border-publish/40 p-4">
          <AlertTriangle className="text-publish" />
          <div className="flex-1 text-sm"><b>{data!.waitingConfirm.length} post(ów)</b> czeka na potwierdzenie przed publikacją na żywo.</div>
          <Button variant="primary" onClick={() => setConfirm(true)}>Przejrzyj i potwierdź</Button>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {['tiktok', 'facebook', 'youtube', 'instagram'].map((pl) => {
          const t = data?.tokens[pl];
          const items = data?.items.filter((i) => i.platform === pl) ?? [];
          return (
            <div key={pl} className="card p-5">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: PL_COLOR[pl] }} />
                <b>{PLATFORM_LABEL[pl]}</b>
                <span className="ml-auto">{t?.connected ? <Badge color="#34d399">połączono</Badge> : <Badge color="#f87171">brak tokenu</Badge>}</span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-lg bg-white/[0.03] py-2"><div className="text-lg font-bold">{items.filter((i) => i.status === 'pending').length}</div>w kolejce</div>
                <div className="rounded-lg bg-white/[0.03] py-2"><div className="text-lg font-bold text-emerald-300">{items.filter((i) => i.status === 'done').length}</div>opublik.</div>
                <div className="rounded-lg bg-white/[0.03] py-2"><div className="text-lg font-bold text-rose-300">{items.filter((i) => i.status === 'failed').length}</div>błędy</div>
              </div>
              {t?.extra && Object.values(t.extra).some(Boolean) && <div className="mt-2 truncate text-xs text-ink-400">{Object.values(t.extra).filter(Boolean).join(' · ')}</div>}
              {!t?.connected && <code className="mt-3 block rounded-lg bg-ink-900 px-2 py-1.5 font-mono text-[11px] text-ink-300">npm run auth:{pl}</code>}
              <div className="mt-3 space-y-1.5">
                {data?.warnings.filter((w) => w.platform === pl && w.level !== 'error').map((w, i) => (
                  <div key={i} className={`flex gap-1.5 text-[11px] leading-snug ${w.level === 'warn' ? 'text-amber-200' : 'text-ink-400'}`}>{w.level === 'warn' ? <AlertTriangle size={12} className="mt-0.5 shrink-0" /> : <Info size={12} className="mt-0.5 shrink-0" />}{w.text}</div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <Section title="Kolejka postów" desc="Posty z pipeline'u uruchomionego z panelu w trybie live czekają na Twoje potwierdzenie przed pierwszą publikacją.">
        {!data?.items.length && <Empty icon={<Send size={28} />} title="Kolejka jest pusta" />}
        <div className="space-y-2">
          {data?.items.map((i) => (
            <div key={`${i.product}${i.n}${i.platform}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.06] bg-ink-900/60 px-4 py-3 text-sm">
              <span className="h-2 w-2 rounded-full" style={{ background: PL_COLOR[i.platform] }} />
              <b className="w-24">{PLATFORM_LABEL[i.platform]}</b>
              <span className="w-56 truncate">{i.product} · video_{i.n}</span>
              <span className="flex w-40 items-center gap-1.5 font-mono text-xs text-ink-400"><Clock size={12} />{dateTime(i.scheduledAt)}</span>
              <span className="flex-1">
                {i.status === 'done' && <span className="inline-flex items-center gap-1 text-emerald-300"><CheckCircle2 size={14} />opublikowany {i.url && <a className="ml-1 inline-flex items-center gap-1 text-brand hover:underline" href={i.url} target="_blank" rel="noreferrer"><Link2 size={12} />{i.postId}</a>}</span>}
                {i.status === 'pending' && (i.requiresConfirm && !i.confirmedAt ? <Badge color="#fb923c">czeka na potwierdzenie</Badge> : <Badge color="#60a5fa">zaplanowany</Badge>)}
                {i.status === 'running' && <Badge color="#fb923c">wysyłanie…</Badge>}
                {i.status === 'skipped' && <Badge color="#6b7396">pominięty</Badge>}
                {i.status === 'failed' && <span className="text-xs text-rose-300"><XCircle size={13} className="mr-1 inline" />{i.error?.message}</span>}
              </span>
              <span className="flex gap-1.5">
                {i.status === 'failed' && <Button size="sm" icon={<RefreshCw size={13} />} onClick={() => act('/api/publish/retry', i, 'Ponawiam publikację')}>Ponów</Button>}
                {i.status === 'pending' && <Button size="sm" variant="ghost" icon={<Ban size={13} />} onClick={() => act('/api/publish/cancel', i, 'Usunięto z kolejki (film zostaje na dysku)')}>Anuluj</Button>}
              </span>
              {i.status === 'failed' && <div className="w-full"><PathActions path={i.path} /></div>}
            </div>
          ))}
        </div>
      </Section>
      <ConfirmPublishModal open={confirm} onClose={() => { setConfirm(false); reload(); }} />
    </div>
  );
}
