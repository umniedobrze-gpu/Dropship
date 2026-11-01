import React from 'react';
import { Copy } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { copyText } from '../lib/api';
import { useStore } from '../lib/store';
import { Badge, Modal } from '../components/ui';

export interface VideoRow {
  product: string;
  n: number;
  script: { hook: string; tekst: string; words: number; seconds: number; angle: string; rewrites?: number } | null;
  [k: string]: any;
}

/** All scripts of one product side by side. */
export function CompareModal({ open, onClose, product }: { open: boolean; onClose: () => void; product: string }) {
  const { data } = useApi<VideoRow[]>(open ? '/api/videos' : null);
  const toast = useStore((s) => s.toast);
  const rows = (data ?? []).filter((r) => r.product === product && r.script);
  return (
    <Modal open={open} onClose={onClose} title={`Skrypty obok siebie — ${product}`} wide>
      <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.max(1, rows.length)}, minmax(260px, 1fr))` }}>
        {rows.map((r) => (
          <div key={r.n} className="flex flex-col rounded-2xl border border-white/[0.06] bg-ink-900/60 p-4">
            <div className="mb-2 flex items-center gap-2">
              <b>Film {r.n}</b>
              <button className="ml-auto text-ink-400 hover:text-white" onClick={() => copyText(r.script!.tekst).then(() => toast({ kind: 'ok', title: 'Skopiowano' }))}><Copy size={14} /></button>
            </div>
            <div className="mb-3 flex flex-wrap gap-1.5">
              <Badge color="#a78bfa">{r.script!.angle}</Badge>
              <Badge color="#34d399">{r.script!.words} słów · ~{r.script!.seconds}s</Badge>
              {!!r.script!.rewrites && <Badge color="#fb923c">{r.script!.rewrites} popr.</Badge>}
            </div>
            <div className="mb-3 rounded-xl bg-violet-500/[0.08] p-3 text-sm font-bold leading-snug">{r.script!.hook}</div>
            <div className="text-sm leading-7 text-ink-200">{r.script!.tekst}</div>
          </div>
        ))}
        {!rows.length && <div className="text-sm text-ink-400">Brak skryptów dla tego produktu.</div>}
      </div>
    </Modal>
  );
}
