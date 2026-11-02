import { create } from 'zustand';
import { playError, playSuccess, playTick } from './sound';

export type Role = 'writer' | 'validator' | 'viral' | 'editor' | 'captions';
export type AgentStatus = 'czeka' | 'myśli' | 'pisze' | 'waliduje' | 'gotowe' | 'poprawka' | 'błąd';

export interface Bubble {
  kind: 'text' | 'thinking' | 'tool' | 'toolResult' | 'error' | 'validation' | 'info';
  text: string;
  t: number;
  ok?: boolean;
}

export interface AgentRun {
  id: string;
  role: Role;
  product: string;
  video: number;
  attempt: number;
  status: AgentStatus;
  tier?: string;
  model?: string;
  startedAt: number;
  endedAt?: number;
  outTokens: number;
  inTokens: number;
  bubbles: Bubble[];
  result?: string;
  error?: string;
  systemPrompt?: string;
  prompt?: string;
  reasoning?: boolean;
}

export interface VideoTile {
  product: string;
  n: number;
  script: { status: AgentStatus; attempt: number; agentId?: string; words?: number; chars?: number; issues?: string[]; viral?: { score: number; rewritten: boolean; rejected?: boolean; best?: boolean } };
  voice: { status: 'czeka' | 'generuje' | 'gotowe' | 'błąd'; provider?: string; durationMs?: number; error?: string };
  video: { status: 'czeka' | 'montaż' | 'render' | 'gotowe' | 'błąd'; agentId?: string; pct: number; shots?: number; source?: string; preset?: string; music?: string; path?: string; qa?: Record<string, unknown> };
  publish: { planned: string[]; done: string[]; errors: Array<{ platform: string; error: string }>; unpublished?: { reason: string; path: string }; approval?: boolean };
}

export interface LogLine {
  t: number;
  level: string;
  scope: string;
  msg: string;
  source?: string;
}

export interface Toast {
  id: number;
  kind: 'ok' | 'error' | 'info';
  title: string;
  body?: string;
}

interface Ev {
  t: number;
  type: string;
  [k: string]: any;
}

interface Store {
  connected: boolean;
  running: boolean;
  workerRunning: boolean;
  runStartedAt?: number;
  runArgs: string[];
  products: string[];
  videos: number[];
  dryRun: boolean;
  agents: Record<string, AgentRun>;
  tiles: Record<string, VideoTile>;
  stages: Record<string, 'idle' | 'active' | 'done'>;
  logs: LogLine[];
  summary: { rows: Array<Record<string, unknown>>; failures: string[] } | null;
  /** burned-in text removal per media file of the current run */
  mediaClean: Record<string, { status: string; error?: string; backend?: string; residual?: number; cached?: boolean; pos?: string }>;
  toasts: Toast[];
  activity: string;
  selectedAgent: string | null;
  ingest: (e: Ev | Ev[], live: boolean) => void;
  reset: () => void;
  select: (id: string | null) => void;
  toast: (t: Omit<Toast, 'id'>) => void;
  dismiss: (id: number) => void;
}

const tileKey = (p: string, n: number) => `${p}#${n}`;
const blankTile = (product: string, n: number): VideoTile => ({
  product, n,
  script: { status: 'czeka', attempt: 0 },
  voice: { status: 'czeka' },
  video: { status: 'czeka', pct: 0 },
  publish: { planned: [], done: [], errors: [] },
});

let toastId = 1;

export const useStore = create<Store>((set, get) => ({
  connected: false,
  running: false,
  workerRunning: false,
  runArgs: [],
  products: [],
  videos: [],
  dryRun: false,
  agents: {},
  tiles: {},
  stages: {},
  logs: [],
  summary: null,
  mediaClean: {},
  toasts: [],
  activity: 'Gotowy',
  selectedAgent: null,
  select: (id) => set({ selectedAgent: id }),
  toast: (t) => {
    const id = toastId++;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { ...t, id }] }));
    setTimeout(() => get().dismiss(id), t.kind === 'error' ? 9000 : 5000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
  reset: () => set({ agents: {}, tiles: {}, stages: {}, logs: [], summary: null, mediaClean: {}, products: [], videos: [] }),

  // Many events (thousands of streamed tokens) are folded into ONE state update, so React renders
  // once per batch instead of once per token — that is what kept the panel responsive.
  ingest: (input, live) => {
    set((s0) => {
      let s = s0;
      for (const e of Array.isArray(input) ? input : [input]) s = applyEvent(s, e, live);
      return s;
    });
    for (const t of pendingToasts.splice(0)) get().toast(t);
  },
}));

// Toasts raised while folding events are shown after the state update (a set() inside set() would be lost).
const pendingToasts: Array<Omit<Toast, 'id'>> = [];
function applyEvent(s: Store, e: Ev, live: boolean): Store {
  {
    {
      const agents = { ...s.agents };
      const tiles = { ...s.tiles };
      const patch: Partial<Store> = {};
      const tile = (p: string, n: number) => (tiles[tileKey(p, n)] = structuredClone(tiles[tileKey(p, n)] ?? blankTile(p, n)));
      const agent = (id: string) => (agents[id] = { ...agents[id], bubbles: [...(agents[id]?.bubbles ?? [])] });

      switch (e.type) {
        case 'gui.run.started':
          return { ...s, running: true, runStartedAt: e.t, runArgs: e.args, agents: {}, tiles: {}, stages: {}, logs: [], summary: null, mediaClean: {}, activity: 'Start przebiegu' };
        case 'gui.run.exited':
          if (live) {
            if (e.stopped) pendingToasts.push({ kind: 'info', title: 'Przebieg zatrzymany', body: 'Postęp jest zapisany — WZNÓW kontynuuje.' });
            else if (e.code === 0) playSuccess();
            else playError();
          }
          return { ...s, running: false, activity: e.stopped ? 'Zatrzymano' : 'Przebieg zakończony' };
        case 'gui.worker.exited':
          return { ...s, workerRunning: false };
        case 'run.start':
          patch.products = e.products;
          patch.videos = e.videos;
          patch.dryRun = !!e.dryRun;
          for (const p of e.products) for (const n of e.videos) tile(p, n);
          break;
        case 'stage.start':
          patch.stages = { ...s.stages, [e.stage]: 'active' };
          patch.activity = { scripts: 'Agenci piszą skrypty', voice: 'Nagrywam voiceover', video: 'Montaż i render', publish: 'Planuję publikację', captions: 'Opisy' }[e.stage as string] ?? e.stage;
          break;
        case 'stage.done':
          patch.stages = { ...s.stages, [e.stage]: 'done' };
          if (live) playTick();
          break;
        case 'agent.start': {
          const a: AgentRun = {
            id: e.id, role: e.role, product: e.product, video: e.video, attempt: e.attempt ?? 0, status: e.role === 'validator' ? 'waliduje' : 'myśli',
            tier: e.tier, startedAt: e.t, outTokens: 0, inTokens: 0, bubbles: [], systemPrompt: e.systemPrompt, prompt: e.prompt,
          };
          agents[e.id] = a;
          if (e.product && e.video) {
            const t = tile(e.product, e.video);
            // attempt ≥ 9 = validator checking the viral editor's rewrite: not a new attempt of the writer.
            if ((e.role === 'writer' || e.role === 'validator') && (e.attempt ?? 0) < 9) t.script = { ...t.script, status: a.status, attempt: e.attempt ?? 0, agentId: e.id };
            if (e.role === 'editor') t.video = { ...t.video, status: 'montaż', agentId: e.id };
          }
          patch.activity = e.video ? `${roleLabel(e.role)} · film ${e.video}` : `${roleLabel(e.role)} · wszystkie skrypty`;
          break;
        }
        case 'agent.init':
          if (agents[e.id]) agent(e.id).model ??= e.model;
          break;
        case 'agent.delta': {
          const a = agents[e.id];
          if (!a) break;
          const x = agent(e.id);
          const last = x.bubbles[x.bubbles.length - 1];
          if (last?.kind === 'text') x.bubbles[x.bubbles.length - 1] = { ...last, text: last.text + e.text };
          else x.bubbles.push({ kind: 'text', text: e.text, t: e.t });
          if (x.status === 'myśli') x.status = 'pisze';
          if (x.product && x.video && (x.role === 'writer') && tiles[tileKey(x.product, x.video)]?.script.agentId === x.id) tile(x.product, x.video).script.status = 'pisze';
          break;
        }
        case 'agent.thinking': {
          if (!agents[e.id]) break;
          const x = agent(e.id);
          const last = x.bubbles[x.bubbles.length - 1];
          if (last?.kind === 'thinking') x.bubbles[x.bubbles.length - 1] = { ...last, text: last.text + e.text };
          else x.bubbles.push({ kind: 'thinking', text: e.text, t: e.t });
          x.reasoning = true;
          break;
        }
        case 'agent.tool':
        case 'agent.toolInput':
          if (agents[e.id]) agent(e.id).bubbles.push({ kind: 'tool', text: `${e.name}${e.input ? ' ' + JSON.stringify(e.input).slice(0, 400) : ''}`, t: e.t });
          break;
        case 'agent.toolResult':
          if (agents[e.id]) agent(e.id).bubbles.push({ kind: 'toolResult', text: typeof e.content === 'string' ? e.content : JSON.stringify(e.content), t: e.t, ok: !e.isError });
          break;
        case 'agent.usage':
          if (agents[e.id]) {
            const x = agent(e.id);
            if (e.outputTokens) x.outTokens = e.outputTokens;
            if (e.inputTokens) x.inTokens = e.inputTokens;
          }
          break;
        case 'agent.done': {
          if (!agents[e.id]) break;
          const x = agent(e.id);
          Object.assign(x, { status: 'gotowe', endedAt: e.t, result: e.result, model: e.model ?? x.model, reasoning: !!e.reasoning || x.reasoning, outTokens: e.usage?.outputTokens || x.outTokens, inTokens: e.usage?.inputTokens || x.inTokens });
          if (x.role === 'editor' && x.product) tile(x.product, x.video).video.status = 'render';
          break;
        }
        case 'agent.error': {
          if (!agents[e.id]) break;
          const x = agent(e.id);
          Object.assign(x, { status: 'błąd', endedAt: e.t, error: e.error, model: e.model ?? x.model });
          x.bubbles.push({ kind: 'error', text: e.error, t: e.t });
          if ((x.role === 'writer' || x.role === 'validator') && x.attempt < 9 && x.product) tile(x.product, x.video).script.status = 'błąd';
          break;
        }
        case 'script.validation': {
          const t = tile(e.product, e.video);
          t.script = { ...t.script, status: e.accepted ? 'gotowe' : 'poprawka', words: e.words, chars: e.chars, issues: e.issues, attempt: e.attempt };
          const vId = `${e.product}#${e.video}:validator:${e.attempt}`;
          if (agents[vId]) agent(vId).bubbles.push({ kind: 'validation', text: e.accepted ? `Zaakceptowany (${e.chars ? `${e.chars} znaków` : `${e.words} słów`})` : `Odrzucony:\n• ${e.issues.join('\n• ')}`, t: e.t, ok: e.accepted });
          if (live && !e.accepted) pendingToasts.push({ kind: 'info', title: `Skrypt ${e.video} wraca do poprawki`, body: e.issues[0] });
          break;
        }
        case 'script.failed': {
          const t = tile(e.product, e.video);
          t.script = { ...t.script, status: 'błąd', issues: e.issues };
          if (live) pendingToasts.push({ kind: 'error', title: `Skrypt ${e.video} odrzucony po wszystkich poprawkach`, body: e.issues?.[0] });
          break;
        }
        case 'voice.engine':
          patch.activity = `Głos: ${(e.order ?? [])[0] ?? '?'}`;
          if (live) pendingToasts.push({ kind: 'info', title: `Lektor: ${(e.order ?? [])[0] ?? '?'}`, body: e.reason || `Kolejność: ${(e.order ?? []).join(' → ')}` });
          break;
        case 'media.clean': {
          patch.mediaClean = { ...s.mediaClean, [e.file]: { status: e.status, error: e.error, backend: e.backend, residual: e.residual, cached: e.cached, pos: e.pos } };
          if (e.status === 'checking' || e.status === 'removing') patch.activity = `Napisy na klipach: ${e.status === 'checking' ? 'sprawdzam' : 'usuwam'} ${e.pos ?? ''}`;
          if (live && e.status === 'failed' && !s.mediaClean['__cleanWarned']) {
            pendingToasts.push({ kind: 'error', title: e.file === '*' ? 'Usuwanie napisów nie działa' : 'Nie udało się usunąć napisów', body: String(e.error ?? '').slice(0, 220) });
            patch.mediaClean = { ...patch.mediaClean, __cleanWarned: { status: 'info' } };
          }
          break;
        }
        case 'video.status': {
          // Steps finished in an earlier run (skipped now) still show as done.
          const t = tile(e.product, e.video);
          if (e.script === 'done') t.script = { ...t.script, status: 'gotowe', words: e.words ?? t.script.words, chars: e.chars ?? t.script.chars, viral: e.viral ?? t.script.viral };
          if (e.voice === 'done') t.voice = { status: 'gotowe', provider: e.provider, durationMs: e.durationMs };
          if (e.videoStep === 'done') t.video = { ...t.video, status: 'gotowe', pct: 100, path: e.path };
          break;
        }
        case 'viral.review': {
          const t = tile(e.product, e.video);
          t.script = { ...t.script, status: 'gotowe', words: e.words, chars: e.chars ?? t.script.chars, viral: { score: e.score, rewritten: e.rewritten, rejected: e.rejected, best: e.best } };
          if (live && e.rewritten) pendingToasts.push({ kind: 'info', title: `Redaktor viralowy przepisał skrypt ${e.video}`, body: `Ocena oryginału: ${e.score}/10` });
          break;
        }
        case 'viral.error':
          if (live) pendingToasts.push({ kind: 'error', title: 'Redaktor viralowy nie zadziałał', body: `Zostają skrypty autora. ${e.error ?? ''}`.trim() });
          break;
        case 'voice.start':
          tile(e.product, e.video).voice = { status: 'generuje' };
          break;
        case 'voice.done':
          tile(e.product, e.video).voice = { status: 'gotowe', provider: e.voice ? `${e.provider} · ${e.voice}` : e.provider, durationMs: e.durationMs };
          if (live && e.skipped?.length && !s.mediaClean['__voiceWarned']) {
            pendingToasts.push({ kind: 'info', title: `Głos: użyto ${e.provider}, bo poprzedni nie zadziałał`, body: String(e.skipped[0]).slice(0, 240) });
            patch.mediaClean = { ...(patch.mediaClean ?? s.mediaClean), __voiceWarned: { status: 'info' } };
          }
          break;
        case 'voice.error':
          tile(e.product, e.video).voice = { status: 'błąd', error: e.error };
          break;
        case 'timeline.ready': {
          const t = tile(e.product, e.video);
          t.video = { ...t.video, shots: e.shots, source: e.source, preset: e.preset, music: e.music, status: 'render' };
          break;
        }
        case 'render.progress': {
          const t = tile(e.product, e.video);
          t.video = { ...t.video, status: 'render', pct: e.pct };
          break;
        }
        case 'video.ready': {
          const t = tile(e.product, e.video);
          t.video = { ...t.video, status: 'gotowe', pct: 100, path: e.path, qa: e.qa };
          break;
        }
        case 'video.unpublished':
          tile(e.product, e.video).publish.unpublished = { reason: e.reason, path: e.path };
          break;
        case 'approval.pending':
          for (const n of e.videos) tile(e.product, n).publish.approval = true;
          break;
        case 'publish.planned':
          for (const p of e.plan) {
            const t = tile(e.product, p.video);
            if (!t.publish.planned.includes(p.platform)) t.publish.planned.push(p.platform);
          }
          break;
        case 'publish.done': {
          const t = tile(e.product, e.video);
          t.publish.done.push(e.platform);
          if (live) pendingToasts.push({ kind: 'ok', title: `Opublikowano: ${e.platform}`, body: `video_${e.video}` });
          break;
        }
        case 'publish.error': {
          const t = tile(e.product, e.video);
          t.publish.errors.push({ platform: e.platform, error: e.error });
          if (live) pendingToasts.push({ kind: 'error', title: `Publikacja ${e.platform} nieudana`, body: `${e.error}\nPlik: ${e.path}` });
          break;
        }
        case 'run.error':
          if (live) pendingToasts.push({ kind: 'error', title: 'Błąd przebiegu', body: e.error });
          break;
        case 'run.done':
          patch.summary = { rows: e.rows, failures: e.failures };
          if (live) pendingToasts.push({ kind: e.failures?.length ? 'error' : 'ok', title: 'Przebieg zakończony', body: e.failures?.length ? `${e.failures.length} problem(ów) — zobacz podsumowanie` : 'Bez błędów' });
          break;
        case 'log':
          patch.logs = [...s.logs.slice(-1500), { t: e.t, level: e.level, scope: e.scope, msg: e.msg, source: e.origin }];
          break;
        case 'proc.line':
          if (/error|Error|ERR/.test(e.line) && !e.line.includes('INFO')) patch.logs = [...s.logs.slice(-1500), { t: e.t, level: e.stream === 'stderr' ? 'error' : 'info', scope: e.origin ?? 'proc', msg: e.line, source: e.origin }];
          break;
      }
      return { ...s, ...patch, agents, tiles };
    }
  }
}

export const ROLE_META: Record<string, { label: string; color: string; tw: string }> = {
  writer: { label: 'Autor skryptu', color: '#a78bfa', tw: 'text-writer' },
  validator: { label: 'Walidator', color: '#fbbf24', tw: 'text-validator' },
  viral: { label: 'Redaktor viralowy', color: '#f43f5e', tw: 'text-viral' },
  editor: { label: 'Montażysta', color: '#22d3ee', tw: 'text-editor' },
  captions: { label: 'Opisy', color: '#f472b6', tw: 'text-captions' },
};
export const roleLabel = (r: string) => ROLE_META[r]?.label ?? r;

/** Connect SSE; the first message is a snapshot (history of the current/last run). */
export function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('snapshot', (m) => {
    const { events, status } = JSON.parse((m as MessageEvent).data);
    const st = useStore.getState();
    st.reset();
    st.ingest(events, false);
    useStore.setState({ connected: true, running: !!status.run, workerRunning: !!status.worker, runArgs: status.run?.args ?? status.lastRunArgs ?? [] });
  });
  // Live events are buffered and applied at most ~8×/s.
  let buf: Ev[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const list = buf;
    buf = [];
    if (list.length) useStore.getState().ingest(list, true);
  };
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.type === 'gui.worker.started') useStore.setState({ workerRunning: true });
    buf.push(e);
    timer ??= setTimeout(flush, 120);
  };
  es.onerror = () => useStore.setState({ connected: false });
  return () => es.close();
}
