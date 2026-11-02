import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, Brain, Wrench, MessageSquare, AlertTriangle, CheckCircle2, XCircle, Copy, History, FileCode2, Radio, Trophy, Info } from 'lucide-react';
import { ROLE_META, useStore, type AgentRun, type Bubble } from '../lib/store';
import { api, copyText } from '../lib/api';
import { secs, time, words, dateTime } from '../lib/format';
import { Badge, Button, Tabs } from '../components/ui';
import { PromptEditor } from './PromptEditor';
import { StatusPill } from './PipelineView';

type Tab = 'output' | 'prompt' | 'wynik' | 'historia' | 'raw';

function parseJson(raw?: string): any {
  if (!raw) return null;
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  for (const c of [fence?.[1], raw]) {
    if (!c) continue;
    const s = c.indexOf('{');
    const e = c.lastIndexOf('}');
    if (s >= 0 && e > s)
      try {
        return JSON.parse(c.slice(s, e + 1));
      } catch {
        /* next */
      }
  }
  return null;
}

function BubbleView({ b }: { b: Bubble }) {
  const cfg = {
    text: { icon: <MessageSquare size={14} />, cls: 'border-white/[0.06] bg-ink-800/70', title: 'Agent' },
    thinking: { icon: <Brain size={14} />, cls: 'border-violet-400/20 bg-violet-500/[0.07] italic text-ink-300', title: 'Rozumowanie' },
    tool: { icon: <Wrench size={14} />, cls: 'border-cyan-400/20 bg-cyan-500/[0.06] font-mono text-xs', title: 'Narzędzie' },
    toolResult: { icon: <FileCode2 size={14} />, cls: 'border-white/[0.06] bg-ink-900 font-mono text-xs', title: 'Wynik narzędzia' },
    error: { icon: <AlertTriangle size={14} />, cls: 'border-rose-400/30 bg-rose-500/10 text-rose-200', title: 'Błąd' },
    validation: { icon: b.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />, cls: b.ok ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100' : 'border-amber-400/30 bg-amber-500/10 text-amber-100', title: 'Walidacja' },
    info: { icon: <Info size={14} />, cls: 'border-sky-400/20 bg-sky-500/[0.06] text-sky-100', title: 'Info' },
  }[b.kind];
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={`rounded-2xl border p-3.5 ${cfg.cls}`}>
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-400">
        {cfg.icon}
        {cfg.title}
        <span className="ml-auto font-normal normal-case tracking-normal">{time(b.t)}</span>
      </div>
      <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{b.text}</div>
    </motion.div>
  );
}

function Output({ a }: { a: AgentRun }) {
  const end = useRef<HTMLDivElement>(null);
  // braces matter: newer Chrome returns a Promise from scrollIntoView, which React would call as a cleanup
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [a.bubbles]);
  const writing = a.status === 'pisze' || a.status === 'myśli' || a.status === 'waliduje';
  return (
    <div className="space-y-3">
      {a.endedAt && !a.reasoning && (
        <div className="flex gap-2 rounded-xl border border-sky-400/20 bg-sky-500/[0.06] p-3 text-xs text-sky-100">
          <Info size={14} className="mt-0.5 shrink-0" />
          Ten model/provider nie zwrócił rozumowania (bloków „thinking”) w strumieniu. Widać tylko to, co agent faktycznie wysłał: tekst odpowiedzi i ewentualne kroki narzędzi. Agenci w tym pipeline nie używają narzędzi, więc oś czasu to przede wszystkim tekst.
        </div>
      )}
      {a.bubbles.length === 0 && (
        <div className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-ink-800/50 p-4 text-sm text-ink-400">
          <span className="flex gap-1">{[0, 1, 2].map((i) => <motion.span key={i} className="h-2 w-2 rounded-full bg-brand" animate={{ opacity: [0.2, 1, 0.2] }} transition={{ repeat: Infinity, duration: 1.2, delay: i * 0.2 }} />)}</span>
          Agent myśli… (pierwsze tokeny pojawią się tutaj)
        </div>
      )}
      {a.bubbles.map((b, i) => (
        <div key={i} className={writing && i === a.bubbles.length - 1 && b.kind === 'text' ? 'caret' : ''}>
          <BubbleView b={b} />
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

function Result({ a }: { a: AgentRun }) {
  const toast = useStore((s) => s.toast);
  const j = useMemo(() => parseJson(a.result), [a.result]);
  if (!a.result) return <div className="text-sm text-ink-400">{a.status === 'błąd' ? a.error : 'Wynik pojawi się po zakończeniu pracy agenta.'}</div>;
  const copy = (t: string) => copyText(t).then(() => toast({ kind: 'ok', title: 'Skopiowano' }));
  if (a.role === 'writer' && j?.tekst) {
    const w = words(j.tekst);
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge color="#a78bfa">{j.tekst.replace(/\s+/g, ' ').trim().length} znaków · {w} słów</Badge>
          <Badge color="#34d399">~{Math.round(j.tekst.replace(/\s+/g, ' ').trim().length / 16)} s czytania</Badge>
          {j.glos?.id && <Badge color="#f472b6">głos: {j.glos.id}</Badge>}
          <Button size="sm" icon={<Copy size={13} />} className="ml-auto" onClick={() => copy(j.tekst)}>Kopiuj tekst lektora</Button>
        </div>
        <div className="rounded-2xl border border-writer/25 bg-gradient-to-b from-violet-500/[0.08] to-transparent p-6">
          <div className="label mb-2 text-writer">Hook</div>
          <div className="mb-5 text-xl font-bold leading-snug">{j.hook}</div>
          <div className="label mb-2">Tekst lektora</div>
          <div className="text-[15px] leading-8 text-ink-100">{j.tekst}</div>
        </div>
        {j.ocena_produktu && (
          <div className="rounded-2xl border border-white/[0.06] p-4">
            <div className="label mb-3">Ocena produktu przez agenta</div>
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              {Object.entries(j.ocena_produktu).map(([k, v]) => (
                <div key={k}><span className="text-ink-400">{k.replace(/_/g, ' ')}: </span>{Array.isArray(v) ? v.join(', ') : String(v)}</div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }
  if (a.role === 'validator' && j) {
    return (
      <div className={`rounded-2xl border p-5 ${j.zaakceptowany ? 'border-emerald-400/30 bg-emerald-500/[0.06]' : 'border-amber-400/30 bg-amber-500/[0.06]'}`}>
        <div className="mb-3 flex items-center gap-2 text-lg font-bold">{j.zaakceptowany ? <><CheckCircle2 className="text-emerald-400" /> Zaakceptowany</> : <><XCircle className="text-amber-400" /> Odrzucony</>}</div>
        {[...(j.problemy ?? []), ...(j.sugestie ?? []).map((s: string) => `Sugestia: ${s}`)].map((p: string, i: number) => <div key={i} className="mt-1.5 text-sm">• {p}</div>)}
      </div>
    );
  }
  if (a.role === 'viral' && Array.isArray(j?.oceny)) {
    return (
      <div className="space-y-3">
        {j.oceny.map((o: any) => (
          <div key={o.numer} className={`rounded-2xl border p-4 ${o.nowy_tekst ? 'border-rose-400/30 bg-rose-500/[0.06]' : 'border-white/[0.06]'}`}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <b>Skrypt {o.numer}</b>
              <Badge color={o.ocena >= 7 ? '#34d399' : '#fbbf24'}>{o.ocena}/10</Badge>
              {j.najlepszy === o.numer && <Badge color="#a78bfa">najlepszy</Badge>}
              {o.nowy_tekst && <Badge color="#f43f5e">przepisany</Badge>}
            </div>
            {(o.mocne_strony ?? []).map((p: string, i: number) => <div key={'m' + i} className="text-sm text-emerald-200">+ {p}</div>)}
            {(o.slabe_strony ?? []).map((p: string, i: number) => <div key={'s' + i} className="text-sm text-amber-200">− {p}</div>)}
            {o.nowy_tekst && (
              <div className="mt-3 rounded-xl bg-black/20 p-3">
                <div className="mb-1 flex items-center"><span className="label">Nowa wersja (trafia do lektora po walidacji)</span><button className="ml-auto text-ink-400 hover:text-white" onClick={() => copy(o.nowy_tekst)}><Copy size={13} /></button></div>
                <div className="text-sm leading-7">{o.nowy_tekst}</div>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }
  if (a.role === 'captions' && j) {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.entries(j).map(([pl, v]: [string, any]) => {
          const text = [v.title, v.caption, v.description, v.tags?.length ? `Tagi: ${v.tags.join(', ')}` : ''].filter(Boolean).join('\n\n');
          return (
            <div key={pl} className="rounded-2xl border border-white/[0.06] p-4">
              <div className="mb-2 flex items-center"><span className="label">{pl}</span><button className="ml-auto text-ink-400 hover:text-white" onClick={() => copy(text)}><Copy size={13} /></button></div>
              <div className="whitespace-pre-wrap text-sm">{text}</div>
            </div>
          );
        })}
      </div>
    );
  }
  if (a.role === 'editor' && j?.segments) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Badge color="#22d3ee">{j.segments.length} ujęć</Badge>
          {j.preset && <Badge color="#f43f5e">styl: {j.preset}</Badge>}
          {j.music && <Badge color="#34d399">muzyka: {j.music}</Badge>}
          {j.voiceSpeed && <Badge color="#60a5fa">lektor ×{j.voiceSpeed}</Badge>}
          {j.captionStyle && <Badge color="#a78bfa">napisy: {j.captionStyle}</Badge>}
          {j.hookTitle && <Badge color="#fbbf24">tablica: {j.hookTitle}</Badge>}
          {j.cta?.headline && <Badge color="#fb923c">CTA: {j.cta.headline}</Badge>}
        </div>
        {j.reason && <div className="rounded-xl border border-white/[0.06] p-3 text-sm text-ink-200">{j.reason}</div>}
        {Array.isArray(j.emphasisWords) && j.emphasisWords.length > 0 && <div className="text-xs text-ink-400">Wyróżnione słowa: <span className="text-ink-100">{j.emphasisWords.join(', ')}</span></div>}
        <div className="flex h-10 overflow-hidden rounded-xl">
          {j.segments.map((s: any, i: number) => (
            <div key={i} title={`${s.media} · ${s.motion} · ${s.transition}`} className="h-full border-r border-ink-950" style={{ flex: Math.max(1, s.endMs - s.startMs), background: `hsl(${(i * 47) % 360} 70% 55% / .5)` }} />
          ))}
        </div>
        <div className="space-y-1 font-mono text-xs">
          {j.segments.map((s: any, i: number) => (
            <div key={i} className="flex gap-3 rounded-lg px-2 py-1 hover:bg-white/[0.03]"><span className="w-28 text-ink-400">{secs(s.startMs)}–{secs(s.endMs)}</span><span className="flex-1 truncate">{s.media}</span><span className="text-editor">{s.motion}</span><span className="text-ink-400">{s.transition}</span></div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div>
      <Button size="sm" icon={<Copy size={13} />} onClick={() => copy(a.result!)}>Kopiuj</Button>
      <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-ink-900 p-4 font-mono text-xs">{a.result}</pre>
    </div>
  );
}

function HistoryTab({ a, onLoad }: { a: AgentRun; onLoad: (events: any[]) => void }) {
  const [items, setItems] = useState<any[] | null>(null);
  useEffect(() => {
    // Writer and validator attempts belong together: show both roles for this film.
    Promise.all(['writer', 'validator'].includes(a.role) ? ['writer', 'validator'].map((r) => api.get<any[]>(`/api/agents/history?product=${encodeURIComponent(a.product)}&video=${a.video}&role=${r}`)) : [api.get<any[]>(`/api/agents/history?product=${encodeURIComponent(a.product)}&video=${a.video}&role=${a.role}`)])
      .then((r) => setItems(r.flat().sort((x, y) => (y.startedAt ?? 0) - (x.startedAt ?? 0))))
      .catch(() => setItems([]));
  }, [a.product, a.video, a.role, a.endedAt]);
  if (!items) return <div className="text-sm text-ink-400">Wczytuję…</div>;
  if (!items.length) return <div className="text-sm text-ink-400">Brak zapisanych prób.</div>;
  return (
    <div className="space-y-2">
      {items.map((it) => {
        const role = it.file.includes('validator') ? 'validator' : it.file.includes('writer') ? 'writer' : a.role;
        const j = parseJson(it.end?.result);
        return (
          <details key={it.run + it.file} className="group rounded-xl border border-white/[0.06] bg-ink-900/60">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 text-sm">
              <span className="h-2 w-2 rounded-full" style={{ background: ROLE_META[role]?.color }} />
              <b>{ROLE_META[role]?.label}</b>
              <span className="text-ink-400">próba {it.attempt + 1}</span>
              <span className="text-ink-500">{dateTime(it.startedAt)}</span>
              <span className="ml-auto">
                {it.end?.type === 'agent.error' ? <Badge color="#f87171">błąd</Badge> : role === 'validator' && j ? <Badge color={j.zaakceptowany ? '#34d399' : '#fbbf24'}>{j.zaakceptowany ? 'zaakceptował' : 'odrzucił'}</Badge> : <Badge color="#34d399">{secs(it.end?.durationMs)}</Badge>}
              </span>
            </summary>
            <div className="space-y-3 border-t border-white/[0.05] p-4 text-sm">
              {it.end?.error && <div className="text-rose-300">{it.end.error}</div>}
              {j?.tekst && <div className="leading-7">{j.tekst}</div>}
              {j?.problemy?.length > 0 && j.problemy.map((p: string, i: number) => <div key={i}>• {p}</div>)}
              <Button size="sm" onClick={() => api.get<any[]>(`/api/agents/transcript?run=${encodeURIComponent(it.run)}&file=${encodeURIComponent(it.file)}`).then(onLoad)}>Pokaż pełny przebieg tej próby</Button>
            </div>
          </details>
        );
      })}
    </div>
  );
}

/** Build a read-only AgentRun from a saved transcript (Historia prób → Output). */
function runFromTranscript(events: any[]): AgentRun | null {
  const s = events.find((e) => e.type === 'agent.start');
  if (!s) return null;
  const a: AgentRun = { id: s.id, role: s.role, product: s.product, video: s.video, attempt: s.attempt, status: 'gotowe', tier: s.tier, startedAt: s.t, outTokens: 0, inTokens: 0, bubbles: [], systemPrompt: s.systemPrompt, prompt: s.prompt };
  for (const e of events) {
    if (e.type === 'agent.delta') {
      const l = a.bubbles[a.bubbles.length - 1];
      if (l?.kind === 'text') l.text += e.text;
      else a.bubbles.push({ kind: 'text', text: e.text, t: e.t });
    } else if (e.type === 'agent.thinking') {
      const l = a.bubbles[a.bubbles.length - 1];
      if (l?.kind === 'thinking') l.text += e.text;
      else a.bubbles.push({ kind: 'thinking', text: e.text, t: e.t });
      a.reasoning = true;
    } else if (e.type === 'agent.done') Object.assign(a, { endedAt: e.t, result: e.result, model: e.model, outTokens: e.usage?.outputTokens ?? 0, inTokens: e.usage?.inputTokens ?? 0 });
    else if (e.type === 'agent.error') Object.assign(a, { endedAt: e.t, status: 'błąd', error: e.error }), a.bubbles.push({ kind: 'error', text: e.error, t: e.t });
  }
  return a;
}

export function AgentDrawer() {
  const { selectedAgent, agents, select } = useStore();
  const [tab, setTab] = useState<Tab>('output');
  const [override, setOverride] = useState<AgentRun | null>(null);
  const live = selectedAgent ? agents[selectedAgent] : undefined;
  const a = override ?? live;
  useEffect(() => {
    setOverride(null);
  }, [selectedAgent]);
  const meta = a ? ROLE_META[a.role] : undefined;

  return (
    <AnimatePresence>
      {a && (
        <>
          <motion.div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => select(null)} />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 34 }}
            className="fixed right-0 top-0 z-50 flex h-full w-[min(860px,96vw)] flex-col border-l border-white/[0.08] bg-ink-900/95 backdrop-blur-2xl"
          >
            <div className="border-b border-white/[0.06] p-6" style={{ background: `linear-gradient(180deg, ${meta?.color}14, transparent)` }}>
              <div className="flex items-start gap-4">
                <div className="grid h-12 w-12 place-items-center rounded-2xl" style={{ background: `${meta?.color}22`, color: meta?.color }}>
                  {a.role === 'validator' || a.role === 'viral' ? <Trophy size={22} /> : a.role === 'editor' ? <FileCode2 size={22} /> : <Radio size={22} />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-extrabold">{meta?.label}</h2>
                    <StatusPill status={a.status} />
                    {override && <Badge color="#9aa2c3">archiwalna próba</Badge>}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-400">
                    <span>{a.product} · {a.video ? `film ${a.video}` : 'wszystkie filmy'}</span>
                    <span>próba {a.attempt + 1}</span>
                    <span title="model zwrócony przez providera">model: <b className="text-ink-200">{a.model ?? '—'}</b></span>
                    <span>poziom: {a.tier}</span>
                    <span>{a.inTokens ? `${a.inTokens} → ` : ''}{a.outTokens} tokenów</span>
                    <span>{secs((a.endedAt ?? Date.now()) - a.startedAt)}</span>
                  </div>
                </div>
                <button onClick={() => select(null)} className="rounded-xl p-2 text-ink-400 hover:bg-white/[0.06] hover:text-white" title="Esc"><X size={20} /></button>
              </div>
              <div className="mt-5">
                <Tabs<Tab>
                  value={tab}
                  onChange={setTab}
                  tabs={[
                    { id: 'output', label: 'Output na żywo', icon: <Radio size={13} /> },
                    { id: 'prompt', label: 'Prompt / instrukcja', icon: <FileCode2 size={13} /> },
                    { id: 'wynik', label: 'Wynik końcowy', icon: <Trophy size={13} /> },
                    { id: 'historia', label: 'Historia prób', icon: <History size={13} /> },
                    { id: 'raw', label: 'Surowe logi', icon: <FileCode2 size={13} /> },
                  ]}
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-6">
              {tab === 'output' && <Output a={a} />}
              {tab === 'prompt' && <PromptEditor role={a.role} context={{ product: a.product, video: a.video }} sentPrompt={a.prompt} />}
              {tab === 'wynik' && <Result a={a} />}
              {tab === 'historia' && <HistoryTab a={a} onLoad={(ev) => { const r = runFromTranscript(ev); if (r) { setOverride(r); setTab('output'); } }} />}
              {tab === 'raw' && <pre className="whitespace-pre-wrap break-all rounded-xl bg-ink-950 p-4 font-mono text-[11px] text-ink-300">{JSON.stringify({ ...a, systemPrompt: a.systemPrompt?.slice(0, 400) + '…' }, null, 2)}</pre>}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
