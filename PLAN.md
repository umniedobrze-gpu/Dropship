# Plan i struktura

## Przepływ `npm start`

```
products/<p>.json ──► [1] SKRYPTY ──► [2] VOICEOVER ──► [3] WIDEO ──► [4] PUBLIKACJA
                      5× agent        warstwa TTS        5× agent        kolejka z odstępami
                      + walidator     (fallback          montażu         TikTok / FB / YT / IG
                      (max 2 popr.)   providerów)        + render + QA
```

Każdy krok każdego filmu ma swój wpis w `state.json`. Po awarii `npm start` wznawia pracę:
gotowe kroki są pomijane, a niedokończone ponawiane.

## Katalogi

```
config.json            wszystkie ustawienia (głos, liczba filmów, odstępy, platformy)
.env                   klucze/aplikacje OAuth (nie commitować)
state.json             stan pipeline’u (wznawianie)
prompts/               prompty agentów (edytowalne)
products/<p>.json      dane produktu
products/<p>/media/    zdjęcia/wideo produktu
assets/music/          muzyka bez praw autorskich
output/<p>/scripts/    script_N.json
output/<p>/audio/      voice_N.mp3 + voice_N.json (timestampy słów)
output/<p>/timeline/   timeline_N.json (decyzje montażowe agenta)
output/<p>/video/      video_N.mp4
output/<p>/published.json
logs/                  logi przebiegów + tts-usage.json
python/                helpery TTS (edge-tts, local XTTS, alignment)
src/
  cli/                 start, publish-worker, tts-test, auth, agents-test
  core/                config, logger, state, produkty, retry, błędy, fs
  agents/              uruchamianie agentów (claude -p / fcc-claude) + parsowanie JSON
  stages/              scripts, voiceover, video, publish
  tts/                 wspólny interfejs + providery
  shared/              komponenty Remotion: napisy, tło, przejścia, CTA, muzyka
  remotion/            root/kompozycja Remotion
  render/              bundle + render + QA (ffprobe)
  publishers/          tiktok, facebook, youtube, instagram
  auth/                OAuth + magazyn tokenów (poza repo)
```

## Etapy budowy (każdy testowany na `products/przyklad-lampka.json`)
1. Skrypty → 2. Voiceover → 3. Remotion → 4. Publikacja (dry-run)
