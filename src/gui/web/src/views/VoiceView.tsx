import React, { useState } from 'react';
import { Mic, CheckCircle2, XCircle, FlaskConical, KeyRound } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useConfig } from '../lib/hooks';
import { useStore } from '../lib/store';
import { dateTime, secs } from '../lib/format';
import { Badge, Button, Empty, Section, Spinner } from '../components/ui';

interface TtsData {
  providers: Array<{ id: string; inOrder: number; available: boolean; reason?: string; permanent?: boolean; quota?: { remainingChars?: number; resetAt?: string } }>;
  usage: Record<string, { requests: number; ok: number; failed: number; characters: number; audioMs: number; lastUsed?: string; lastError?: string }>;
  keys: Record<string, string | null>;
  audio: Array<{ product: string; file: string; url: string; meta: { provider?: string; voice?: string; durationMs?: number; timestampSource?: string } | null }>;
}

export function VoiceView() {
  const { data, reload, loading } = useApi<TtsData>('/api/tts');
  const toast = useStore((s) => s.toast);
  const [testing, setTesting] = useState(false);
  const [testOut, setTestOut] = useState<string[] | null>(null);

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Głos (TTS)</h1>
          <p className="mt-1 text-sm text-ink-400">Providery w kolejności z config.json. Gdy pierwszy nie działa, system przechodzi do następnego.</p>
        </div>
        <Button variant="primary" icon={testing ? <Spinner /> : <FlaskConical size={16} />} disabled={testing} onClick={async () => {
          setTesting(true);
          try {
            const r = await api.post<{ code: number; lines: string[] }>('/api/tts/test');
            setTestOut(r.lines);
            toast({ kind: r.code === 0 ? 'ok' : 'error', title: 'Test TTS zakończony' });
            reload();
          } finally {
            setTesting(false);
          }
        }}>Szybki test providerów</Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {(data?.providers ?? []).sort((a, b) => (a.inOrder < 0 ? 99 : a.inOrder) - (b.inOrder < 0 ? 99 : b.inOrder)).map((p) => (
          <div key={p.id} className={`card p-5 ${p.available ? 'border-emerald-400/25' : ''}`}>
            <div className="flex items-center gap-2">
              {p.available ? <CheckCircle2 className="text-emerald-400" size={18} /> : <XCircle className="text-ink-500" size={18} />}
              <b>{p.id}</b>
              <span className="ml-auto">{p.inOrder >= 0 ? <Badge color="#7c5cff">#{p.inOrder + 1}</Badge> : <Badge color="#6b7396">poza listą</Badge>}</span>
            </div>
            <div className={`mt-3 text-xs leading-relaxed ${p.available ? 'text-emerald-200' : 'text-ink-400'}`}>{p.reason ?? (p.available ? 'działa' : 'niedostępny')}</div>
            {p.quota?.remainingChars !== undefined && <div className="mt-2 text-xs">Pozostało znaków: <b>{p.quota.remainingChars.toLocaleString('pl-PL')}</b>{p.quota.resetAt && ` · reset ${dateTime(p.quota.resetAt)}`}</div>}
            {data?.keys[p.id] !== undefined && (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-ink-300"><KeyRound size={12} />klucz: {data.keys[p.id] ?? <span className="text-ink-500">brak</span>}</div>
            )}
          </div>
        ))}
        {loading && !data && <div className="text-sm text-ink-400">Sprawdzam providery…</div>}
      </div>

      <Section title="Zużycie (lokalne statystyki)" desc="Z logs/tts-usage.json — per provider/konto. Klucze nigdy nie są tu pokazywane.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{['provider / konto', 'żądania', 'udane', 'błędy', 'znaki', 'audio', 'ostatnio', 'ostatni błąd'].map((h) => <th key={h} className="label px-3 py-2 text-left">{h}</th>)}</tr></thead>
            <tbody>
              {Object.entries(data?.usage ?? {}).map(([k, u]) => (
                <tr key={k} className="border-t border-white/[0.05]">
                  <td className="px-3 py-2 font-semibold">{k}</td>
                  <td className="px-3 py-2 font-mono">{u.requests}</td>
                  <td className="px-3 py-2 font-mono text-emerald-300">{u.ok}</td>
                  <td className="px-3 py-2 font-mono text-rose-300">{u.failed}</td>
                  <td className="px-3 py-2 font-mono">{u.characters.toLocaleString('pl-PL')}</td>
                  <td className="px-3 py-2 font-mono">{secs(u.audioMs)}</td>
                  <td className="px-3 py-2 text-xs text-ink-400">{dateTime(u.lastUsed)}</td>
                  <td className="max-w-xs truncate px-3 py-2 text-xs text-rose-300" title={u.lastError}>{u.lastError ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs text-ink-500">ElevenLabs przez logowanie kontem (elevenlabs-web) jest celowo nieaktywny — ElevenLabs nie udostępnia takiego mechanizmu dla aplikacji zewnętrznych. Oficjalne API: provider „elevenlabs-api” z kluczem jednego, własnego konta (pokazywana jest tylko końcówka klucza).</p>
      </Section>

      <ElevenVoices />

      {testOut && (
        <Section title="Wynik testu">
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl bg-ink-950 p-4 font-mono text-xs text-ink-300">{testOut.join('\n')}</pre>
        </Section>
      )}

      <Section title="Wygenerowane nagrania" desc="Odsłuch voiceoverów z output/*/audio.">
        {!data?.audio.length && <Empty icon={<Mic size={28} />} title="Brak nagrań" />}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data?.audio.map((a) => (
            <div key={a.url} className="rounded-xl border border-white/[0.06] bg-ink-900/60 p-3">
              <div className="mb-2 flex items-center gap-2 text-sm"><b>{a.product}</b><span className="text-ink-400">{a.file}</span></div>
              <audio src={a.url} controls preload="none" className="w-full" />
              {a.meta && <div className="mt-2 flex flex-wrap gap-1.5"><Badge color="#34d399">{a.meta.provider}</Badge><Badge color="#9aa2c3">{a.meta.voice}</Badge><Badge color="#22d3ee">timestampy: {a.meta.timestampSource}</Badge></div>}
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

/** ElevenLabs (official API, key in .env): pick the voice for the voice-overs. */
function ElevenVoices() {
  const { data, error } = useApi<{ hasKey: boolean; voices: Array<{ id: string; name: string; category?: string; labels: Record<string, string> }> }>('/api/tts/elevenlabs/voices');
  const { config, save } = useConfig();
  const toast = useStore((s) => s.toast);
  const current = config?.tts?.voice?.['elevenlabs-api']?.voiceId ?? '';
  const choose = async (id: string, name: string) => {
    if (!config) return;
    const next = structuredClone(config);
    next.tts.voice['elevenlabs-api'] = { ...(next.tts.voice['elevenlabs-api'] ?? { modelId: 'eleven_multilingual_v2', stability: 0.5, similarity: 0.75 }), voiceId: id };
    await save(next);
    toast({ kind: 'ok', title: `Głos ElevenLabs: ${name}`, body: 'Kolejne voiceovery użyją tego głosu.' });
  };
  return (
    <Section title="ElevenLabs — głos lektora" desc="Oficjalne API ElevenLabs z Twoim kluczem. Gdy klucz jest w .env, ElevenLabs czyta jako pierwszy, a edge-tts zostaje jako zapas.">
      {error && <div className="text-sm text-rose-300">{String(error)}</div>}
      {data && !data.hasKey && (
        <div className="text-sm text-ink-300">
          Brak klucza. Wejdź na elevenlabs.io → Profile → API Keys, utwórz klucz i dopisz do pliku <code className="font-mono">.env</code> w folderze projektu linię <code className="font-mono">ELEVENLABS_API_KEY=twój_klucz</code>, potem uruchom panel ponownie (Ctrl+C, npm run gui).
        </div>
      )}
      {data?.hasKey && !data.voices.length && <div className="text-sm text-ink-300">Konto nie ma głosów. Dodaj głos w ElevenLabs → Voice Library (np. polski lektor) i odśwież.</div>}
      {data?.hasKey && data.voices.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {data.voices.map((v) => (
            <button key={v.id} onClick={() => choose(v.id, v.name)} className={`rounded-xl border p-3 text-left text-sm transition ${current === v.id ? 'border-emerald-400/50 bg-emerald-500/10' : 'border-white/[0.06] hover:bg-white/[0.04]'}`}>
              <div className="font-bold">{v.name} {current === v.id && <Badge color="#34d399">wybrany</Badge>}</div>
              <div className="mt-1 text-xs text-ink-400">{[v.category, ...Object.values(v.labels)].filter(Boolean).join(' · ')}</div>
            </button>
          ))}
        </div>
      )}
      {data?.hasKey && !current && data.voices.length > 0 && <div className="mt-3 text-xs text-ink-400">Nie wybrano głosu — użyty zostanie pierwszy własny głos konta.</div>}
    </Section>
  );
}
