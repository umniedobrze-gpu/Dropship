# Dropship Video Pipeline

Automatyczna produkcja i publikacja krótkich, polskich filmów sprzedażowych (9:16) pod organiczny dropshipping.
Jedno polecenie: skrypty → voiceover → montaż i render w Remotion → publikacja na TikToku, Facebooku, YouTube i Instagramie.

```
npm start                                    # wszystkie produkty z products/
npm start -- --product przyklad-lampka --count 5
npm start -- --dry-run                       # wszystko oprócz faktycznego uploadu
npm start -- --approve                       # przed publikacją lista filmów do zatwierdzenia
```

Plan architektury i struktura katalogów: [PLAN.md](PLAN.md).

---

## 1. Instalacja

Wymagania: Node.js 20+, Python 3.10+ (dla edge-tts), Windows/macOS/Linux.

```bash
npm install
```

```bash
pip install edge-tts
```

```bash
copy .env.example .env
```

```bash
npm run assets:sample
```

`assets:sample` generuje placeholdery do przykładowego produktu i podkład muzyczny bez praw autorskich (syntetyczny, wygenerowany kodem).
Remotion przy pierwszym renderze sam pobierze Chrome Headless Shell (~120 MB). ffmpeg i ffprobe są w paczce Remotion, nie trzeba ich instalować.

### Agenci skryptów: 5 autorów + redaktor viralowy

Etap 1 to 5 agentów piszących skrypty równolegle (każdy inny kąt narracji) i 6. agent — **redaktor viralowy** —
który na koniec dostaje wszystkie skrypty naraz, ocenia je 1–10 i przepisuje te poniżej progu (`scripts.viral.minScore`).
Każdy skrypt (także przepisany) przechodzi automatyczną walidację: zmyślone fakty, błędy językowe, instrukcje wizualne.

Każdy autor może pisać innym modelem: `agents.writers` (film n → `writers[(n-1) % 5]`), redaktor: `agents.models.viral`.
Silniki, wszystkie na Twoich kontach (bez kluczy API):

| Wartość modelu | Silnik | Logowanie |
|---|---|---|
| `anthropic/openai/gpt-…` | ChatGPT przez FCC | konto ChatGPT (OAuth w Admin UI FCC) |
| `gemini:<model>` np. `gemini:gemini-3.8-flash` | Gemini API (bezpośrednio, bez CLI) | klucz `GEMINI_API_KEY` w `.env` (darmowy z aistudio.google.com/apikey; na darmowym działają modele Flash, Pro wymaga płatnego) |
| `kimi:kimi-k3` | Kimi (Moonshot AI), API zgodne z OpenAI | klucz `KIMI_API_KEY` w `.env` (opcjonalnie `KIMI_BASE_URL`, domyślnie `https://api.moonshot.ai/v1`) |
| `claude:claude-opus-4-6` / `claude:opus` / `claude:sonnet` | Claude Code bez FCC | `claude` → `/login` (subskrypcja Claude) |

### Głos lektora

Kolejność: **ElevenLabs API** (gdy w `.env` jest `ELEVENLABS_API_KEY`) → **Gemini TTS** (gdy jest `GEMINI_API_KEY`;
naturalny, ekspresyjny polski, głos i styl w Ustawieniach → Głos) → edge-tts → lokalny XTTS. Gemini TTS nie zwraca
czasów słów: bez faster-whisper napisy są dopasowywane do pauz w nagraniu (ffmpeg silencedetect).

### Autor wybiera głos lektora

Każdy autor skryptu na koniec wybiera głos pasujący do swojego tekstu (Ustawienia → Skrypty → „Autor wybiera głos
lektora”, domyślnie wł.): z głosów konta ElevenLabs, gdy jest `ELEVENLABS_API_KEY` (dodaj polskie głosy z Voice
Library do „My Voices”), inaczej z głosów Gemini TTS. Płeć głosu musi zgadzać się z formami 1. osoby w tekście.
Gdy dwa filmy produktu wybiorą ten sam głos, kolejny dostaje inny głos tej samej płci. Wybór (z uzasadnieniem)
zapisuje się w `script_N.json` → `glos`.

### Usuwanie napisów z klipów

Przed montażem (Ustawienia → Wideo → „Usuwaj napisy z klipów”, domyślnie włączone) każdy klip i zdjęcie produktu
jest sprawdzany lokalnie przez EasyOCR na karcie graficznej (bez API i limitów; opcjonalnie przez Gemini), klatki co ~0,5 s: nałożone napisy, znaki wodne, @nicki, naklejki z tekstem są
**usuwane przez inpainting** (tło odtworzone z otoczenia — nie blur). Tekst fizycznie na produkcie zostaje.
Gemini sprawdza wynik, a resztki dostają drugi, szerszy przebieg. Czysta kopia zapisuje się w
`products/<id>/media/_bez-napisow/` (z `index.json`) i jest używana w kolejnych przebiegach, dopóki oryginał się nie zmieni.

Wymaga pakietów z `python/requirements-media.txt` (OpenCV, EasyOCR, PyTorch): `python -m pip install -r python/requirements-media.txt`.
Kolejność metod: **przycięcie** (gdy napis jest tylko przy krawędzi kadru — zero śladów), **LaMa** (AI dorysowuje tło;
wymaga PyTorch, najlepiej wersji CUDA na karcie NVIDIA; model ~200 MB pobiera się sam), a dopiero w ostateczności OpenCV.

### Montaż: presety stylu (różne filmy tego samego produktu)

Każdy film produktu dostaje inny preset (`src/shared/presets.ts`): **agresywny**, **storytelling**, **ugc**,
**energiczny**, **minimal** — inny rytm cięć, ruch kamery (m.in. `handheld`), przejścia (m.in. `swipe`, `glitch`),
styl i pozycja napisów oraz schemat otwarcia. Agent montażu dostaje swój preset, opisy z `media.json` i listę muzyki;
plan (preset, ujęcia od–do z ruchem i przejściem, wyróżnione słowa, muzyka, uzasadnienie) zapisuje się w
`output/<produkt>/timeline/timeline_N.json`. Filmy jednego produktu nie zaczynają się od tego samego ujęcia
i — gdy w `assets/music/` są co najmniej 2–3 utwory — mają różną muzykę.

Strefa bezpieczna: napisy, tytuł i CTA omijają górne 12% i dolne 20% kadru. QA po renderze sprawdza dodatkowo,
czy pierwsze ujęcie zaczyna się w 0 s i czy obraz nigdzie nie stoi ≥ 4 s (ffmpeg `freezedetect`).

### Silnik agentów: Free Claude Code (FCC)

Agenci (skrypty, walidator, montaż, opisy) to procesy Claude Code w trybie headless. Rdzeń korzysta z
[free-claude-code](https://github.com/alishahryar1/free-claude-code). To lokalny proxy, który kieruje Claude Code do darmowych
lub tanich modeli (NVIDIA NIM, OpenRouter, Groq, lokalne LM Studio/Ollama itd.).

1. Zainstaluj FCC (instalator jest interaktywny, wybierz przynajmniej **Claude Code**). W PowerShell:
   ```powershell
   & ([scriptblock]::Create((irm "https://raw.githubusercontent.com/Alishahryar1/free-claude-code/main/scripts/install.ps1")))
   ```
2. Uruchom **Free Claude Code** z menu Start. Otworzy się Admin UI.
3. W **Providers** dodaj klucz providera (np. NVIDIA NIM z build.nvidia.com). W **Model Config** wybierz model i kliknij **Apply**.
   Do polskich tekstów wybierz możliwie mocny model, bo jakość skryptów zależy od niego wprost. Ustaw też **Fallback Models**.
4. Sprawdź, czy agenci działają:
   ```bash
   npm run agents:test
   ```

Pipeline sam znajduje komendę agenta: `config.json → agents.command: "auto"` próbuje kolejno `fcc-claude`, potem `claude`.
Możesz wymusić konkretną (`"command": "fcc-claude"`) albo wybrać model (`agents.model`, przekazywany jako `--model`).

**Model per rola agenta** (`agents.models`): domyślnie autor skryptów dostaje `opus`, walidator `haiku`, a montaż i opisy `sonnet`.
FCC kieruje te poziomy do providerów ustawionych w Admin UI → Model Config (`MODEL_OPUS`, `MODEL_SONNET`, `MODEL_HAIKU`).
Poziom bez przypisanego modelu używa głównego `MODEL`. Dzięki temu najmocniejszy model (np. przez ChatGPT OAuth) pisze skrypty, a szybki lub tani tylko je sprawdza.
Łańcuch awaryjny ustawiasz w **Fallback Models**: gdy provider padnie albo trafi na limit, FCC przechodzi do następnego.

**Dlaczego `claude -p` jako subprocesy, a nie Claude Agent SDK.** Wybrałem CLI, bo działa stabilniej z FCC.
- FCC dostarcza launcher `fcc-claude`, czyli ten sam binarny Claude Code z ustawionym środowiskiem proxy. CLI jest więc oficjalnie wspieraną ścieżką FCC. Agent SDK wymagałby ręcznego ustawiania `ANTHROPIC_BASE_URL` i tokenu proxy oraz pilnowania, żeby SDK nie sięgało po inne poświadczenia.
- Równoległość z CLI jest prosta i odporna. Każdy agent to osobny proces z własnym timeoutem, a awaria jednego (zawieszenie, crash modelu) nie kładzie pozostałych ani głównego procesu. Pula w `src/core/retry.ts` ogranicza współbieżność (`agents.parallel`).
- Agenci nie potrzebują narzędzi (`--tools ""`, cały kontekst jest w prompcie), więc SDK nie daje tu przewagi. Wynik zwraca `--output-format json`, a JSON odpowiedzi jest wyciągany odpornie na „gadanie” modelu.
- Prompt idzie przez stdin, a system prompt z pliku (`--system-prompt-file`). Na Windows nie ma więc problemów z cytowaniem długich argumentów.
- `--json-schema` (structured output) jest dostępne przez `agents.useJsonSchema: true`. Domyślnie jest wyłączone, bo nie każdy model za FCC je obsługuje.

---

## 2. Produkty (wejście)

`products/<nazwa>.json` + materiały w `products/<nazwa>/media/` (jpg/png/webp/svg/mp4/mov/webm):

```json
{
  "nazwa": "Lampa projektor zachodu słońca",
  "link": "https://twojsklep.pl/produkt/lampa",
  "opis": "…",
  "cechy": ["…", "…"],
  "cena": "79 zł",
  "grupa_docelowa": "…",
  "media": "products/przyklad-lampka/media"
}
```

Nazwy plików mediów są opisem dla agenta montażu (np. `03-poswiata-na-scianie.mp4`), więc nazywaj je opisowo.
Przykładowy produkt `przyklad-lampka` ma placeholdery SVG. Podmień je na prawdziwe zdjęcia i wideo.

---

## 3. Etapy

### Etap 1: skrypty (5 agentów równolegle + walidator)
- Każdy film dostaje inny kąt narracji i koncept hooka (`config.json → scripts.angles`): problem→rozwiązanie, historia osobista, ciekawostka, stary vs nowy sposób, „nie wiedziałem, że to istnieje”.
- Agent najpierw ocenia produkt pod organiczny dropshipping (wow-efekt, demonstracja, problem, łatwość pokazania, marża), potem pisze wyłącznie tekst lektora.
- Walidacja ma dwie warstwy:
  1. Automat: 90–160 słów, brak nawiasów, emoji i fraz typu „na ekranie”, każda liczba musi występować w danych produktu.
  2. Agent walidujący (szósty, lekki): naturalność, brak instrukcji wizualnych, brak zmyślonych faktów, czy skrypt sprzedaje.
- Odrzucony skrypt wraca do autora z listą problemów, maksymalnie 2 poprawki (`scripts.maxRewrites`). Skrypt, który nie przejdzie, kończy jako `E_SCRIPT_INVALID`.
- Wyjście: `output/<p>/scripts/script_N.json` (`hook`, `tekst`, `liczba_slow`, `szacowany_czas_s`, `kat_narracji`, `ocena_produktu`).

Prompty: `prompts/script-writer.*.md`, `prompts/script-validator.*.md`.

### Etap 2: voiceover (warstwa TTS z wieloma providerami)
Moduł `src/tts/` ma jeden interfejs:
```ts
synthesize(text, { outPath, voiceConfig? }) → { audioPath, wordTimestamps, meta }
```
Providery są próbowane w kolejności `config.json → tts.providers`:

| provider | status | uwagi |
|---|---|---|
| `elevenlabs-web` | **nieaktywny (celowo)** | patrz „Ograniczenia ElevenLabs” niżej |
| `edge-tts` | ✅ działa, domyślny | darmowe głosy neuronowe Microsoft (`pl-PL-MarekNeural`, `pl-PL-ZofiaNeural`), natywne timestampy słów (`WordBoundary`) |
| `local-xtts` | opcjonalny | XTTS-v2 na GPU, timestampy przez faster-whisper. **Licencja niekomercyjna**, patrz niżej |
| `elevenlabs-api` | opcjonalny, poza domyślną listą | oficjalne API z kluczem jednego, własnego konta |

Logika wyboru:
- Provider niedostępny (brak zależności lub konfiguracji, ograniczenie usługi) jest pomijany do końca przebiegu.
- Błędy przejściowe (sieć, 5xx): ograniczone retry z backoffem (`tts.maxRetries`, `tts.retryBaseMs`).
- Błędy uwierzytelniania, limitu albo konfiguracji: bez ponawiania, od razu następny provider.
- Wyniki: `output/<p>/audio/voice_N.mp3` + `voice_N.json`. Zapis jest atomowy (plik tymczasowy + rename), istniejących wyników nie nadpisuje, a niedokończone pliki po awarii są odkładane jako `*.incomplete-*`.
- Statystyki generowania per provider/konto: `logs/tts-usage.json` (bez sekretów).

**Format timestampów** (wspólny dla wszystkich providerów, konsumowany przez napisy w Remotion):
```json
{
  "version": 1, "provider": "edge-tts", "voice": "pl-PL-MarekNeural",
  "text": "…", "durationMs": 33240,
  "timestampSource": "native | whisper | estimated",
  "words": [ { "word": "Słuchaj,", "startMs": 100, "endMs": 760 } ]
}
```
Słowa są zawsze mapowane na słowa skryptu, więc napisy mają pisownię i interpunkcję ze skryptu. Gdy silnik nie podaje timestampów,
system próbuje wyrównania faster-whisper (`python/align.py`), a w ostateczności szacuje je proporcjonalnie (`estimated`, z ostrzeżeniem w logu).

**Konfiguracja Edge TTS:** `tts.voice.edge-tts` → `voice`, `rate` (np. `+8%`), `pitch`. Wymaga `pip install edge-tts`.
To nieoficjalne użycie usługi „Czytaj na głos” z przeglądarki Edge. Działa bez konta, ale Microsoft może je zmienić lub ograniczyć bez ostrzeżenia.

**Lokalny TTS (`local-xtts`):**
- Instalacja: najpierw PyTorch z CUDA (`pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu124`), potem `pip install -r python/requirements-local.txt`.
- Próbka głosu: 6–15 s czystej polskiej mowy w `assets/voice/reference_pl.wav` (własny głos albo głos, na który masz zgodę).
- GPU: XTTS-v2 potrzebuje ok. 4 GB VRAM, faster-whisper `small` ok. 1 GB. RTX 4060 8 GB wystarcza. Pierwsze uruchomienie pobiera ok. 2 GB modelu.
- **Licencja: wagi XTTS-v2 są na Coqui Public Model License (tylko użycie niekomercyjne).** Filmy sprzedażowe to użycie komercyjne, więc bez komercyjnej licencji nie używaj tego providera do publikowanych filmów. Do testów i prywatnie jest OK. Dlatego stoi za `edge-tts` na liście.

**Ograniczenia ElevenLabs (logowanie przez konto vs API).** Sprawdziłem dostępne mechanizmy. ElevenLabs uwierzytelnia programowe TTS
wyłącznie kluczem API (nagłówek `xi-api-key`) i ten sam klucz służy do integracji z usługami zewnętrznymi.
Nie ma wspieranego logowania kontem ani OAuth dla aplikacji zewnętrznych. Generowanie przez sesję przeglądarki wymagałoby:
- przejęcia ciasteczek lub tokenu sesji i odpytywania wewnętrznych endpointów aplikacji webowej (niestabilne i niewspierane),
- automatycznego dostępu poza API, który warunki ElevenLabs ograniczają,
- a w połączeniu z rotacją wielu kont po wyczerpaniu limitu byłoby to obchodzenie limitów per konto.

Dlatego `elevenlabs-web` zgłasza ograniczenie i pozostaje nieaktywny, a system przechodzi do `edge-tts`.
Najbliższa działająca alternatywa to provider `elevenlabs-api` z kluczem **jednego, własnego** konta (`ELEVENLABS_API_KEY` w `.env`, `voiceId` w configu, dopisz `"elevenlabs-api"` do `tts.providers`).
Przed generowaniem sprawdza pozostały limit znaków, pobiera timestampy znakowe i zamienia je na słowa.
Dodawanie kolejnych kont w celu sumowania darmowych limitów nie jest wspierane.
Jeśli masz płatny plan zespołowy z kilkoma stanowiskami, użyj jednego klucza tego workspace’u.

**Test providerów:**
```bash
npm run tts:test
```
Generuje ok. 10-sekundową próbkę dla każdego działającego providera do `output/_tts-test/<data>/`. Raportuje czas generowania,
długość audio, źródło timestampów i wyraźnie oznacza providery, których nie udało się uruchomić (z powodem).

### Etap 3: wideo w Remotion (5 agentów montażu równolegle)
- Wspólne komponenty są raz, w `src/shared/`: `Captions` (napisy słowo po słowie, style `pop`/`karaoke`/`box`), `MediaClip` (zoomy, panoramy, „punch”, przejścia cut/fade/slide/zoom/whip, rozmyte tło dla `contain`), `Background` (ścieżka wizualna, muzyka ściszona pod głos z fade in/out), `Cta` (ekran CTA z nazwą sklepu + tablica hooka).
- Kompozycja: `src/remotion/ProductVideo.tsx`, 1080x1920, 30 fps, długość = audio + `video.tailMs`.
- **Każdy z 5 agentów montuje jeden film**, ale nie pisze kodu React. Projektuje `timeline_N.json`: które ujęcie przy którym zdaniu, ruch kamery, przejście, słowa do wyróżnienia, tablica hooka, treść CTA i moment jego wejścia. Kod pisany przez model przy każdym filmie psułby się przy kompilacji, a tak kreatywne decyzje są per film, a render zawsze działa. Timeline jest normalizowany: tylko istniejące pliki, pełne pokrycie czasu, cięcia na początkach słów, ujęcia 0,6–3,5 s, bez powtórzeń pod rząd. Gdy agent zawiedzie, wchodzi deterministyczny montaż awaryjny.
- Render: jeden bundle na produkt, `video.renderParallel` filmów naraz (render jest ciężki dla CPU, więc nie 5 naraz). Wyjście: `output/<p>/video/video_N.mp4`.
- **QA po renderze (ffprobe):** rozdzielczość, fps, obecność ścieżki audio, długość = audio + ogon (tolerancja `video.durationToleranceMs`). Wadliwy plik jest renderowany ponownie, maksymalnie 2 razy (`video.maxRerenders`).
- Muzyka: dowolne pliki z `assets/music/` (mp3/wav/m4a/ogg), losowany jeden na produkt. Wrzucaj tylko muzykę bez praw autorskich lub z licencją na użycie komercyjne w social media.
- Podgląd kompozycji: `npm run studio`.

Prompt montażu: `prompts/video-editor.*.md`.

### Etap 4: publikacja
- Moduły: `src/publishers/{tiktok,facebook,youtube,instagram}.ts`.
- Opisy i hashtagi pisze Claude osobno pod każdą platformę (`prompts/captions.*.md`), zapisywane w `output/<p>/captions/`. Gdy agent zawiedzie, użyte zostaną proste opisy awaryjne.
- **Rozłożenie w czasie:** każda platforma ma własną kolejkę ze slotami co `publish.spacing.minHours`–`maxHours` (domyślnie 2–3 h, losowo). Kolejka trzyma ciągłość między przebiegami.
- Retry z backoffem dla błędów przejściowych i limitów. Błędy uwierzytelniania i trwałe odrzucenia nie są ponawiane.
- ID opublikowanych postów: `output/<p>/published.json`.
- `--dry-run`: generuje opisy i harmonogram (`output/<p>/publish-plan.dryrun.json`), niczego nie wysyła i nie zmienia kolejki.
- `--approve`: przed zaplanowaniem pokazuje filmy (kąt, hook, plik) i pyta, które opublikować.
- `npm start` po zaplanowaniu zostaje uruchomiony i publikuje według harmonogramu (`publish.waitForSchedule`). Ctrl+C jest bezpieczne, bo stan jest zapisany.
  Alternatywa: `npm start -- --no-wait`, a potem co 15–30 min `npm run publish:worker -- --no-wait` z Harmonogramu zadań Windows.

---

## 3a. Panel GUI (Dropship Studio)

```bash
npm run gui
```

Otwórz **http://localhost:4000**. Serwer nasłuchuje wyłącznie na `127.0.0.1`, odrzuca inne nagłówki `Host` (ochrona przed DNS rebinding)
i żądania zmieniające dane bez nagłówka `X-Dropship` (ochrona CSRF). Do przeglądarki nie trafiają żadne klucze ani tokeny,
tylko status „ustawione/brak” i maskowane końcówki. Przy pierwszym starcie (i po zmianach w `src/gui/web`) panel sam się zbuduje (vite).

Panel **opakowuje** istniejący pipeline: uruchamia `src/cli/start.ts` i `publish-worker` jako procesy potomne, korzysta z tych samych
plików (`config.json`, `state.json`, `prompts/`, `products/`, `output/`). `npm start` działa dalej bez GUI.
`state.json` jest chroniony blokadą międzyprocesową, więc GUI, pipeline i worker mogą zapisywać go jednocześnie.

**Jak to działa pod spodem:** pipeline emituje zdarzenia (`src/core/events.ts`) do `logs/events/<run>.jsonl`, a uruchomiony z GUI także na stdout.
Agenci startują z `--output-format stream-json --include-partial-messages`, więc tekst, rozumowanie (jeśli model je zwraca) i kroki narzędzi
płyną na żywo. Pełny zapis każdej próby agenta trafia do `logs/agents/<run>/`. Serwer (`src/gui/server/`, Fastify) przekazuje zdarzenia do przeglądarki przez SSE.

### Co gdzie jest
| zakładka | co robi |
|---|---|
| **Pipeline** | START / STOP / WZNÓW (Enter = START), wybór produktu i liczby filmów, wyraźny przełącznik **DRY-RUN**, przełącznik **„Publikuj filmy po renderze”** (nadpisuje `publish.autoAfterRender` na ten przebieg, opcja „zapisz jako domyślne”), **Zatwierdzanie** (`--approve`). Diagram etapów START → Skrypty → Voiceover → Montaż i render → Publikacja, każdy film to osobny kafel ze statusem na żywo (czeka / myśli / pisze / waliduje / poprawka / gotowe / błąd), modelem, czasem, tokenami i numerem próby. Pasek postępu, podsumowanie, porównanie 5 skryptów obok siebie. |
| **Panel agenta** (klik w kafel) | Zakładki: *Output na żywo* (oś czasu: tekst, rozumowanie, narzędzia, wynik walidacji, błędy), *Prompt / instrukcja* (edytor), *Wynik końcowy* (np. tekst lektora z licznikiem słów i czasem), *Historia prób*, *Surowe logi*. Esc zamyka. |
| **Edytor promptów** | CodeMirror z podświetlaniem `{{zmiennych}}` i licznikiem znaków. „Zapisz” (Ctrl+S), „Zapisz i uruchom ponownie” (tylko ten film, od etapu tej roli, dry-run), „Przywróć domyślny” (`prompts/.defaults/`). Każdy zapis to wersja w `prompts/.versions/<plik>/` z opisem, podgląd różnic i cofnięcie jednym kliknięciem. Pole **„Dopisek na ten przebieg”**: jednorazowa instrukcja doklejana do promptu roli przy najbliższym uruchomieniu (`.cache/run-notes.json`, zużywana i kasowana przez pipeline). Wybór modelu dla roli zapisuje się do `config.json → agents.models`. |
| **Filmy** | Galeria z odtwarzaczem 9:16, wynik QA (ffprobe), status per platforma, „Zatwierdź do publikacji” / „Odrzuć” (tryb `--approve`), „Opublikuj teraz” (wybór platform + potwierdzenie), „Wyrenderuj ponownie” (ten sam montaż, nowy render + QA, stary plik do `_archiwum`). Każdy nieopublikowany film pokazuje powód i ścieżkę: „Otwórz folder”, „Skopiuj ścieżkę”, „Odtwórz”. |
| **Głos** | Stan providerów TTS (kolejność, powód niedostępności, limity), zużycie z `logs/tts-usage.json`, maskowana końcówka klucza `elevenlabs-api`, odsłuch voiceoverów, szybki test (`tts:test`). |
| **Publikacja** | Kolejka z harmonogramem, status i token per platforma, ostrzeżenia (np. „aplikacja bez audytu TikToka publikuje jako prywatne”, „token YouTube wygaśnie za X dni”), ponów / anuluj, „Harmonogram w tle” (co minutę publikuje potwierdzone posty, których czas nadszedł). |
| **Produkty** | Kreator „Dodaj produkt”, edycja, duplikowanie, usuwanie (do `products/_archiwum`, nie na stałe), drag & drop klipów, opis „Co jest na tym klipie”, zmiana nazwy pliku na opisową, ostrzeżenia, „Uruchom pipeline dla tego produktu”. |
| **Ustawienia** | Cały `config.json` jako formularz z opisami (agenci i modele, skrypty, głos, wideo, publikacja, ścieżki), „Przywróć domyślne” (`config.default.json`), informacja o niezapisanych zmianach, status kluczy `.env` (tylko tak/nie), test połączenia z FCC. |
| **Logi** | Filtrowany strumień zdarzeń: poziom, moduł, wyszukiwanie, bieżący lub archiwalny przebieg. |

Dźwięki przy zakończeniu przebiegu i błędach można wyłączyć w lewym dolnym rogu. Powiadomienia pokazują się w prawym dolnym rogu.

### Produkt jako folder (format GUI)
```
products/<nazwa>/produkt.json   nazwa, link, cena, grupa_docelowa, cechy[], media
products/<nazwa>/opis.txt       opis własnymi słowami: główne źródło faktów dla agentów skryptów
products/<nazwa>/media.json     { "plik.mp4": "co jest na tym klipie" }, z tego korzysta agent montażu
products/<nazwa>/media/         klipy i zdjęcia
```
Stary format `products/<nazwa>.json` dalej działa. Pierwszy zapis z GUI przenosi go do folderu, a stary plik trafia do `products/_archiwum`.
Panel ostrzega, gdy produkt nie ma klipów, opis ma mniej niż ok. 300 znaków albo plik ma nieopisową nazwę (np. `IMG_1234.mp4`).

### Przełącznik publikacji i pewność, że nic nie zniknie
- `config.json → publish.autoAfterRender` (GUI: „Publikuj filmy po renderze”). CLI: `--publish` / `--no-publish` nadpisuje na jeden przebieg.
- **OFF:** pipeline kończy na renderze. W `state.json` film dostaje znacznik `unpublished`, a panel pokazuje kartę „Film gotowy, NIE został opublikowany. Plik jest tutaj: …” z przyciskami.
- **Per platforma:** `publish.platforms.<p>.auto = false` oznacza, że ta platforma jest tylko ręczna („Opublikuj teraz”), nawet gdy reszta leci automatycznie.
- **Błąd publikacji** (brak tokenu, limit, odrzucenie): film zostaje na dysku, panel pokazuje powód i ścieżkę, a „Ponów” jest w zakładce Publikacja.
- **Tryb live z GUI:** posty zaplanowane przez przebieg uruchomiony z panelu czekają na potwierdzenie (okno z listą filmów i platform) przed pierwszą publikacją. Przebiegi z CLI (`npm start`) działają jak dotąd.

### Uruchamianie pojedynczego agenta lub filmu
GUI korzysta z nowych flag CLI, których możesz też używać ręcznie:
```bash
npm start -- --product przyklad-lampka --videos 2 --redo script
```
`--videos 1,3` przetwarza tylko te filmy. `--redo script|voice|video|render|captions` resetuje je od danego etapu w `state.json`,
a poprzednie pliki przenosi do `output/<produkt>/_archiwum/<data>/`. Reszta filmów zostaje nietknięta.

### Ograniczenia, które warto znać
- **Rozumowanie (thinking):** panel pokazuje tylko to, co provider faktycznie zwraca w strumieniu. Część modeli za FCC nie zwraca bloków „thinking”. Wtedy panel pisze to wprost i pokazuje sam tekst odpowiedzi.
- **Nazwa modelu na kaflu:** pochodzi z odpowiedzi providera. Przez FCC bywa to alias poziomu Claude (np. `claude-opus-…`), a nie nazwa modelu upstream. Faktyczne przypisanie poziom → model widać w Admin UI FCC (Model Config).
- **Zużycie znaków per klucz ElevenLabs:** jest tylko jeden oficjalny klucz (`elevenlabs-api`). Wiele kont nie jest wspieranych (patrz Etap 2), więc panel pokazuje statystyki per provider/konto z `logs/tts-usage.json` i limit z API, jeśli klucz jest ustawiony.
- **Publikacja w tle** działa, gdy panel jest uruchomiony. Bez panelu użyj `npm run publish:worker` (np. z Harmonogramu zadań Windows).

## 4. Autoryzacja platform (krok po kroku)

Tokeny są zapisywane **poza repozytorium**, w `%USERPROFILE%\.dropship-secrets\` (zmienisz to przez `SECRETS_DIR` w `.env`). Tokeny nie trafiają do logów, bo logger maskuje sekrety.

### TikTok: `npm run auth:tiktok`
1. developers.tiktok.com → **Manage apps → Create app**. Dodaj produkty **Login Kit** i **Content Posting API**.
2. W Content Posting API włącz **Direct Post**. Zakresy: `user.info.basic`, `video.publish`, `video.upload`.
3. Redirect URI: TikTok wymaga statycznego adresu **https** (localhost nie przejdzie). Wpisz np. stronę swojego sklepu `https://twojsklep.pl/tiktok-callback` i dokładnie ten sam adres w `TIKTOK_REDIRECT_URI`. Skrypt poprosi o wklejenie adresu, na który trafisz po logowaniu (kod jest w parametrze `code`).
4. `.env`: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_REDIRECT_URI`.
5. Odświeżanie: access token ważny 24 h, odświeżany automatycznie. Refresh token ważny 365 dni, potem trzeba ponownie się zalogować.
6. ⚠️ **Wymaga ręcznej akceptacji:** dopóki aplikacja nie przejdzie **audytu TikToka**, Direct Post publikuje tylko jako **prywatne** (`SELF_ONLY`, ustawione domyślnie w configu), z limitem kont i postów. Po audycie zmień `publish.platforms.tiktok.privacyLevel` na `PUBLIC_TO_EVERYONE`. Alternatywa bez audytu: `mode: "inbox"`, wtedy film trafia do skrzynki w aplikacji TikTok, a publikację kończysz jednym kliknięciem.

### Facebook (Reels na stronę): `npm run auth:facebook`
1. developers.facebook.com → **Create app** (typ Business). Dodaj **Facebook Login for Business**.
2. Valid OAuth Redirect URI: `http://localhost:8765/callback` (w trybie deweloperskim localhost jest dozwolony). Wpisz go też w `META_REDIRECT_URI`.
3. Uprawnienia: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`.
4. `.env`: `META_APP_ID`, `META_APP_SECRET`.
5. Skrypt wymienia token na długoterminowy, pozwala wybrać stronę i zapisuje **token strony**, który nie wygasa (dopóki nie zmienisz hasła lub nie cofniesz dostępu).
6. ⚠️ **Ręczna akceptacja:** dla własnych stron, gdy jesteś administratorem aplikacji, wystarczy tryb deweloperski (Standard Access). Publikacja w imieniu cudzych stron wymaga **App Review** i **weryfikacji firmy (Business Verification)**.

### Instagram (Reels, konto firmowe/twórcy): `npm run auth:instagram`
1. Konto IG przełącz na **Firmowe** lub **Twórca** i **połącz ze stroną Facebook**.
2. Ta sama aplikacja Meta co wyżej, dodatkowe uprawnienia: `instagram_basic`, `instagram_content_publish`.
3. Jedno logowanie zapisuje token i dla Facebooka, i dla Instagrama.
4. Upload idzie przez **resumable upload** Graph API, więc nie trzeba hostować pliku pod publicznym URL. Przed publikacją system sprawdza dzienny limit publikacji (`content_publishing_limit`).
5. ⚠️ Jak wyżej: App Review jest potrzebne tylko poza kontami z rolą w aplikacji.

### YouTube (Shorts): `npm run auth:youtube`
1. console.cloud.google.com → nowy projekt → włącz **YouTube Data API v3**.
2. **OAuth consent screen**: typ External, zakresy `youtube.upload`, `youtube.readonly`, dodaj siebie jako **test user**.
3. **Credentials → Create OAuth client ID → Desktop app**. `.env`: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
4. Logowanie przez przekierowanie na `http://127.0.0.1:8766`. Refresh token jest odświeżany automatycznie.
5. ⚠️ **Ręczna akceptacja / ograniczenia:**
   - Dopóki aplikacja jest w statusie **Testing**, refresh token wygasa po **7 dniach**. Opublikuj aplikację (In production), żeby tego uniknąć.
   - Filmy wgrane przez **niezweryfikowany projekt API** (utworzony po 28.07.2020) są **blokowane jako prywatne**, dopóki projekt nie przejdzie **audytu YouTube API Services** (formularz audytu/zgodności). System zapisze wtedy notatkę w `published.json`.
   - Dzienny limit quota projektu (domyślnie 10 000 jednostek) mieści tylko kilka uploadów dziennie. Sprawdź zużycie w Google Cloud Console.
   - Short = pionowe wideo ≤ 3 min. Tytuł dostaje `#Shorts`, a film flagę `containsSyntheticMedia: true` (lektor jest syntetyczny).

---

## 5. Konfiguracja

`config.json` zawiera wszystkie ustawienia: `shopName`, `videosPerProduct`, agentów (`agents.*`), kąty narracji i limity słów (`scripts.*`),
głosy i kolejność providerów TTS (`tts.*`), parametry wideo (`video.*`, w tym kolor akcentu, głośność muzyki, równoległość renderu),
platformy włączone/wyłączone i odstępy (`publish.*`).
`.env` zawiera wyłącznie dane aplikacji OAuth i opcjonalny klucz ElevenLabs. Szablon: `.env.example`.

## 6. Wznawianie, logi, błędy

- `state.json` przechowuje stan każdego kroku każdego filmu. Po awarii `npm start` pomija gotowe kroki i kontynuuje. Kroki przerwane w trakcie wracają do kolejki.
- `--retry-failed` daje nieudanym krokom (także publikacjom) kolejną szansę.
- Żeby wygenerować dany film od nowa, usuń jego plik z `output/` i wpis w `state.json`.
- Logi: konsola + `logs/run-*.log`, `logs/publish-*.log`, `logs/tts-usage.json`.
- Kody błędów: `E_CONFIG`, `E_PRODUCT`, `E_AGENT_SPAWN`, `E_AGENT_TIMEOUT`, `E_AGENT_OUTPUT`, `E_SCRIPT_INVALID`, `E_TTS_*`, `E_RENDER`, `E_QA`, `E_AUTH`, `E_PUBLISH`, `E_PUBLISH_RATE_LIMIT`.
- Na końcu przebiegu jest podsumowanie: ile skryptów, audio i filmów powstało, ile opublikowano na każdej platformie, ile czeka w kolejce i lista błędów.

## 7. Komendy

| komenda | opis |
|---|---|
| `npm start` | cały pipeline (flagi: `--product`, `--count`, `--videos`, `--redo`, `--dry-run`, `--approve`, `--no-wait`, `--publish`/`--no-publish`, `--retry-failed`) |
| `npm run publish:worker` | przetwarza kolejkę publikacji (`--no-wait`, `--retry-failed`) |
| `npm run tts:test` | test providerów TTS |
| `npm run agents:test` | test silnika agentów (FCC / Claude Code) |
| `npm run auth:tiktok` / `auth:facebook` / `auth:youtube` / `auth:instagram` | logowanie OAuth |
| `npm run gui` | panel webowy http://localhost:4000 |
| `npm run studio` | podgląd kompozycji w Remotion Studio |
| `npm run assets:sample` | placeholdery + muzyka do testów |

## 8. Znane ograniczenia (wprost)

1. **ElevenLabs bez API:** brak wspieranego mechanizmu, provider jest nieaktywny (szczegóły w Etapie 2). Alternatywy: `edge-tts` (domyślnie) lub `elevenlabs-api` z kluczem własnego konta.
2. **TikTok:** bez audytu aplikacji filmy są tylko prywatne. Alternatywa: tryb `inbox`.
3. **YouTube:** bez audytu projektu API filmy są prywatne. W statusie Testing refresh token działa 7 dni.
4. **Jakość skryptów** zależy od modelu wybranego w FCC. Słabsze darmowe modele częściej łamią zasady, co wyłapie walidator. Skrypt odrzucony 3 razy kończy się błędem, a nie publikacją.
5. **edge-tts** to nieoficjalne użycie usługi Microsoft i może przestać działać. Wtedy włącz inny provider.
6. **XTTS-v2** ma licencję niekomercyjną.
7. Agent montażu widzi materiały tylko po nazwach plików, nie ogląda obrazów. Opisowe nazwy plików znacząco poprawiają dopasowanie ujęć.
