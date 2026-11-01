import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Pause, Play } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { useStore, type LogLine } from '../lib/store';
import { api } from '../lib/api';
import { time } from '../lib/format';
import { Button } from '../components/ui';

const LEVEL: Record<string, string> = { info: 'text-sky-300', ok: 'text-emerald-300', warn: 'text-amber-300', error: 'text-rose-300' };

export function LogsView() {
  const live = useStore((s) => s.logs);
  const runs = useApi<Array<{ id: string; size: number; mtime: number }>>('/api/logs/runs');
  const [run, setRun] = useState<string>('live');
  const [hist, setHist] = useState<LogLine[]>([]);
  const [q, setQ] = useState('');
  const [levels, setLevels] = useState<Set<string>>(new Set(['info', 'ok', 'warn', 'error']));
  const [follow, setFollow] = useState(true);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (run === 'live') return;
    api.get<any[]>(`/api/logs/runs/${run}`).then((ev) => setHist(ev.filter((e) => e.type === 'log').map((e) => ({ t: e.t, level: e.level, scope: e.scope, msg: e.msg }))));
  }, [run]);
  const lines = run === 'live' ? live : hist;
  const scopes = useMemo(() => [...new Set(lines.map((l) => l.scope))].sort(), [lines]);
  const [scope, setScope] = useState('');
  const shown = lines.filter((l) => levels.has(l.level) && (!scope || l.scope === scope) && (!q || l.msg.toLowerCase().includes(q.toLowerCase())));
  useEffect(() => {
    if (follow) end.current?.scrollIntoView({ block: 'end' });
  }, [shown.length, follow]);

  return (
    <div className="flex h-[calc(100vh-8.5rem)] flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-4 text-2xl font-extrabold tracking-tight">Logi</h1>
        <select className="input w-72" value={run} onChange={(e) => setRun(e.target.value)}>
          <option value="live">Na żywo (bieżący przebieg)</option>
          {runs.data?.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
        </select>
        <select className="input w-48" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="">wszystkie moduły</option>
          {scopes.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <div className="relative w-64">
          <Search size={14} className="absolute left-3 top-3 text-ink-500" />
          <input className="input pl-9" placeholder="Szukaj…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex gap-1">
          {['info', 'ok', 'warn', 'error'].map((l) => (
            <button key={l} onClick={() => setLevels((s) => { const n = new Set(s); n.has(l) ? n.delete(l) : n.add(l); return n; })} className={`rounded-lg px-2.5 py-1.5 text-xs font-bold uppercase ${levels.has(l) ? `bg-white/[0.07] ${LEVEL[l]}` : 'text-ink-500'}`}>{l}</button>
          ))}
        </div>
        <Button size="sm" variant="ghost" icon={follow ? <Pause size={13} /> : <Play size={13} />} onClick={() => setFollow(!follow)}>{follow ? 'Zatrzymaj przewijanie' : 'Śledź'}</Button>
        <span className="ml-auto text-xs text-ink-500">{shown.length} / {lines.length}</span>
      </div>
      <div className="card min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-6">
        {shown.map((l, i) => (
          <div key={i} className="flex gap-3 rounded px-2 hover:bg-white/[0.03]">
            <span className="shrink-0 text-ink-500">{time(l.t)}</span>
            <span className={`w-12 shrink-0 font-bold uppercase ${LEVEL[l.level] ?? ''}`}>{l.level}</span>
            <span className="w-36 shrink-0 truncate text-violet-300">{l.scope}</span>
            <span className="min-w-0 whitespace-pre-wrap break-words text-ink-200">{l.msg}</span>
          </div>
        ))}
        {!shown.length && <div className="text-ink-500">Brak wpisów.</div>}
        <div ref={end} />
      </div>
    </div>
  );
}
