import React, { useEffect, useMemo, useState } from 'react';
import { Save, RotateCcw, KeyRound, CheckCircle2, XCircle, Cpu, Plug } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useConfig, type AnyConfig } from '../lib/hooks';
import { useStore } from '../lib/store';
import { Badge, Button, Section, Spinner, Toggle } from '../components/ui';

type Kind = 'text' | 'number' | 'bool' | 'select' | 'list' | 'color';
interface Spec { path: string; label: string; desc: string; kind: Kind; /** shown when the key is missing in config.json */ dflt?: unknown; options?: Array<[string, string]>; step?: number; min?: number; max?: number }

const get = (o: AnyConfig, p: string) => p.split('.').reduce<any>((a, k) => a?.[k], o);
const set = (o: AnyConfig, p: string, v: unknown): AnyConfig => {
  const copy = structuredClone(o);
  const keys = p.split('.');
  let cur: any = copy;
  for (const k of keys.slice(0, -1)) cur = cur[k] ??= {};
  cur[keys[keys.length - 1]] = v;
  return copy;
};
import { MODEL_OPTIONS } from '../lib/models';
const TIER = MODEL_OPTIONS;

const SECTIONS: Array<{ title: string; desc: string; fields: Spec[] }> = [
  {
    title: 'Ogólne', desc: 'Podstawy każdego przebiegu.', fields: [
      { path: 'shopName', label: 'Nazwa sklepu', desc: 'Pokazywana na ekranie CTA i podawana agentom do wezwania do działania.', kind: 'text' },
      { path: 'videosPerProduct', label: 'Filmów na produkt', desc: 'Domyślna liczba filmów, gdy nie wybierzesz innej przy starcie.', kind: 'number', min: 1, max: 20 },
    ],
  },
  {
    title: 'Agenci i modele', desc: 'Silnik agentów (FCC / Claude Code) i model dla każdej roli. FCC kieruje poziomy opus/sonnet/haiku do providerów ustawionych w swoim Admin UI.', fields: [
      { path: 'agents.command', label: 'Komenda agenta', desc: '„auto” próbuje kolejno fcc-claude, potem claude.', kind: 'text' },
      ...[1, 2, 3, 4, 5].map((n): Spec => ({ path: `agents.writers.${n - 1}`, label: `Agent ${n}: autor skryptu (film ${n}, ${n + 5}…)`, desc: n === 1 ? 'Każdy z 5 autorów może pisać innym modelem — np. ChatGPT i Gemini na zmianę, żeby skrypty się różniły.' : 'Model tego autora.', kind: 'select', options: TIER })),
      { path: 'agents.models.viral', label: 'Agent 6: redaktor viralowy', desc: 'Na koniec analizuje wszystkie 5 skryptów, ocenia je i przepisuje słabe — daj tu najmocniejszy model.', kind: 'select', options: TIER },
      { path: 'agents.models.validator', label: 'Model: walidator', desc: 'Automatyczna kontrola każdego skryptu (zmyślone fakty, błędy językowe, instrukcje wizualne). Może być szybki model.', kind: 'select', options: TIER },
      { path: 'agents.models.writer', label: 'Model: autor (zapasowy)', desc: 'Używany, gdy lista autorów powyżej jest pusta.', kind: 'select', options: TIER },
      { path: 'agents.models.editor', label: 'Model: montażysta', desc: 'Projektuje timeline montażu każdego filmu.', kind: 'select', options: TIER },
      { path: 'agents.models.captions', label: 'Model: opisy i hashtagi', desc: 'Opisy pod każdą platformę.', kind: 'select', options: TIER },
      { path: 'agents.parallel', label: 'Agenci równolegle', desc: 'Ilu agentów pracuje naraz (limity darmowych providerów mogą wymagać mniej).', kind: 'number', min: 1, max: 10 },
      { path: 'agents.timeoutSec', label: 'Limit czasu agenta [s]', desc: 'Po tym czasie agent jest przerywany i jego krok się nie udaje.', kind: 'number', min: 30, max: 1800 },
      { path: 'agents.useJsonSchema', label: 'Structured output (--json-schema)', desc: 'Włącz tylko, jeśli model za FCC to obsługuje.', kind: 'bool' },
    ],
  },
  {
    title: 'Skrypty', desc: 'Długość (w znakach), CTA i liczba poprawek.', fields: [
      { path: 'scripts.minChars', label: 'Minimum znaków', desc: 'Ze spacjami. Domyślnie 280.', kind: 'number', min: 100, max: 2000 },
      { path: 'scripts.maxChars', label: 'Maksimum znaków', desc: 'Ze spacjami. Domyślnie 550 (ok. 30 s czytania).', kind: 'number', min: 150, max: 3000 },
      { path: 'scripts.maxSeconds', label: 'Maks. długość czytania [s]', desc: 'Podawane autorom jako cel. Domyślnie 30.', kind: 'number', min: 10, max: 120 },
      { path: 'scripts.maxRewrites', label: 'Maks. poprawek', desc: 'Ile razy walidator może odesłać skrypt do przepisania.', kind: 'number', min: 0, max: 5 },
      { path: 'scripts.cta.mode', label: 'Wezwanie do działania (CTA)', desc: 'Jak kończy się każdy skrypt: lektor, ekran końcowy filmu i opisy na platformach mówią to samo.', kind: 'select', options: [['profile', '„Link znajduje się w moim profilu”'], ['comment', 'Napisz komentarz „…”, a wyślę link'], ['website', 'Wejdź na stronę (adres niżej)'], ['custom', 'Własny tekst (niżej)']] },
      { path: 'scripts.cta.keyword', label: 'CTA: słowo do komentarza', desc: 'Dla „Napisz komentarz”: słowo, które widz ma wpisać, np. LAMPA.', kind: 'text' },
      { path: 'scripts.cta.url', label: 'CTA: adres strony', desc: 'Dla „Wejdź na stronę”, np. luviastore.pl.', kind: 'text' },
      { path: 'scripts.cta.text', label: 'CTA: własny tekst', desc: 'Dla „Własny tekst”: zdanie, w którego duchu agent kończy skrypt.', kind: 'text' },
      { path: 'scripts.agentPicksVoice', label: 'Autor wybiera głos lektora', desc: 'Każdy autor na koniec wybiera głos pasujący do swojego skryptu: z głosów konta ElevenLabs (gdy jest klucz), inaczej z głosów Gemini. Wyłączone: zawsze głos z Ustawień → Głos.', kind: 'bool', dflt: true },
      { path: 'scripts.strictValidation', label: 'Surowa walidacja', desc: 'Wyłączone (zalecane): po ostatniej poprawce blokują tylko twarde błędy (zmyślone liczby, angielski, opisy scen, długość); uwagi walidatora zostają zapisane, a film powstaje. Włączone: każda uwaga walidatora kasuje film.', kind: 'bool' },
      { path: 'scripts.viral.enabled', label: 'Redaktor viralowy', desc: 'Po walidacji ocenia wszystkie skrypty produktu (1–10) i przepisuje słabe. Nowa wersja przechodzi tę samą walidację, inaczej zostaje oryginał.', kind: 'bool' },
      { path: 'scripts.viral.minScore', label: 'Próg przepisania', desc: 'Skrypty z oceną poniżej tej wartości są przepisywane.', kind: 'number', min: 1, max: 10 },
    ],
  },
  {
    title: 'Głos', desc: 'Kolejność providerów to lista w tts.providers (edytuj w config.json). Tutaj: głos i parametry.', fields: [
      { path: 'tts.voice.edge-tts.voice', label: 'Głos Edge TTS', desc: 'Polskie głosy neuronowe Microsoft.', kind: 'select', options: [['pl-PL-MarekNeural', 'Marek (męski)'], ['pl-PL-ZofiaNeural', 'Zofia (żeński)']] },
      { path: 'tts.voice.edge-tts.rate', label: 'Tempo Edge TTS', desc: 'np. +8% (szybciej) lub -5% (wolniej).', kind: 'text' },
      { path: 'tts.voice.edge-tts.pitch', label: 'Wysokość Edge TTS', desc: 'np. +0Hz, -2Hz.', kind: 'text' },
      { path: 'tts.voice.gemini-tts.voice', label: 'Głos Gemini TTS', desc: 'Używany, gdy w .env jest GEMINI_API_KEY (czyta przed edge-tts).', kind: 'select', options: [['Puck', 'Puck — męski, pogodny'], ['Fenrir', 'Fenrir — męski, energiczny'], ['Charon', 'Charon — męski, informacyjny'], ['Orus', 'Orus — męski, stanowczy'], ['Kore', 'Kore — żeński, stanowczy'], ['Zephyr', 'Zephyr — żeński, jasny'], ['Leda', 'Leda — żeński, młodzieńczy'], ['Aoede', 'Aoede — żeński, swobodny']] },
      { path: 'tts.voice.gemini-tts.style', label: 'Gemini TTS: styl mówienia', desc: 'Puste (zalecane) = lektor dostaje sam tekst skryptu. Własny styl po angielsku, np. „an energetic, warm Polish TikTok creator”; wtedy każde nagranie jest sprawdzane transkrypcją i nagrywane ponownie bez stylu, jeśli lektor przeczytał coś ponad skrypt.', kind: 'text' },
      { path: 'tts.voice.gemini-tts.model', label: 'Gemini TTS: model', desc: 'Domyślnie gemini-3.8-flash-tts.', kind: 'select', options: [['gemini-3.8-flash-tts', 'gemini-3.8-flash-tts'], ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-lite-tts (szybszy)'], ['gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-preview-tts']] },
      { path: 'tts.voice.elevenlabs-api.voiceId', label: 'ElevenLabs API: voiceId', desc: 'Tylko dla providera elevenlabs-api (oficjalne API, klucz w .env).', kind: 'text' },
      { path: 'tts.voice.elevenlabs-api.stability', label: 'ElevenLabs: stability', desc: '0–1. Niżej = bardziej ekspresyjnie, wyżej = stabilniej.', kind: 'number', step: 0.05, min: 0, max: 1 },
      { path: 'tts.voice.elevenlabs-api.similarity', label: 'ElevenLabs: similarity', desc: '0–1. Jak mocno trzymać się barwy głosu.', kind: 'number', step: 0.05, min: 0, max: 1 },
      { path: 'tts.voice.local-xtts.speakerWav', label: 'XTTS: próbka głosu', desc: 'Ścieżka do 6–15 s nagrania. Licencja XTTS-v2: tylko niekomercyjnie.', kind: 'text' },
    ],
  },
  {
    title: 'Wideo', desc: 'Wygląd i parametry renderu.', fields: [
      { path: 'video.captionStyle', label: 'Styl napisów', desc: '„auto” = decyduje agent montażu.', kind: 'select', options: [['auto', 'auto (agent)'], ['pop', 'pop'], ['karaoke', 'karaoke'], ['box', 'box']] },
      { path: 'video.accentColor', label: 'Kolor akcentu', desc: 'Wyróżnione słowa i przycisk CTA.', kind: 'color' },
      { path: 'video.removeText', label: 'Usuwaj napisy z klipów', desc: 'Przed montażem program wykrywa nałożone napisy, znaki wodne i naklejki na Twoich klipach i zdjęciach, a program je usuwa (odtwarza tło, nie rozmywa). Czysta kopia trafia do media/_bez-napisow/ i jest używana w kolejnych filmach. Wymaga Pythona z pakietami z python/requirements-media.txt.', kind: 'bool', dflt: true },
      { path: 'video.textDetector', label: 'Wykrywanie napisów', desc: 'Lokalnie (EasyOCR na Twojej karcie): bez limitów i bez internetu. Gemini: dokładniej odróżnia napisy od tekstu na produkcie, ale darmowy klucz ma dzienny limit.', kind: 'select', options: [['auto', 'auto (lokalnie, jeśli zainstalowane)'], ['local', 'lokalnie (EasyOCR)'], ['gemini', 'Gemini API']] },
      { path: 'video.textRemovalBackend', label: 'Metoda usuwania napisów', desc: 'Najpierw zawsze próba przycięcia (napis przy krawędzi). LaMa: AI dorysowuje tło (wymaga PyTorch, najlepiej z kartą NVIDIA). OpenCV: tylko awaryjnie, na dużych napisach zostawia smugi.', kind: 'select', options: [['auto', 'auto (LaMa, jeśli zainstalowana)'], ['lama', 'LaMa (GPU)'], ['telea', 'OpenCV (bez GPU)']] },
      { path: 'video.voiceSpeed', label: 'Tempo lektora (domyślne)', desc: 'Agent montażu przyspiesza nagranie lektora od tej wartości (np. 1.1 = 10% szybciej), dopasowując do stylu filmu. Wysokość głosu się nie zmienia; napisy i cięcia przesuwają się razem z głosem.', kind: 'number', step: 0.05, min: 1, max: 1.3, dflt: 1.1 },
      { path: 'video.voiceSpeedMax', label: 'Tempo lektora (maksymalne)', desc: 'Górna granica dla agenta. Dodatkowo program nie przekracza ok. 18 znaków/s, żeby mowa nie była nienaturalna.', kind: 'number', step: 0.05, min: 1, max: 1.5, dflt: 1.2 },
      { path: 'video.music', label: 'Muzyka w tle', desc: 'Wyłączone (domyślnie): filmy bez muzyki, tylko głos. Włączone: każdy film dostaje utwór z assets/music.', kind: 'bool' },
      { path: 'video.musicVolume', label: 'Głośność muzyki', desc: '0–1, muzyka z assets/music ściszona pod głos (domyślnie 0.08).', kind: 'number', step: 0.01, min: 0, max: 1 },
      { path: 'video.tailMs', label: 'Ogon po głosie [ms]', desc: 'Ile filmu po ostatnim słowie (CTA zostaje na ekranie).', kind: 'number', step: 100, min: 0, max: 5000 },
      { path: 'video.renderParallel', label: 'Rendery równolegle', desc: 'Render jest ciężki dla CPU — 1–2 to rozsądne minimum.', kind: 'number', min: 1, max: 5 },
      { path: 'video.maxRerenders', label: 'Maks. ponownych renderów', desc: 'Gdy QA (ffprobe) wykryje problem.', kind: 'number', min: 0, max: 5 },
    ],
  },
  {
    title: 'Publikacja', desc: 'Przełącznik po renderze, platformy i odstępy.', fields: [
      { path: 'publish.autoAfterRender', label: 'Publikuj filmy po renderze', desc: 'OFF: film zostaje na dysku, nic nie trafia do kolejki — publikujesz ręcznie z zakładki Filmy.', kind: 'bool' },
      ...(['tiktok', 'facebook', 'youtube', 'instagram'] as const).flatMap((p): Spec[] => [
        { path: `publish.platforms.${p}.enabled`, label: `${p}: włączona`, desc: 'Czy platforma w ogóle bierze udział w publikacji.', kind: 'bool' },
        { path: `publish.platforms.${p}.auto`, label: `${p}: automatycznie`, desc: 'OFF = tylko ręcznie („Opublikuj teraz”), nawet gdy publikacja po renderze jest włączona.', kind: 'bool' },
      ]),
      { path: 'publish.platforms.tiktok.privacyLevel', label: 'TikTok: prywatność', desc: 'Bez audytu aplikacji TikTok dozwolone jest tylko SELF_ONLY.', kind: 'select', options: [['SELF_ONLY', 'SELF_ONLY (prywatne)'], ['PUBLIC_TO_EVERYONE', 'PUBLIC_TO_EVERYONE'], ['MUTUAL_FOLLOW_FRIENDS', 'znajomi'], ['FOLLOWER_OF_CREATOR', 'obserwujący']] },
      { path: 'publish.platforms.tiktok.mode', label: 'TikTok: tryb', desc: '„inbox” wysyła do skrzynki w aplikacji (bez audytu), publikujesz jednym kliknięciem.', kind: 'select', options: [['direct', 'direct'], ['inbox', 'inbox']] },
      { path: 'publish.platforms.youtube.privacyStatus', label: 'YouTube: prywatność', desc: 'Niezweryfikowany projekt API i tak ustawi „private”.', kind: 'select', options: [['public', 'public'], ['unlisted', 'unlisted'], ['private', 'private']] },
      { path: 'publish.spacing.minHours', label: 'Odstęp min [h]', desc: 'Minimalny odstęp między postami na jednej platformie.', kind: 'number', step: 0.5, min: 0, max: 48 },
      { path: 'publish.spacing.maxHours', label: 'Odstęp max [h]', desc: 'Odstęp jest losowany z przedziału min–max.', kind: 'number', step: 0.5, min: 0, max: 72 },
      { path: 'publish.maxRetries', label: 'Ponowienia uploadu', desc: 'Przy błędach przejściowych i limitach.', kind: 'number', min: 0, max: 10 },
    ],
  },
  {
    title: 'Ścieżki', desc: 'Puste = domyślne (output/ i products/ w folderze projektu). Zmiana działa po restarcie panelu.', fields: [
      { path: 'paths.output', label: 'Folder output', desc: 'Gdzie lądują skrypty, audio i filmy.', kind: 'text' },
      { path: 'paths.products', label: 'Folder produktów', desc: 'Gdzie leżą produkty (foldery produkt.json + opis.txt + media).', kind: 'text' },
    ],
  },
];

function Input({ spec, value, onChange }: { spec: Spec; value: any; onChange: (v: unknown) => void }) {
  if (spec.kind === 'bool') return <Toggle on={value === undefined ? !!spec.dflt : !!value} onChange={onChange} />;
  if (spec.kind === 'select')
    return (
      <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {spec.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        {value !== undefined && !spec.options!.some(([v]) => v === value) && <option value={value}>{value} (własny)</option>}
      </select>
    );
  if (spec.kind === 'number') return <input type="number" className="input font-mono" step={spec.step ?? 1} min={spec.min} max={spec.max} placeholder={spec.dflt !== undefined ? String(spec.dflt) : undefined} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
  if (spec.kind === 'color')
    return (
      <div className="flex gap-2">
        <input type="color" className="h-10 w-14 cursor-pointer rounded-lg border border-white/[0.08] bg-ink-900" value={value ?? '#FFD400'} onChange={(e) => onChange(e.target.value.toUpperCase())} />
        <input className="input font-mono" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
      </div>
    );
  return <input className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
}

function ClaudeStatus() {
  const { data } = useApi<{ claude: { installed: boolean; loggedIn: boolean; authMethod?: string; email?: string | null; subscription?: string | null }; gemini?: { installed: boolean; loggedIn: boolean; apiKey?: boolean } }>('/api/engines');
  const c = data?.claude;
  const g = data?.gemini;
  return (
    <>
    <div className={`mb-2 rounded-xl p-3 text-xs ${g?.apiKey ? 'bg-emerald-500/10 text-emerald-100' : 'bg-amber-500/10 text-amber-100'}`}>
      <div className="font-bold">Gemini API: {!g ? 'sprawdzam…' : g.apiKey ? 'klucz jest (GEMINI_API_KEY)' : 'brak klucza'}</div>
      {g && !g.apiKey && <div className="mt-1">Darmowy klucz: aistudio.google.com/apikey → dopisz do <code className="font-mono">.env</code> linię <code className="font-mono">GEMINI_API_KEY=…</code> i uruchom panel ponownie. Na darmowym kluczu działają modele Flash (Pro wymaga płatnego).</div>}
    </div>
    <div className={`mb-4 rounded-xl p-3 text-xs ${c?.loggedIn ? 'bg-emerald-500/10 text-emerald-100' : 'bg-amber-500/10 text-amber-100'}`}>
      <div className="font-bold">Claude Code (Twoja subskrypcja): {!c ? 'sprawdzam…' : !c.installed ? 'nie zainstalowany' : c.loggedIn ? `zalogowany${c.subscription ? ` (${c.subscription})` : ''}` : 'NIE zalogowany'}</div>
      {c && !c.loggedIn && <div className="mt-1">Potrzebne tylko, jeśli któraś rola ma model „Claude … — Twoja subskrypcja”. Logowanie: <code className="font-mono">claude</code>, potem <code className="font-mono">/login</code>.</div>}
    </div>
    </>
  );
}

export function SettingsView() {
  const { config, save, reload } = useConfig();
  const env = useApi<{ exists: boolean; keys: Array<{ key: string; group: string; set: boolean; optional?: boolean }>; elevenlabsTail: string | null }>('/api/env');
  const toast = useStore((s) => s.toast);
  const [draft, setDraft] = useState<AnyConfig | null>(null);
  const [fcc, setFcc] = useState<{ code: number | null; lines: string[] } | null>(null);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    if (config) setDraft(config);
  }, [config]);
  const dirty = useMemo(() => !!draft && JSON.stringify(draft) !== JSON.stringify(config), [draft, config]);
  useEffect(() => {
    const k = (e: BeforeUnloadEvent) => dirty && e.preventDefault();
    window.addEventListener('beforeunload', k);
    return () => window.removeEventListener('beforeunload', k);
  }, [dirty]);
  if (!draft) return <div className="text-sm text-ink-400">Wczytuję konfigurację…</div>;
  const groups = [...new Set(env.data?.keys.map((k) => k.group))];

  return (
    <div className="space-y-6 pb-24">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Ustawienia</h1>
          <p className="mt-1 text-sm text-ink-400">Wszystko zapisuje się do config.json — tego samego pliku, którego używa <code>npm start</code>.</p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={<span className="flex items-center gap-2"><KeyRound size={16} />Klucze w .env</span>} desc="Tylko status: ustawione / brak. Wartości nigdy nie trafiają do przeglądarki.">
          {!env.data?.exists && <div className="mb-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">Brak pliku .env — wklej klucz poniżej, a panel sam go utworzy.</div>}
          <KeyForm keys={env.data?.keys.map((k) => k.key) ?? []} onSaved={() => env.reload()} />
          <KeyCheck />
          <div className="space-y-3">
            {groups.map((g) => (
              <div key={g}>
                <div className="label mb-1.5">{g}</div>
                <div className="flex flex-wrap gap-1.5">
                  {env.data!.keys.filter((k) => k.group === g).map((k) => (
                    <span key={k.key} className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[11px] ${k.set ? 'bg-emerald-400/10 text-emerald-300' : k.optional ? 'bg-white/[0.04] text-ink-400' : 'bg-rose-500/10 text-rose-300'}`}>
                      {k.set ? <CheckCircle2 size={11} /> : <XCircle size={11} />}{k.key}
                    </span>
                  ))}
                </div>
              </div>
            ))}
            {env.data?.elevenlabsTail && <div className="text-xs text-ink-400">ElevenLabs: klucz {env.data.elevenlabsTail}</div>}
          </div>
        </Section>
        <Section title={<span className="flex items-center gap-2"><Plug size={16} />Silnik agentów (FCC)</span>} desc="Test: jeden krótki agent przez fcc-claude (lub claude). Free Claude Code musi działać w tle.">
          <ClaudeStatus />
          <Button variant="primary" icon={testing ? <Spinner /> : <Cpu size={15} />} disabled={testing} onClick={async () => {
            setTesting(true);
            try {
              setFcc(await api.post('/api/fcc/test'));
            } finally {
              setTesting(false);
            }
          }}>Testuj połączenie</Button>
          {fcc && (
            <div className={`mt-4 rounded-xl p-3 text-xs ${fcc.code === 0 ? 'bg-emerald-500/10 text-emerald-100' : 'bg-rose-500/10 text-rose-100'}`}>
              <div className="mb-1 font-bold">{fcc.code === 0 ? 'Działa ✓' : 'Nie działa ✗'}</div>
              <pre className="whitespace-pre-wrap font-mono">{fcc.lines.slice(-8).join('\n')}</pre>
            </div>
          )}
        </Section>
      </div>

      {SECTIONS.map((s) => (
        <Section key={s.title} title={s.title} desc={s.desc}>
          <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
            {s.fields.map((f) => (
              <div key={f.path} className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-ink-200">{f.label}</div>
                  <div className="mt-0.5 text-xs leading-relaxed text-ink-400">{f.desc}</div>
                </div>
                <div className={f.kind === 'bool' ? 'pt-1' : 'w-56 shrink-0'}>
                  <Input spec={f} value={get(draft, f.path)} onChange={(v) => setDraft(set(draft, f.path, v))} />
                </div>
              </div>
            ))}
          </div>
        </Section>
      ))}

      <div className="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-white/[0.08] bg-ink-850/95 px-5 py-3 shadow-2xl backdrop-blur-xl" style={{ marginLeft: 120 }}>
        {dirty ? <Badge color="#fbbf24">niezapisane zmiany</Badge> : <span className="text-xs text-ink-400">Wszystko zapisane</span>}
        <Button variant="ghost" icon={<RotateCcw size={15} />} onClick={() => confirm('Przywrócić domyślną konfigurację (config.default.json)?') && api.post('/api/config/reset').then(reload).then(() => toast({ kind: 'ok', title: 'Przywrócono domyślne' }))}>Przywróć domyślne</Button>
        <Button variant="ghost" disabled={!dirty} onClick={() => setDraft(config)}>Odrzuć zmiany</Button>
        <Button variant="primary" icon={<Save size={15} />} disabled={!dirty} onClick={() => save(draft).then(() => toast({ kind: 'ok', title: 'Zapisano config.json' })).catch((e) => toast({ kind: 'error', title: 'Nie zapisano', body: e.message }))}>Zapisz</Button>
      </div>
    </div>
  );
}

/** Paste a key → saved into .env (the panel creates the file); the value never comes back. */
function KeyForm({ keys, onSaved }: { keys: string[]; onSaved: () => void }) {
  const [key, setKey] = useState('GEMINI_API_KEY');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useStore((s) => s.toast);
  if (!keys.length) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] p-3">
      <select className="input w-auto font-mono text-xs" value={key} onChange={(e) => setKey(e.target.value)}>
        {keys.map((k) => <option key={k} value={k}>{k}</option>)}
      </select>
      <input className="input min-w-0 flex-1 font-mono text-xs" type="password" placeholder="wklej wartość klucza" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
      <Button size="sm" variant="primary" disabled={busy || !value.trim()} onClick={async () => {
        setBusy(true);
        try {
          await api.put('/api/env', { key, value });
          setValue('');
          toast({ kind: 'ok', title: `Zapisano ${key} w .env`, body: 'Działa od razu; przebiegi uruchomione od teraz go używają.' });
          onSaved();
        } catch (e) {
          toast({ kind: 'error', title: 'Nie zapisano', body: (e as Error).message });
        } finally {
          setBusy(false);
        }
      }}>Zapisz</Button>
    </div>
  );
}

/** Button: test the keys against ElevenLabs and Google right now and show the exact reason. */
function KeyCheck() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ kimi?: { ok: boolean; message: string }; eleven: { ok: boolean; message: string }; gemini: { ok: boolean; message: string }; files: { env: boolean; envLocal: boolean } } | null>(null);
  return (
    <div className="mb-4">
      <Button size="sm" icon={busy ? <Spinner /> : <CheckCircle2 size={14} />} disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          setRes(await api.get('/api/keys/check'));
        } finally {
          setBusy(false);
        }
      }}>Sprawdź klucze (ElevenLabs, Gemini, Kimi)</Button>
      {res && (
        <div className="mt-2 space-y-1.5 text-xs">
          {([['ElevenLabs', res.eleven], ['Gemini', res.gemini], ...(res.kimi ? [['Kimi', res.kimi] as const] : [])] as const).map(([n, r]) => (
            <div key={n} className={`rounded-lg px-3 py-2 ${r.ok ? 'bg-emerald-500/10 text-emerald-200' : 'bg-rose-500/10 text-rose-200'}`}><b>{n}:</b> {r.message}</div>
          ))}
          <div className="text-ink-400">Pliki: .env {res.files.env ? 'jest' : 'brak'}{res.files.envLocal ? ' · .env.local jest (też czytany)' : ''}</div>
        </div>
      )}
    </div>
  );
}
