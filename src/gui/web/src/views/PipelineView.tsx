import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Play, Square, RotateCcw, FlaskConical, Send, PenLine, Mic, Clapperboard, Rocket, CheckCircle2, XCircle, Clock, Columns3, ShieldCheck, Sparkles, AlertTriangle, Brain,
} from 'lucide-react';
import { api } from '../lib/api';
import { ROLE_META, useStore, type AgentRun, type AgentStatus, type VideoTile } from '../lib/store';
import { useApi, useConfig, useNow } from '../lib/hooks';
import { secs, PLATFORM_LABEL } from '../lib/format';
import { Badge, Button, Modal, PathActions, Toggle, Spinner } from '../components/ui';
import { ConfirmPublishModal } from './ConfirmPublishModal';
import { CompareModal } from './CompareModal';

const STATUS_STYLE: Record<string, { color: string; label: string }> = {
  czeka: { color: '#6b7396', label: 'czeka' },
  myśli: { color: '#a78bfa', label: 'myśli' },
  pisze: { color: '#7c5cff', label: 'pisze' },
  waliduje: { color: '#fbbf24', label: 'waliduje' },
  poprawka: { color: '#fb923c', label: 'poprawka' },
  gotowe: { color: '#34d399', label: 'gotowe' },
  błąd: { color: '#f87171', label: 'błąd' },
  generuje: { color: '#34d399', label: 'nagrywa' },
  montaż: { color: '#22d3ee', label: 'montaż' },
  render: { color: '#60a5fa', label: 'render' },
};
const ACTIVE = new Set(['myśli', 'pisze', 'waliduje', 'generuje', 'montaż', 'render', 'poprawka']);

function StatusPill({ status }: { status: string }) {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.czeka;
  const active = ACTIVE.has(status);
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ color: s.color, background: `${s.color}1a` }}>
      <span className="relative flex h-2 w-2">
        {active && <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ background: s.color }} />}
        <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: s.color }} />
      </span>
      {s.label}
    </span>
  );
}

function AgentMeta({ a }: { a?: AgentRun }) {
  const now = useNow(!!a && !a.endedAt);
  if (!a) return null;
  const ms = (a.endedAt ?? now) - a.startedAt;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-400">
      <span title="model zwrócony przez providera (lub poziom opus/sonnet/haiku)" className="max-w-[160px] truncate">{a.model ?? a.tier}</span>
      <span className="flex items-center gap-1"><Clock size={11} />{secs(ms)}</span>
      {(a.outTokens > 0 || a.inTokens > 0) && <span>{a.inTokens ? `${a.inTokens}→` : ''}{a.outTokens} tok</span>}
    </div>
  );
}

function Tile({ children, color, onClick, active, delay = 0 }: { children: React.ReactNode; color: string; onClick?: () => void; active?: boolean; delay?: number }) {
  return (
    <motion.button
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, type: 'spring', stiffness: 300, damping: 28 }}
      whileHover={onClick ? { y: -2 } : undefined}
      onClick={onClick}
      disabled={!onClick}
      className={`group relative w-full overflow-hidden rounded-xl border bg-ink-900/70 p-3.5 text-left transition ${onClick ? 'cursor-pointer hover:bg-ink-800/80' : 'cursor-default'}`}
      style={{ borderColor: active ? `${color}66` : 'rgba(255,255,255,0.06)', boxShadow: active ? `0 0 0 1px ${color}22, 0 8px 30px -12px ${color}55` : undefined }}
    >
      <span className="absolute left-0 top-0 h-full w-[3px]" style={{ background: color, opacity: active ? 1 : 0.35 }} />
      {children}
    </motion.button>
  );
}

function StageCard({ n, title, icon, color, state, children, subtitle }: { n: string; title: string; icon: React.ReactNode; color: string; state?: string; children: React.ReactNode; subtitle: string }) {
  return (
    <div className="card relative flex min-w-0 flex-col p-4" style={state === 'active' ? { borderColor: `${color}55`, boxShadow: `0 0 60px -30px ${color}` } : undefined}>
      <div className="mb-4 flex items-center gap-3">
        <div className="grid h-9 w-9 place-items-center rounded-xl" style={{ background: `${color}1f`, color }}>{icon}</div>
        <div className="min-w-0">
          <div className="label">{n}</div>
          <div className="truncate text-sm font-bold">{title}</div>
        </div>
        <div className="ml-auto">
          {state === 'done' ? (
            <motion.div initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 300 }}><CheckCircle2 size={20} className="text-emerald-400" /></motion.div>
          ) : state === 'active' ? <Spinner className="text-ink-300" /> : null}
        </div>
      </div>
      <div className="mb-3 text-[11px] text-ink-500">{subtitle}</div>
      <div className="flex flex-1 flex-col gap-2.5">{children}</div>
    </div>
  );
}

function Connector({ active, done }: { active: boolean; done: boolean }) {
  return (
    <div className="hidden w-8 shrink-0 items-center xl:flex">
      <svg width="32" height="12" className="overflow-visible">
        <line x1="0" y1="6" x2="32" y2="6" stroke={done ? '#34d399' : active ? '#7c5cff' : '#2a3048'} strokeWidth="2" strokeDasharray="4 4">
          {active && <animate attributeName="stroke-dashoffset" from="16" to="0" dur="0.6s" repeatCount="indefinite" />}
        </line>
        <path d="M27 1 L32 6 L27 11" fill="none" stroke={done ? '#34d399' : active ? '#7c5cff' : '#2a3048'} strokeWidth="2" />
      </svg>
    </div>
  );
}

function progressOf(tiles: VideoTile[]) {
  if (!tiles.length) return 0;
  let done = 0;
  for (const t of tiles) {
    if (t.script.status === 'gotowe') done++;
    if (t.voice.status === 'gotowe') done++;
    done += t.video.status === 'gotowe' ? 1 : t.video.status === 'render' ? t.video.pct / 100 : 0;
    if (t.publish.planned.length || t.publish.unpublished || t.publish.done.length || t.publish.approval) done++;
  }
  return Math.min(1, done / (tiles.length * 4));
}

export function PipelineView() {
  const st = useStore();
  const { data: products } = useApi<Array<{ id: string; nazwa: string; warnings: string[] }>>('/api/products');
  const { config, save } = useConfig();
  const [product, setProduct] = useState<string>(() => localStorage.getItem('product') ?? '');
  const [count, setCount] = useState(5);
  const [dryRun, setDryRun] = useState(true);
  const [approve, setApprove] = useState(false);
  const [fresh, setFresh] = useState(true);
  const [publish, setPublish] = useState<boolean | null>(null);
  const [confirmLive, setConfirmLive] = useState(false);
  const [compare, setCompare] = useState(false);
  const [confirmQueue, setConfirmQueue] = useState(false);
  const queue = useApi<{ waitingConfirm: unknown[] }>('/api/publish', { refreshOn: /publikac|kolejk|zatwierdz/i, intervalMs: 20000 });

  useEffect(() => {
    if (!product && products?.length) setProduct(products[0].id);
  }, [products, product]);
  useEffect(() => {
    if (product) localStorage.setItem('product', product);
  }, [product]);
  useEffect(() => {
    if (config && publish === null) setPublish(config.publish.autoAfterRender ?? true);
    if (config && count === 5) setCount(config.videosPerProduct ?? 5);
  }, [config]); // eslint-disable-line react-hooks/exhaustive-deps

  // While a run is active, show its real flags (they may differ from the toggles after a reload).
  useEffect(() => {
    if (!st.running || !st.runArgs.length) return;
    const a = st.runArgs;
    setDryRun(a.includes('--dry-run'));
    setApprove(a.includes('--approve'));
    if (a.includes('--no-publish')) setPublish(false);
    else if (a.includes('--publish')) setPublish(true);
    const i = a.indexOf('--product');
    if (i >= 0) setProduct(a[i + 1]);
    const c = a.indexOf('--count');
    if (c >= 0) setCount(Number(a[c + 1]));
  }, [st.running, st.runArgs]);

  const tiles = useMemo(() => Object.values(st.tiles).sort((a, b) => a.product.localeCompare(b.product) || a.n - b.n), [st.tiles]);
  const progress = progressOf(tiles);

  const start = async (force = false) => {
    if (st.running) return;
    if (!dryRun && publish && !force) return setConfirmLive(true);
    setConfirmLive(false);
    try {
      await api.post('/api/run/start', { product, count, dryRun, approve, publish, redo: fresh ? 'script' : undefined });
    } catch (e) {
      st.toast({ kind: 'error', title: 'Nie wystartowano', body: (e as Error).message });
    }
  };
  // Enter = START (outside text fields)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === 'Enter' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag) && !(e.target as HTMLElement)?.isContentEditable && !st.selectedAgent) start();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const agentFor = (id?: string) => (id ? st.agents[id] : undefined);
  const viralAgents = Object.values(st.agents).filter((a) => a.role === 'viral').sort((a, b) => b.startedAt - a.startedAt);
  const waiting = queue.data?.waitingConfirm?.length ?? 0;

  return (
    <div className="space-y-6">
      {/* control bar */}
      <div className="card relative overflow-hidden p-6">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-brand/20 blur-3xl" />
        <div className="relative flex flex-wrap items-end gap-6">
          <div className="min-w-[240px] flex-1">
            <div className="label mb-2">Produkt</div>
            <select className="input text-base font-semibold" value={product} onChange={(e) => setProduct(e.target.value)} disabled={st.running}>
              {(products ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.nazwa || p.id}{p.warnings.length ? `  ⚠ ${p.warnings.length}` : ''}</option>
              ))}
            </select>
          </div>
          <div>
            <div className="label mb-2">Liczba filmów</div>
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-ink-900 p-1">
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                <button key={n} disabled={st.running} onClick={() => setCount(n)} className={`h-9 w-9 rounded-lg text-sm font-bold transition ${count === n ? 'bg-brand text-white shadow-lg shadow-brand/30' : 'text-ink-400 hover:bg-white/[0.05]'}`}>{n}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <div className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${dryRun ? 'border-amber-400/40 bg-amber-400/10' : 'border-rose-500/30 bg-rose-500/10'}`}>
              <Toggle on={dryRun} onChange={setDryRun} tone="amber" label={<span className="flex items-center gap-1.5 font-bold"><FlaskConical size={15} />DRY-RUN</span>} />
              <span className={`text-xs font-semibold ${dryRun ? 'text-amber-300' : 'text-rose-300'}`}>{dryRun ? 'nic nie zostanie opublikowane' : 'TRYB LIVE — publikacja naprawdę'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-5 px-1">
              <Toggle on={!!publish} onChange={setPublish} tone="emerald" label={<span className="flex items-center gap-1.5"><Send size={14} />Publikuj filmy po renderze</span>} hint="Nadpisuje publish.autoAfterRender tylko dla tego przebiegu" />
              {config && publish !== (config.publish.autoAfterRender ?? true) && (
                <button className="text-xs text-brand hover:underline" onClick={() => save({ ...config, publish: { ...config.publish, autoAfterRender: publish } }).then(() => st.toast({ kind: 'ok', title: 'Zapisano jako domyślne' }))}>zapisz jako domyślne</button>
              )}
              <Toggle on={approve} onChange={setApprove} label={<span className="flex items-center gap-1.5"><ShieldCheck size={14} />Zatwierdzanie</span>} hint="--approve: filmy czekają na Twoją decyzję w zakładce Filmy" />
              <Toggle on={fresh} onChange={setFresh} tone="emerald" label={<span className="flex items-center gap-1.5"><PenLine size={14} />Nowe filmy od zera</span>} hint="Włączone: agenci piszą nowe skrypty, potem nowy głos i render (stare pliki trafiają do _archiwum). Wyłączone: START tylko dokańcza to, czego brakuje." />
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {st.running ? (
              <Button variant="danger" size="lg" icon={<Square size={18} />} onClick={() => api.post('/api/run/stop')}>STOP</Button>
            ) : (
              <>
                <Button size="lg" variant="soft" icon={<RotateCcw size={18} />} onClick={() => api.post('/api/run/resume', { retryFailed: true }).catch((e) => st.toast({ kind: 'error', title: 'Nie wznowiono', body: e.message }))} title="Kontynuuje ostatni przebieg ze state.json i ponawia nieudane kroki">WZNÓW</Button>
                <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}>
                  <Button size="lg" variant="primary" disabled={!product} icon={<Play size={20} fill="currentColor" />} onClick={() => start()} className="px-10 text-lg" title="Enter">START</Button>
                </motion.div>
              </>
            )}
          </div>
        </div>
        {/* progress */}
        <div className="relative mt-6">
          <div className="mb-1.5 flex justify-between text-xs text-ink-400">
            <span>{st.running ? st.activity : st.summary ? 'Ostatni przebieg zakończony' : 'Gotowy do startu'} {st.dryRun && tiles.length > 0 && <Badge color="#fbbf24">DRY-RUN</Badge>}</span>
            <span className="font-mono">{Math.round(progress * 100)}%</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-white/[0.05]">
            <motion.div className="h-full rounded-full bg-gradient-to-r from-brand via-fuchsia-500 to-emerald-400" initial={{ width: 0 }} animate={{ width: `${progress * 100}%` }} transition={{ type: 'spring', stiffness: 60, damping: 20 }} />
          </div>
        </div>
      </div>

      <AnimatePresence>
        {waiting > 0 && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="card flex items-center gap-4 border-publish/40 p-4">
            <AlertTriangle className="text-publish" />
            <div className="flex-1 text-sm"><b>{waiting} post(ów) czeka na Twoje potwierdzenie</b> przed pierwszą publikacją na żywo.</div>
            <Button variant="primary" onClick={() => setConfirmQueue(true)}>Przejrzyj i potwierdź</Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* stages */}
      <div className="flex items-stretch gap-0">
        <div className="hidden w-24 shrink-0 flex-col items-center justify-start pt-8 xl:flex">
          <motion.div animate={st.running ? { scale: [1, 1.08, 1] } : {}} transition={{ repeat: Infinity, duration: 1.8 }} className={`grid h-16 w-16 place-items-center rounded-full ${st.running ? 'bg-brand shadow-[0_0_40px_-5px] shadow-brand' : 'bg-ink-700'}`}>
            <Rocket size={24} />
          </motion.div>
          <div className="label mt-2">START</div>
        </div>
        <Connector active={st.stages.scripts === 'active'} done={st.stages.scripts === 'done'} />
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))]">
          <StageCard n="Etap 1" title="Skrypty" subtitle="5 agentów kreatywnych + walidator + redaktor viralowy" icon={<PenLine size={18} />} color="#a78bfa" state={st.stages.scripts}>
            {tiles.length === 0 && <EmptyTiles />}
            {viralAgents.slice(0, 1).map((v) => (
              <button key={v.id} onClick={() => st.select(v.id)} className="mb-2 flex w-full items-center gap-2 rounded-xl border border-viral/30 bg-rose-500/[0.06] px-3 py-2 text-left text-xs hover:bg-rose-500/[0.12]">
                <span className="font-semibold text-viral">{ROLE_META.viral.label}</span>
                <span className="text-ink-400">{v.product}</span>
                <span className="ml-auto"><StatusPill status={v.status} /></span>
              </button>
            ))}
            {tiles.map((t, i) => {
              const a = agentFor(t.script.agentId);
              const role = a?.role ?? 'writer';
              return (
                <Tile key={t.product + t.n} color={ROLE_META[role].color} active={ACTIVE.has(t.script.status)} onClick={t.script.agentId ? () => st.select(t.script.agentId!) : undefined} delay={i * 0.04}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold">Film {t.n}</span>
                    <StatusPill status={t.script.status} />
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs">
                    <span style={{ color: ROLE_META[role].color }} className="font-semibold">{ROLE_META[role].label}</span>
                    {t.script.attempt > 0 && <Badge color="#fb923c">próba {t.script.attempt + 1}</Badge>}
                    {(t.script.chars || t.script.words) && <span className="text-ink-400">{t.script.chars ? `${t.script.chars} znaków` : `${t.script.words} słów`}</span>}
                    {t.script.viral && <Badge color={t.script.viral.rewritten ? '#f43f5e' : t.script.viral.score >= 7 ? '#34d399' : '#fbbf24'}>{t.script.viral.rewritten ? `przepisany · ${t.script.viral.score}/10` : t.script.viral.rejected ? `viral ${t.script.viral.score}/10 · poprawka odrzucona` : `viral ${t.script.viral.score}/10`}</Badge>}
                    {t.script.viral?.best && <Badge color="#a78bfa">najlepszy</Badge>}
                  </div>
                  <AgentMeta a={a} />
                </Tile>
              );
            })}
          </StageCard>
          <StageCard n="Etap 2" title="Voiceover" subtitle="warstwa TTS z fallbackiem" icon={<Mic size={18} />} color="#34d399" state={st.stages.voice}>
            {tiles.length === 0 && <EmptyTiles />}
            {tiles.map((t, i) => (
              <Tile key={t.product + t.n} color="#34d399" active={t.voice.status === 'generuje'} delay={i * 0.04}>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold">Film {t.n}</span>
                  <StatusPill status={t.voice.status} />
                </div>
                <div className="mt-2 text-[11px] text-ink-400">
                  {t.voice.provider ? `${t.voice.provider} · ${secs(t.voice.durationMs)}` : t.voice.error ? <span className="text-rose-300">{t.voice.error.slice(0, 90)}</span> : t.voice.status === 'gotowe' ? 'z poprzedniego przebiegu' : 'czeka na skrypt'}
                </div>
              </Tile>
            ))}
          </StageCard>
          <StageCard n="Etap 3" title="Montaż i render" subtitle="5 workerów Remotion + QA ffprobe" icon={<Clapperboard size={18} />} color="#22d3ee" state={st.stages.video}>
            <MediaCleanBelt />
            {tiles.length === 0 && <EmptyTiles />}
            {tiles.map((t, i) => (
              <Tile key={t.product + t.n} color={t.video.status === 'render' ? '#60a5fa' : '#22d3ee'} active={t.video.status === 'montaż' || t.video.status === 'render'} onClick={t.video.agentId ? () => st.select(t.video.agentId!) : undefined} delay={i * 0.04}>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold">Film {t.n}</span>
                  <StatusPill status={t.video.status} />
                </div>
                {t.video.status === 'render' && (
                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                    <motion.div className="h-full bg-render" animate={{ width: `${t.video.pct}%` }} />
                  </div>
                )}
                <div className="mt-2 flex flex-wrap gap-x-3 text-[11px] text-ink-400">
                  {t.video.shots && <span>{t.video.shots} ujęć · {t.video.preset ? `${t.video.preset} · ` : ''}{t.video.source === 'agent' ? 'montaż agenta' : 'montaż awaryjny'}</span>}
                  {t.video.status === 'gotowe' && <span className="text-emerald-300">QA ✓ 1080×1920</span>}
                  {t.video.status === 'gotowe' && t.video.path && <a href={`/files/by-path?p=${encodeURIComponent(t.video.path)}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="font-bold text-brand hover:underline">▶ obejrzyj</a>}
                </div>
                <AgentMeta a={agentFor(t.video.agentId)} />
              </Tile>
            ))}
          </StageCard>
          <StageCard n="Etap 4" title="Publikacja" subtitle="kolejka z odstępami" icon={<Send size={18} />} color="#fb923c" state={st.stages.publish}>
            {tiles.length === 0 && <EmptyTiles />}
            {tiles.map((t, i) => (
              <PublishTile key={t.product + t.n} t={t} delay={i * 0.04} />
            ))}
          </StageCard>
        </div>
      </div>

      {tiles.some((t) => t.script.status === 'gotowe') && (
        <div className="flex justify-end">
          <Button icon={<Columns3 size={16} />} onClick={() => setCompare(true)}>Porównaj skrypty obok siebie</Button>
        </div>
      )}

      <AnimatePresence>{st.summary && !st.running && <Summary key="summary" s={st.summary} />}</AnimatePresence>

      <Modal open={confirmLive} onClose={() => setConfirmLive(false)} title="Start w trybie LIVE">
        <p className="text-sm text-ink-300">
          DRY-RUN jest <b className="text-rose-300">wyłączony</b>, a publikacja po renderze <b>włączona</b>. Filmy trafią do kolejki, ale <b>nic nie wyjdzie bez Twojego potwierdzenia</b>: przed pierwszą publikacją pokażę listę filmów i platform do zatwierdzenia.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={() => setConfirmLive(false)}>Anuluj</Button>
          <Button variant="primary" icon={<Play size={16} />} onClick={() => start(true)}>Startuj</Button>
        </div>
      </Modal>
      <ConfirmPublishModal open={confirmQueue} onClose={() => { setConfirmQueue(false); queue.reload(); }} />
      <CompareModal open={compare} onClose={() => setCompare(false)} product={tiles[0]?.product ?? product} />
    </div>
  );
}

function EmptyTiles() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.06] py-10 text-center text-xs text-ink-500">
      <Sparkles size={18} className="mb-2" />
      Naciśnij START
    </div>
  );
}

function PublishTile({ t, delay }: { t: VideoTile; delay: number }) {
  const p = t.publish;
  return (
    <Tile color="#fb923c" active={false} delay={delay}>
      <div className="flex items-center justify-between">
        <span className="text-sm font-bold">Film {t.n}</span>
        {p.approval && <Badge color="#fbbf24">do zatwierdzenia</Badge>}
      </div>
      {p.unpublished ? (
        <div className="mt-2 space-y-2" onClick={(e) => e.stopPropagation()}>
          <div className="text-[11px] leading-snug text-amber-200">Film gotowy, NIE został opublikowany ({p.unpublished.reason}).</div>
          <PathActions path={p.unpublished.path} compact />
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {['tiktok', 'facebook', 'youtube', 'instagram'].map((pl) => {
            const done = p.done.includes(pl);
            const err = p.errors.find((e) => e.platform === pl);
            const planned = p.planned.includes(pl);
            if (!done && !err && !planned) return null;
            return (
              <span key={pl} title={err?.error} className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${done ? 'bg-emerald-400/15 text-emerald-300' : err ? 'bg-rose-500/15 text-rose-300' : 'bg-white/[0.05] text-ink-300'}`}>
                {done ? <CheckCircle2 size={10} /> : err ? <XCircle size={10} /> : <Clock size={10} />}
                {PLATFORM_LABEL[pl]}
              </span>
            );
          })}
          {!p.planned.length && !p.done.length && !p.errors.length && <span className="text-[11px] text-ink-500">czeka na render</span>}
        </div>
      )}
      {p.errors.length > 0 && t.video.path && <div className="mt-2 text-[10px] text-ink-400" onClick={(e) => e.stopPropagation()}><PathActions path={t.video.path} compact /></div>}
    </Tile>
  );
}

// The summary comes in as a prop: during the exit animation (a new run has just cleared it in the
// store) AnimatePresence re-renders this with its last props, so it must not read the store.
function Summary({ s }: { s: { rows: Array<Record<string, unknown>>; failures: string[] } }) {
  const cols = s.rows[0] ? Object.keys(s.rows[0]) : [];
  return (
    <motion.div initial={{ opacity: 0, y: 20, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} className="card p-6">
      <div className="mb-4 flex items-center gap-3">
        <motion.div initial={{ rotate: -30, scale: 0 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 260 }}>
          {s.failures.length ? <AlertTriangle className="text-amber-400" /> : <CheckCircle2 className="text-emerald-400" />}
        </motion.div>
        <h3 className="text-lg font-bold">Podsumowanie przebiegu</h3>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>{cols.map((c) => <th key={c} className="label px-3 py-2 text-left">{c}</th>)}</tr>
          </thead>
          <tbody>
            {s.rows.map((r, i) => (
              <tr key={i} className="border-t border-white/[0.05]">{cols.map((c) => <td key={c} className="px-3 py-2 font-mono">{String(r[c])}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.failures.length > 0 && (
        <div className="mt-4 space-y-1.5">
          <div className="label">Nie udało się</div>
          {s.failures.map((f, i) => <div key={i} className="rounded-lg bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-200">{f}</div>)}
        </div>
      )}
    </motion.div>
  );
}

export { StatusPill, Brain };
export type { AgentStatus };

/** Status of the burned-in text removal (shown in stage 3). */
function MediaCleanBelt() {
  const mc = useStore((s) => s.mediaClean);
  const entries = Object.entries(mc).filter(([f]) => !f.startsWith('__'));
  if (!entries.length) return null;
  const global = mc['*'];
  const files = entries.filter(([f]) => f !== '*');
  const cleaned = files.filter(([, v]) => v.status === 'cleaned').length;
  const clean = files.filter(([, v]) => v.status === 'clean').length;
  const failed = files.filter(([, v]) => v.status === 'failed');
  const busy = files.find(([, v]) => v.status === 'checking' || v.status === 'removing');
  return (
    <div className={`mb-2 rounded-xl border px-3 py-2 text-xs ${global?.status === 'failed' || failed.length ? 'border-rose-400/30 bg-rose-500/[0.07]' : 'border-white/[0.06] bg-white/[0.02]'}`}>
      <div className="font-semibold">Napisy na klipach</div>
      {global ? (
        <div className={global.status === 'failed' ? 'text-rose-300' : 'text-ink-400'}>{global.status === 'off' ? 'usuwanie wyłączone' : global.error}</div>
      ) : (
        <div className="text-ink-400">
          {busy ? `${busy[1].status === 'checking' ? 'sprawdzam' : 'usuwam napisy'} ${busy[1].pos ?? ''} (${busy[0].length > 24 ? busy[0].slice(0, 22) + '…' : busy[0]}) · ` : ''}
          {cleaned} wyczyszczonych · {clean} bez napisów{failed.length ? ` · ${failed.length} błąd` : ''}
        </div>
      )}
      {failed.slice(0, 3).map(([f, v]) => <div key={f} className="mt-1 truncate text-rose-300" title={`${f}: ${v.error}`}>{f.length > 28 ? f.slice(0, 26) + '…' : f}: {String(v.error ?? '').slice(0, 120)}</div>)}
      {failed.length > 3 && <div className="mt-1 text-rose-300/80">+{failed.length - 3} więcej (pełne powody w zakładce Logi)</div>}
    </div>
  );
}
