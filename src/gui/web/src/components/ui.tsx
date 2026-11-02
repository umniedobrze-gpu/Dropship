import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, CheckCircle2, AlertTriangle, Info, Copy, FolderOpen, Play } from 'lucide-react';
import { copyText, openPath } from '../lib/api';
import { useStore } from '../lib/store';

type BtnVariant = 'primary' | 'ghost' | 'danger' | 'soft' | 'success';
export function Button({ variant = 'soft', size = 'md', icon, className = '', children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' | 'lg'; icon?: React.ReactNode }) {
  const v: Record<BtnVariant, string> = {
    primary: 'bg-brand text-white shadow-lg shadow-brand/25 hover:brightness-110',
    success: 'bg-emerald-500 text-ink-950 shadow-lg shadow-emerald-500/20 hover:brightness-110',
    danger: 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25',
    soft: 'bg-white/[0.05] text-ink-100 border border-white/[0.08] hover:bg-white/[0.09]',
    ghost: 'text-ink-300 hover:text-ink-100 hover:bg-white/[0.05]',
  };
  const s = { sm: 'h-8 px-3 text-xs gap-1.5 rounded-lg', md: 'h-10 px-4 text-sm gap-2 rounded-xl', lg: 'h-14 px-7 text-base gap-2.5 rounded-2xl' }[size];
  return (
    <button {...rest} className={`inline-flex items-center justify-center font-semibold transition active:scale-[0.97] disabled:opacity-40 disabled:pointer-events-none ${v[variant]} ${s} ${className}`}>
      {icon}
      {children}
    </button>
  );
}

export function Toggle({ on, onChange, label, hint, tone = 'brand' }: { on: boolean; onChange: (v: boolean) => void; label?: React.ReactNode; hint?: string; tone?: 'brand' | 'amber' | 'emerald' }) {
  const bg = { brand: 'bg-brand', amber: 'bg-amber-400', emerald: 'bg-emerald-400' }[tone];
  return (
    <button type="button" onClick={() => onChange(!on)} className="group flex items-center gap-3 text-left" title={hint}>
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? bg : 'bg-ink-600'}`}>
        <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ease-out ${on ? 'translate-x-5' : 'translate-x-0'}`} />
      </span>
      {label && <span className="text-sm text-ink-200 group-hover:text-ink-100">{label}</span>}
    </button>
  );
}

export function Badge({ children, color, className = '' }: { children: React.ReactNode; color?: string; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${className}`} style={color ? { color, background: `${color}1f`, border: `1px solid ${color}33` } : undefined}>
      {children}
    </span>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<{ id: T; label: string; icon?: React.ReactNode }>; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex gap-1 rounded-xl bg-ink-900/80 p-1 border border-white/[0.05] overflow-x-auto">
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)} className={`relative flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition ${value === t.id ? 'text-white' : 'text-ink-400 hover:text-ink-200'}`}>
          {value === t.id && <motion.span layoutId={`tab-${tabs.map((x) => x.id).join()}`} className="absolute inset-0 rounded-lg bg-white/[0.08]" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
          <span className="relative flex items-center gap-1.5">
            {t.icon}
            {t.label}
          </span>
        </button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    if (open) window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.div
            onMouseDown={(e) => e.stopPropagation()}
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            className={`card max-h-[90vh] w-full overflow-hidden flex flex-col ${wide ? 'max-w-[1400px]' : 'max-w-2xl'}`}
          >
            <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
              <div className="text-lg font-bold">{title}</div>
              <button onClick={onClose} className="rounded-lg p-1.5 text-ink-400 hover:bg-white/[0.06] hover:text-white">
                <X size={18} />
              </button>
            </div>
            <div className="overflow-auto p-6">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useStore();
  return (
    <div className="fixed bottom-5 right-5 z-[60] flex w-96 flex-col gap-2">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} layout initial={{ opacity: 0, x: 40, scale: 0.95 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 40 }} className="card flex gap-3 p-4 shadow-2xl shadow-black/40">
            <div className="mt-0.5">{t.kind === 'ok' ? <CheckCircle2 className="text-emerald-400" size={18} /> : t.kind === 'error' ? <AlertTriangle className="text-rose-400" size={18} /> : <Info className="text-sky-400" size={18} />}</div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{t.title}</div>
              {t.body && <div className="mt-0.5 whitespace-pre-wrap break-words text-xs text-ink-300">{t.body}</div>}
            </div>
            <button onClick={() => dismiss(t.id)} className="text-ink-500 hover:text-white">
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function PathActions({ path, compact }: { path: string; compact?: boolean }) {
  const toast = useStore((s) => s.toast);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!compact && <code className="min-w-0 flex-1 truncate rounded-lg bg-ink-900 px-2.5 py-1.5 font-mono text-xs text-ink-300" title={path}>{path}</code>}
      {/\.(mp4|mov|webm|mp3|wav|png|jpe?g)$/i.test(path) && (
        <a href={`/files/by-path?p=${encodeURIComponent(path)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-bold text-white hover:brightness-110">
          <Play size={13} fill="currentColor" /> Obejrzyj
        </a>
      )}
      <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => openPath(path).then(() => toast({ kind: 'ok', title: 'Otwieram folder w Eksploratorze', body: 'Jeśli nie widać okna, sprawdź pasek zadań (mruga ikona Eksploratora). Ścieżka: ' + path })).catch((e) => toast({ kind: 'error', title: 'Nie można otworzyć', body: e.message }))}>
        Otwórz folder
      </Button>
      <Button size="sm" icon={<Copy size={14} />} onClick={() => copyText(path).then(() => toast({ kind: 'ok', title: 'Skopiowano ścieżkę' }))}>
        Skopiuj ścieżkę
      </Button>
    </div>
  );
}

export function Section({ title, desc, children, right }: { title: React.ReactNode; desc?: React.ReactNode; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="card p-6">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-bold">{title}</h3>
          {desc && <p className="mt-1 text-sm text-ink-400">{desc}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="text-sm font-semibold text-ink-200">{label}</span>
      </div>
      {children}
      {hint && <div className="mt-1.5 text-xs leading-relaxed text-ink-400">{hint}</div>}
    </label>
  );
}

export function Empty({ icon, title, children }: { icon: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.08] px-6 py-16 text-center">
      <div className="mb-3 text-ink-500">{icon}</div>
      <div className="font-semibold text-ink-200">{title}</div>
      {children && <div className="mt-1 max-w-md text-sm text-ink-400">{children}</div>}
    </div>
  );
}

export function Spinner({ size = 14, className = '' }: { size?: number; className?: string }) {
  return <span className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} style={{ width: size, height: size }} />;
}
