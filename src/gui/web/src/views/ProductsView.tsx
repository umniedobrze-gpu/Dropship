import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Package, Plus, UploadCloud, Trash2, Copy as CopyIcon, Play, AlertTriangle, Save, X, ImageIcon, Video, Pencil } from 'lucide-react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { useStore } from '../lib/store';
import { mb } from '../lib/format';
import { Badge, Button, Empty, Field, Modal, PathActions, Spinner } from '../components/ui';
import { navigate } from '../App';

interface Media { file: string; kind: 'image' | 'video'; description: string; size: number; url: string; nonDescriptive: boolean }
interface Product { id: string; nazwa: string; link: string; cena: string; grupa_docelowa: string; cechy: string[]; opis: string; dir: string; mediaDir: string; media: Media[]; warnings: string[]; legacy: boolean }
type Fields = Pick<Product, 'nazwa' | 'link' | 'cena' | 'grupa_docelowa' | 'cechy' | 'opis'>;

const OPIS_HINT = 'Napisz własnymi słowami, czym jest produkt, na czym polega, jaki problem rozwiązuje, co widać, gdy działa, dla kogo jest. Agenci piszący skrypty czytają ten plik i opierają się na nim, nie wymyślają funkcji.';
const empty: Fields = { nazwa: '', link: '', cena: '', grupa_docelowa: '', cechy: [''], opis: '' };

function FieldsForm({ value, onChange }: { value: Fields; onChange: (f: Fields) => void }) {
  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
      <div className="space-y-4">
        <Field label="Nazwa produktu"><input className="input" value={value.nazwa} onChange={(e) => set('nazwa', e.target.value)} placeholder="np. Lampa projektor zachodu słońca" /></Field>
        <Field label="Link do produktu"><input className="input" value={value.link} onChange={(e) => set('link', e.target.value)} placeholder="https://twojsklep.pl/produkt/…" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cena"><input className="input" value={value.cena} onChange={(e) => set('cena', e.target.value)} placeholder="79 zł" /></Field>
          <Field label="Grupa docelowa"><input className="input" value={value.grupa_docelowa} onChange={(e) => set('grupa_docelowa', e.target.value)} placeholder="kto kupi" /></Field>
        </div>
        <Field label="Główne cechy" hint="Tylko prawdziwe, sprawdzalne cechy — agenci nie mogą mówić o niczym spoza tej listy i opisu.">
          <div className="space-y-2">
            <AnimatePresence initial={false}>
              {value.cechy.map((c, i) => (
                <motion.div key={i} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="flex gap-2">
                  <input className="input" value={c} onChange={(e) => set('cechy', value.cechy.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Cecha ${i + 1}`} />
                  <button className="rounded-lg px-2 text-ink-500 hover:text-rose-300" onClick={() => set('cechy', value.cechy.filter((_, j) => j !== i))}><X size={16} /></button>
                </motion.div>
              ))}
            </AnimatePresence>
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => set('cechy', [...value.cechy, ''])}>Dodaj cechę</Button>
          </div>
        </Field>
      </div>
      <Field label={`Opis produktu (opis.txt) — ${value.opis.trim().length} znaków`} hint={OPIS_HINT}>
        <textarea className={`input min-h-[340px] resize-y leading-relaxed ${value.opis.trim().length < 300 ? 'border-amber-400/40' : ''}`} value={value.opis} onChange={(e) => set('opis', e.target.value)} placeholder={OPIS_HINT} />
      </Field>
    </div>
  );
}

function MediaCard({ p, m, onChange }: { p: Product; m: Media; onChange: (p: Product) => void }) {
  const toast = useStore((s) => s.toast);
  const [desc, setDesc] = useState(m.description);
  const [name, setName] = useState(m.file.replace(/\.[^.]+$/, ''));
  const [editName, setEditName] = useState(false);
  useEffect(() => setDesc(m.description), [m.description]);
  const put = (body: object) => api.put<Product>(`/api/products/${p.id}/media/${encodeURIComponent(m.file)}`, body).then(onChange).catch((e) => toast({ kind: 'error', title: 'Błąd', body: e.message }));
  return (
    <motion.div layout initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} className={`overflow-hidden rounded-2xl border bg-ink-900/70 ${m.nonDescriptive || !m.description ? 'border-amber-400/30' : 'border-white/[0.06]'}`}>
      <div className="relative aspect-[9/12] bg-black">
        {m.kind === 'video' ? <video src={m.url} className="h-full w-full object-cover" muted controls preload="metadata" /> : <img src={m.url} alt={m.file} className="h-full w-full object-cover" />}
        <span className="absolute left-2 top-2"><Badge color={m.kind === 'video' ? '#22d3ee' : '#a78bfa'} className="bg-ink-950/80">{m.kind === 'video' ? <Video size={10} /> : <ImageIcon size={10} />}{m.kind === 'video' ? 'klip' : 'zdjęcie'}</Badge></span>
      </div>
      <div className="space-y-2 p-3">
        {editName ? (
          <div className="flex gap-1">
            <input autoFocus className="input py-1.5 text-xs" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (put({ newName: name }), setEditName(false))} />
            <Button size="sm" onClick={() => { put({ newName: name }); setEditName(false); }}><Save size={12} /></Button>
          </div>
        ) : (
          <button onClick={() => setEditName(true)} className="flex w-full items-center gap-1.5 truncate text-left font-mono text-xs text-ink-200 hover:text-white" title="Zmień nazwę na opisową">
            <Pencil size={11} className="shrink-0 text-ink-500" />{m.file}
          </button>
        )}
        {m.nonDescriptive && <div className="text-[11px] text-amber-300">Nieopisowa nazwa — kliknij, by zmienić</div>}
        <textarea className="input min-h-[64px] resize-none py-2 text-xs" placeholder="Co jest na tym klipie? np. lampka świeci w ciemnym pokoju, zbliżenie na przycisk" value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== m.description && put({ description: desc })} />
        <div className="flex items-center justify-between text-[11px] text-ink-500">
          <span>{mb(m.size)}</span>
          <button className="hover:text-rose-300" onClick={() => confirm(`Przenieść ${m.file} do products/_archiwum?`) && api.del<Product>(`/api/products/${p.id}/media/${encodeURIComponent(m.file)}`).then(onChange)}><Trash2 size={13} /></button>
        </div>
      </div>
    </motion.div>
  );
}

function Dropzone({ p, onChange }: { p: Product; onChange: (p: Product) => void }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const toast = useStore((s) => s.toast);
  const upload = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const r = await api.upload<{ saved: string[]; product: Product }>(`/api/products/${p.id}/media`, files);
      onChange(r.product);
      toast({ kind: 'ok', title: `Dodano ${r.saved.length} plik(ów)`, body: r.saved.length < files.length ? 'Pominięto pliki w nieobsługiwanym formacie.' : 'Opisz teraz, co jest na każdym klipie.' });
    } catch (e) {
      toast({ kind: 'error', title: 'Upload nieudany', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); upload([...e.dataTransfer.files]); }}
      onClick={() => input.current?.click()}
      className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${over ? 'scale-[1.01] border-brand bg-brand/10' : 'border-white/[0.1] hover:border-brand/50 hover:bg-white/[0.02]'}`}
    >
      {busy ? <Spinner size={28} className="text-brand" /> : <UploadCloud size={32} className={over ? 'text-brand' : 'text-ink-400'} />}
      <div className="mt-3 font-semibold">Przeciągnij tutaj klipy i zdjęcia</div>
      <div className="mt-1 text-xs text-ink-400">mp4, mov, webm, jpg, png, webp — wiele plików naraz, albo kliknij, by wybrać</div>
      <input ref={input} type="file" multiple accept="video/*,image/*" className="hidden" onChange={(e) => upload([...(e.target.files ?? [])])} />
    </div>
  );
}

function ProductEditor({ p, onChange, onDeleted }: { p: Product; onChange: (p: Product) => void; onDeleted: () => void }) {
  const toast = useStore((s) => s.toast);
  const running = useStore((s) => s.running);
  const [f, setF] = useState<Fields>(p);
  useEffect(() => setF({ nazwa: p.nazwa, link: p.link, cena: p.cena, grupa_docelowa: p.grupa_docelowa, cechy: p.cechy.length ? p.cechy : [''], opis: p.opis }), [p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify({ ...f, cechy: f.cechy.filter(Boolean) }) !== JSON.stringify({ nazwa: p.nazwa, link: p.link, cena: p.cena, grupa_docelowa: p.grupa_docelowa, cechy: p.cechy, opis: p.opis });
  const save = () => api.put<Product>(`/api/products/${p.id}`, { ...f, cechy: f.cechy.filter((c) => c.trim()) }).then((x) => { onChange(x); toast({ kind: 'ok', title: 'Zapisano produkt', body: 'produkt.json + opis.txt' }); });
  return (
    <div className="space-y-6">
      <div className="card p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="mr-auto text-xl font-extrabold">{p.nazwa || p.id}</h2>
          {dirty && <Badge color="#fbbf24">niezapisane zmiany</Badge>}
          <Button variant="primary" icon={<Save size={15} />} disabled={!dirty} onClick={save}>Zapisz</Button>
          <Button icon={<Play size={15} />} disabled={running} onClick={() => { localStorage.setItem('product', p.id); navigate('pipeline'); }}>Uruchom pipeline dla tego produktu</Button>
          <Button variant="ghost" icon={<CopyIcon size={15} />} onClick={() => api.post<Product>(`/api/products/${p.id}/duplicate`).then((x) => { onChange(x); toast({ kind: 'ok', title: 'Zduplikowano', body: x.id }); })}>Duplikuj</Button>
          <Button variant="danger" icon={<Trash2 size={15} />} onClick={() => confirm(`Usunąć produkt „${p.nazwa}”? Folder trafi do products/_archiwum (można go przywrócić).`) && api.del(`/api/products/${p.id}`).then(() => { toast({ kind: 'ok', title: 'Przeniesiono do products/_archiwum' }); onDeleted(); })}>Usuń</Button>
        </div>
        <div className="mt-4"><PathActions path={p.dir} /></div>
        {p.legacy && <div className="mt-3 text-xs text-ink-400">Ten produkt jest w starym formacie (products/{p.id}.json). Pierwszy zapis przeniesie go do folderu (produkt.json + opis.txt), a stary plik trafi do _archiwum.</div>}
        {p.warnings.length > 0 && (
          <div className="mt-4 space-y-1.5 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3">
            {p.warnings.map((w) => <div key={w} className="flex gap-2 text-xs text-amber-100"><AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-300" />{w}</div>)}
          </div>
        )}
      </div>
      <div className="card p-6"><FieldsForm value={f} onChange={setF} /></div>
      <div className="card p-6">
        <div className="mb-4 flex items-center gap-3">
          <h3 className="font-bold">Moje klipy i zdjęcia</h3>
          <span className="text-sm text-ink-400">{p.media.length} plik(ów) · opisy w media.json, agent montażu dobiera ujęcia po nazwie i opisie</span>
        </div>
        <Dropzone p={p} onChange={onChange} />
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
          {p.media.map((m) => <MediaCard key={m.file} p={p} m={m} onChange={onChange} />)}
        </div>
      </div>
    </div>
  );
}

export function ProductsView() {
  const { data, reload, setData } = useApi<Product[]>('/api/products');
  const toast = useStore((s) => s.toast);
  const [sel, setSel] = useState<string | null>(null);
  const [wizard, setWizard] = useState(false);
  const [draft, setDraft] = useState<Fields>(empty);
  useEffect(() => {
    if (!sel && data?.length) setSel(data[0].id);
  }, [data, sel]);
  const current = data?.find((p) => p.id === sel);
  const replace = (p: Product) => {
    setData((d) => (d?.some((x) => x.id === p.id) ? d.map((x) => (x.id === p.id ? p : x)) : [...(d ?? []), p]));
    setSel(p.id);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-extrabold tracking-tight">Produkty</h1>
          <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => { setDraft(empty); setWizard(true); }}>Dodaj produkt</Button>
        </div>
        {data?.map((p) => (
          <button key={p.id} onClick={() => setSel(p.id)} className={`w-full rounded-2xl border p-4 text-left transition ${sel === p.id ? 'border-brand/50 bg-brand/10' : 'border-white/[0.06] bg-ink-900/60 hover:bg-ink-800/60'}`}>
            <div className="flex items-center gap-2">
              <b className="truncate">{p.nazwa || p.id}</b>
              {p.warnings.length > 0 && <span className="ml-auto"><Badge color="#fbbf24"><AlertTriangle size={10} />{p.warnings.length}</Badge></span>}
            </div>
            <div className="mt-1 text-xs text-ink-400">{p.cena} · {p.media.length} plików</div>
          </button>
        ))}
        {data && !data.length && <Empty icon={<Package size={28} />} title="Brak produktów">Kliknij „Dodaj produkt”.</Empty>}
      </div>
      <div>{current && <ProductEditor key={current.id} p={current} onChange={replace} onDeleted={() => { setSel(null); reload(); }} />}</div>

      <Modal open={wizard} onClose={() => setWizard(false)} title="Nowy produkt" wide>
        <FieldsForm value={draft} onChange={setDraft} />
        <div className="mt-6 flex items-center justify-end gap-2">
          <span className="mr-auto text-xs text-ink-400">Po utworzeniu dodasz klipy i zdjęcia (przeciągnij i upuść).</span>
          <Button onClick={() => setWizard(false)}>Anuluj</Button>
          <Button variant="primary" icon={<Plus size={15} />} disabled={!draft.nazwa.trim()} onClick={() => api.post<Product>('/api/products', { ...draft, cechy: draft.cechy.filter((c) => c.trim()) }).then((p) => { replace(p); setWizard(false); toast({ kind: 'ok', title: 'Utworzono produkt', body: p.dir }); }).catch((e) => toast({ kind: 'error', title: 'Nie utworzono', body: e.message }))}>Utwórz produkt</Button>
        </div>
      </Modal>
    </div>
  );
}
