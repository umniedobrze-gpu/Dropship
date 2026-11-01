import React, { useCallback, useEffect, useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { EditorView, Decoration, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { diffLines } from 'diff';
import { Save, RotateCcw, Play, History, GitCompare, Undo2, StickyNote, Cpu } from 'lucide-react';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { useConfig } from '../lib/hooks';
import { dateTime } from '../lib/format';
import { Badge, Button, Modal, Tabs } from '../components/ui';

interface PromptFile {
  file: string;
  content: string;
  versions: Array<{ id: string; ts: string; note: string; chars: number }>;
  hasDefault: boolean;
}
interface RoleGroup {
  role: string;
  label: string;
  files: PromptFile[];
}

// Highlight {{variables}} so it's obvious what the pipeline fills in.
const varMatcher = new MatchDecorator({ regexp: /\{\{\w+\}\}/g, decoration: Decoration.mark({ class: 'cm-tplvar' }) });
const varPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = varMatcher.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.decorations = varMatcher.updateDeco(u, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);
const theme = EditorView.theme(
  {
    '&': { backgroundColor: '#0c0e16', color: '#e9ecf8' },
    '.cm-gutters': { backgroundColor: '#0c0e16', color: '#3b4262', border: 'none' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#ffffff08' },
    '.cm-content': { fontFamily: 'JetBrains Mono, Cascadia Code, Consolas, monospace', padding: '14px 0' },
    '.cm-tplvar': { color: '#22d3ee', backgroundColor: '#22d3ee14', borderRadius: '4px', fontWeight: '600' },
    '.cm-cursor': { borderLeftColor: '#7c5cff' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: '#7c5cff40 !important' },
  },
  { dark: true },
);

import { MODEL_OPTIONS } from '../lib/models';
const TIERS = MODEL_OPTIONS.map(([id, label]) => ({ id, label }));

export function PromptEditor({ role, context, sentPrompt }: { role: string; context?: { product: string; video: number }; sentPrompt?: string }) {
  const toast = useStore((s) => s.toast);
  const running = useStore((s) => s.running);
  const [groups, setGroups] = useState<RoleGroup[] | null>(null);
  const [file, setFile] = useState<string>('');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [runNote, setRunNote] = useState('');
  const [diffWith, setDiffWith] = useState<{ id: string; content: string; ts: string } | null>(null);
  const [showSent, setShowSent] = useState(false);
  const { config, save: saveConfig } = useConfig();

  const load = useCallback(async () => {
    const g = await api.get<RoleGroup[]>('/api/prompts');
    setGroups(g);
    return g;
  }, []);
  useEffect(() => {
    load().then((g) => {
      const f = g.find((x) => x.role === role)?.files[0];
      if (f) {
        setFile(f.file);
        setText(f.content);
      }
    });
    api.get<Record<string, string>>('/api/notes').then((n) => setRunNote(n[role] ?? ''));
  }, [role, load]);

  const group = groups?.find((g) => g.role === role);
  const current = group?.files.find((f) => f.file === file);
  const dirty = !!current && current.content !== text;

  const save = useCallback(
    async (rerun = false) => {
      try {
        if (dirty) {
          await api.put(`/api/prompts/${file}`, { content: text, note });
          setNote('');
          await load();
          toast({ kind: 'ok', title: 'Zapisano prompt', body: `${file} — nowa wersja w historii` });
        }
        if (rerun && context) {
          await api.post('/api/run/agent', { product: context.product, video: context.video, role, dryRun: true });
          toast({ kind: 'info', title: `Uruchamiam ponownie: film ${context.video}`, body: 'Tylko ten film, od etapu tego agenta (dry-run, bez publikacji).' });
        }
      } catch (e) {
        toast({ kind: 'error', title: 'Nie zapisano', body: (e as Error).message });
      }
    },
    [dirty, file, text, note, load, toast, context, role],
  );

  // Ctrl+S = save
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [save]);

  const diff = useMemo(() => (diffWith ? diffLines(diffWith.content, text) : []), [diffWith, text]);
  const extensions = useMemo(() => [markdown(), varPlugin, theme, EditorView.lineWrapping], []);
  if (!groups || !group) return <div className="text-sm text-ink-400">Wczytuję prompty…</div>;

  const tier = config?.agents?.models?.[role] ?? '';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          value={file}
          onChange={(f: string) => {
            if (dirty && !confirm('Masz niezapisane zmiany. Porzucić je?')) return;
            setFile(f);
            setText(group.files.find((x) => x.file === f)!.content);
          }}
          tabs={group.files.map((f) => ({ id: f.file, label: f.file.includes('.system.') ? 'Instrukcja systemowa' : 'Szablon zadania' }))}
        />
        <code className="font-mono text-xs text-ink-500">prompts/{file}</code>
        {dirty && <Badge color="#fbbf24">niezapisane zmiany</Badge>}
        <span className="ml-auto font-mono text-xs text-ink-400">{text.length.toLocaleString('pl-PL')} znaków</span>
      </div>

      <div className="overflow-hidden rounded-xl border border-white/[0.08]">
        <CodeMirror value={text} onChange={setText} extensions={extensions} theme="dark" basicSetup={{ foldGutter: false, highlightActiveLine: true }} minHeight="320px" maxHeight="520px" />
      </div>
      <div className="text-xs text-ink-500"><span className="rounded bg-cyan-500/10 px-1 font-mono text-cyan-300">{'{{zmienne}}'}</span> wypełnia pipeline (produkt, kąt, skrypt…). Ctrl+S zapisuje.</div>

      <div className="flex flex-wrap items-center gap-2">
        <input className="input max-w-xs" placeholder="Krótki opis zmiany (do historii)" value={note} onChange={(e) => setNote(e.target.value)} />
        <Button variant="primary" icon={<Save size={15} />} disabled={!dirty} onClick={() => save()}>Zapisz</Button>
        {context && (
          <Button icon={<Play size={15} />} disabled={running} onClick={() => save(true)} title="Zapisuje (jeśli trzeba) i uruchamia ponownie tylko ten film od etapu tego agenta">
            {dirty ? 'Zapisz i uruchom ponownie' : 'Uruchom tego agenta ponownie'}
          </Button>
        )}
        {current?.hasDefault && (
          <Button variant="ghost" icon={<RotateCcw size={15} />} onClick={() => confirm('Przywrócić domyślną treść? Obecna zostaje w historii wersji.') && api.post(`/api/prompts/${file}/restore-default`).then(load).then((g) => setText(g.find((x) => x.role === role)!.files.find((f) => f.file === file)!.content))}>
            Przywróć domyślny
          </Button>
        )}
        {sentPrompt && <Button variant="ghost" onClick={() => setShowSent(true)}>Zobacz prompt wysłany w tej próbie</Button>}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-amber-400/20 bg-amber-500/[0.04] p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-bold"><StickyNote size={15} className="text-amber-300" />Dopisek na ten przebieg</div>
          <p className="mb-3 text-xs text-ink-400">Jednorazowa instrukcja doklejana do promptu tej roli tylko przy najbliższym uruchomieniu. Plik promptu się nie zmienia.</p>
          <textarea className="input min-h-[90px] resize-y" placeholder="np. Zacznij od pytania. Wspomnij o zasilaniu z powerbanka tylko jeśli jest w opisie." value={runNote} onChange={(e) => setRunNote(e.target.value)} />
          <div className="mt-2 flex justify-end">
            <Button size="sm" onClick={async () => {
              const all = await api.get<Record<string, string>>('/api/notes');
              await api.put('/api/notes', { ...all, [role]: runNote });
              toast({ kind: 'ok', title: runNote.trim() ? 'Dopisek zapisany na najbliższy przebieg' : 'Dopisek usunięty' });
            }}>Zapisz dopisek</Button>
          </div>
        </div>
        <div className="rounded-2xl border border-white/[0.06] p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-bold"><Cpu size={15} className="text-editor" />Model dla tej roli</div>
          <p className="mb-3 text-xs text-ink-400">„Twoja subskrypcja Claude” uruchamia zwykłe Claude Code zalogowane Twoim kontem (bez FCC). Pozostałe idą przez FCC: konkretny model ChatGPT albo poziom z Model Config.</p>
          <select className="input" value={TIERS.some((t) => t.id === tier) ? tier : '__custom'} onChange={async (e) => {
            if (!config || e.target.value === '__custom') return;
            await saveConfig({ ...config, agents: { ...config.agents, models: { ...config.agents.models, [role]: e.target.value } } });
            toast({ kind: 'ok', title: 'Zapisano model roli w config.json' });
          }}>
            {TIERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            <option value="__custom">własny…</option>
          </select>
          <input className="input mt-2" placeholder="własny model, np. claude-sonnet-… lub nazwa z FCC" defaultValue={TIERS.some((t) => t.id === tier) ? '' : tier} onBlur={async (e) => {
            if (!config || !e.target.value.trim()) return;
            await saveConfig({ ...config, agents: { ...config.agents, models: { ...config.agents.models, [role]: e.target.value.trim() } } });
            toast({ kind: 'ok', title: 'Zapisano własny model' });
          }} />
        </div>
      </div>

      <div className="rounded-2xl border border-white/[0.06] p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold"><History size={15} />Historia wersji <span className="font-normal text-ink-500">({current?.versions.length ?? 0})</span></div>
        {!current?.versions.length && <div className="text-xs text-ink-500">Każdy zapis tworzy wersję. Jeszcze nic nie zapisano z panelu.</div>}
        <div className="max-h-64 space-y-1 overflow-auto">
          {current?.versions.map((v, i) => (
            <div key={v.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-white/[0.03]">
              <span className="w-28 shrink-0 font-mono text-xs text-ink-400">{dateTime(v.ts)}</span>
              <span className="min-w-0 flex-1 truncate">{v.note}{i === 0 && <Badge color="#34d399" className="ml-2">aktualna</Badge>}</span>
              <span className="text-xs text-ink-500">{v.chars} zn.</span>
              <Button size="sm" variant="ghost" icon={<GitCompare size={13} />} onClick={async () => setDiffWith({ id: v.id, ts: v.ts, content: (await api.get<{ content: string }>(`/api/prompts/${file}/versions/${v.id}`)).content })}>różnice</Button>
              {i > 0 && (
                <Button size="sm" variant="ghost" icon={<Undo2 size={13} />} onClick={async () => {
                  await api.post(`/api/prompts/${file}/versions/${v.id}/restore`);
                  const g = await load();
                  setText(g.find((x) => x.role === role)!.files.find((f) => f.file === file)!.content);
                  toast({ kind: 'ok', title: 'Cofnięto do wybranej wersji' });
                }}>cofnij</Button>
              )}
            </div>
          ))}
        </div>
      </div>

      <Modal open={!!diffWith} onClose={() => setDiffWith(null)} title={`Różnice: wersja z ${diffWith ? dateTime(diffWith.ts) : ''} → edytor`} wide>
        <pre className="whitespace-pre-wrap rounded-xl bg-ink-950 p-4 font-mono text-xs leading-6">
          {diff.map((p, i) => (
            <span key={i} className={p.added ? 'bg-emerald-500/15 text-emerald-200' : p.removed ? 'bg-rose-500/15 text-rose-200 line-through decoration-rose-400/40' : 'text-ink-400'}>{p.value}</span>
          ))}
        </pre>
      </Modal>
      <Modal open={showSent} onClose={() => setShowSent(false)} title="Prompt wysłany do agenta w tej próbie" wide>
        <pre className="whitespace-pre-wrap rounded-xl bg-ink-950 p-4 font-mono text-xs leading-6 text-ink-200">{sentPrompt}</pre>
      </Modal>
    </div>
  );
}
