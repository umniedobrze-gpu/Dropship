import React, { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { dateTime, PLATFORM_LABEL } from '../lib/format';
import { Button, Modal } from '../components/ui';

interface Item { product: string; n: number; platform: string; scheduledAt?: string; path: string }

/** Required before the first live publication of items queued by a GUI run. */
export function ConfirmPublishModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useStore((s) => s.toast);
  const [items, setItems] = useState<Item[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const key = (i: Item) => `${i.product}#${i.n}:${i.platform}`;
  useEffect(() => {
    if (!open) return;
    api.get<{ waitingConfirm: Item[] }>('/api/publish').then((r) => {
      setItems(r.waitingConfirm);
      setSel(new Set(r.waitingConfirm.map(key)));
    });
  }, [open]);
  const confirm = async () => {
    const chosen = items.filter((i) => sel.has(key(i)));
    await api.post('/api/publish/confirm', { items: chosen });
    toast({ kind: 'ok', title: `Potwierdzono ${chosen.length} post(ów)`, body: 'Wyjdą zgodnie z harmonogramem (odstępy z config.json).' });
    onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title="Potwierdź publikację na żywo">
      <p className="mb-4 text-sm text-ink-300">Te filmy zostaną opublikowane <b>naprawdę</b> o zaplanowanych godzinach. Odznacz to, czego nie chcesz publikować — zostanie w kolejce bez potwierdzenia.</p>
      <div className="max-h-[50vh] space-y-1.5 overflow-auto">
        {items.map((i) => (
          <label key={key(i)} className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/[0.06] bg-ink-900/60 px-4 py-2.5 text-sm hover:bg-ink-800">
            <input type="checkbox" className="h-4 w-4 accent-[#7c5cff]" checked={sel.has(key(i))} onChange={(e) => setSel((s) => { const n = new Set(s); e.target.checked ? n.add(key(i)) : n.delete(key(i)); return n; })} />
            <b className="w-28">{PLATFORM_LABEL[i.platform]}</b>
            <span className="flex-1">{i.product} · video_{i.n}</span>
            <span className="font-mono text-xs text-ink-400">{dateTime(i.scheduledAt)}</span>
          </label>
        ))}
        {!items.length && <div className="text-sm text-ink-400">Nic nie czeka na potwierdzenie.</div>}
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <Button onClick={onClose}>Anuluj</Button>
        <Button variant="primary" icon={<Send size={15} />} disabled={!sel.size} onClick={confirm}>Potwierdź {sel.size} post(ów)</Button>
      </div>
    </Modal>
  );
}
