import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Workflow, Film, Mic, Send, Package, Settings, ScrollText, Volume2, VolumeX, Wifi, WifiOff } from 'lucide-react';
import { connectEvents, useStore } from './lib/store';
import { setSounds, soundsEnabled } from './lib/sound';
import { Toasts } from './components/ui';
import { PipelineView } from './views/PipelineView';
import { AgentDrawer } from './views/AgentDrawer';
import { VideosView } from './views/VideosView';
import { VoiceView } from './views/VoiceView';
import { PublishView } from './views/PublishView';
import { ProductsView } from './views/ProductsView';
import { SettingsView } from './views/SettingsView';
import { LogsView } from './views/LogsView';

const NAV = [
  { id: 'pipeline', label: 'Pipeline', icon: Workflow },
  { id: 'filmy', label: 'Filmy', icon: Film },
  { id: 'glos', label: 'Głos', icon: Mic },
  { id: 'publikacja', label: 'Publikacja', icon: Send },
  { id: 'produkty', label: 'Produkty', icon: Package },
  { id: 'ustawienia', label: 'Ustawienia', icon: Settings },
  { id: 'logi', label: 'Logi', icon: ScrollText },
] as const;
export type ViewId = (typeof NAV)[number]['id'];

const fromHash = (): ViewId => {
  const h = location.hash.replace('#/', '') as ViewId;
  return NAV.some((n) => n.id === h) ? h : 'pipeline';
};

export function navigate(v: ViewId) {
  location.hash = `#/${v}`;
}

export function App() {
  const [view, setView] = useState<ViewId>(fromHash());
  const { connected, running, workerRunning, activity, select } = useStore();
  const [sound, setSound] = useState(soundsEnabled());

  useEffect(() => connectEvents(), []);
  useEffect(() => {
    const h = () => setView(fromHash());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && select(null);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [select]);

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-white/[0.05] bg-ink-900/60 backdrop-blur-xl">
        <div className="flex items-center gap-3 px-5 py-6">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-brand to-fuchsia-500 shadow-lg shadow-brand/30">
            <Workflow size={20} className="text-white" />
          </div>
          <div>
            <div className="text-[15px] font-extrabold tracking-tight">Dropship Studio</div>
            <div className="text-[11px] text-ink-400">filmy → publikacja</div>
          </div>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => navigate(id)} className={`relative flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${view === id ? 'text-white' : 'text-ink-400 hover:bg-white/[0.03] hover:text-ink-200'}`}>
              {view === id && <motion.span layoutId="nav" className="absolute inset-0 rounded-xl bg-gradient-to-r from-brand/25 to-brand/5 border border-brand/25" transition={{ type: 'spring', stiffness: 400, damping: 34 }} />}
              <Icon size={18} className="relative" />
              <span className="relative">{label}</span>
              {id === 'pipeline' && running && <span className="relative ml-auto h-2 w-2 animate-pulse rounded-full bg-emerald-400" />}
              {id === 'publikacja' && workerRunning && <span className="relative ml-auto h-2 w-2 animate-pulse rounded-full bg-publish" />}
            </button>
          ))}
        </nav>
        <div className="space-y-3 border-t border-white/[0.05] p-4">
          <div className="flex items-center gap-2 text-xs">
            {connected ? <Wifi size={14} className="text-emerald-400" /> : <WifiOff size={14} className="text-rose-400" />}
            <span className="text-ink-400">{connected ? 'Połączono z silnikiem' : 'Brak połączenia…'}</span>
          </div>
          <button
            onClick={() => {
              setSounds(!sound);
              setSound(!sound);
            }}
            className="flex items-center gap-2 text-xs text-ink-400 hover:text-ink-200"
          >
            {sound ? <Volume2 size={14} /> : <VolumeX size={14} />} Dźwięki {sound ? 'włączone' : 'wyłączone'}
          </button>
        </div>
      </aside>

      <main className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-4 border-b border-white/[0.05] px-8">
          <div className="flex items-center gap-2.5 text-sm">
            <span className={`h-2 w-2 rounded-full ${running ? 'animate-pulse bg-emerald-400' : 'bg-ink-500'}`} />
            <motion.span key={running ? activity : 'idle'} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="font-medium text-ink-200">
              {running ? activity : 'Bezczynny'}
            </motion.span>
          </div>
          {running && <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.04]"><div className="shimmer h-full w-full" /></div>}
          <div className="ml-auto text-xs text-ink-500">127.0.0.1 · lokalnie</div>
        </header>
        <div className="min-h-0 flex-1 overflow-auto">
          {/* enter-only transition: a keyed remount never waits on exit animations of the old view */}
          <motion.div key={view} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="mx-auto max-w-[1600px] p-8">
              {view === 'pipeline' && <PipelineView />}
              {view === 'filmy' && <VideosView />}
              {view === 'glos' && <VoiceView />}
              {view === 'publikacja' && <PublishView />}
              {view === 'produkty' && <ProductsView />}
              {view === 'ustawienia' && <SettingsView />}
              {view === 'logi' && <LogsView />}
          </motion.div>
        </div>
      </main>
      <AgentDrawer />
      <Toasts />
    </div>
  );
}
