/**
 * Model choices for agent roles. "gemini:" = Gemini API with GEMINI_API_KEY from .env (free tier: Flash models); "claude:" = plain
 * Claude Code on your own Claude subscription; the rest go through FCC (ChatGPT via OAuth etc.).
 */
export const MODEL_OPTIONS: Array<[string, string]> = [
  ['anthropic/openai/gpt-6-luna', 'ChatGPT · gpt-6-luna (FCC, konto ChatGPT)'],
  ['anthropic/openai/gpt-5.6-terra', 'ChatGPT · gpt-5.6-terra (FCC, konto ChatGPT)'],
  ['anthropic/openai/gpt-5.6-luna', 'ChatGPT · gpt-5.6-luna (FCC, konto ChatGPT)'],
  ['gemini:gemini-3.8-flash', 'Gemini 3.8 Flash — Twój klucz API (darmowy)'],
  ['gemini:gemini-3.5-flash', 'Gemini 3.5 Flash — Twój klucz API (darmowy)'],
  ['gemini:gemini-3.1-flash-lite', 'Gemini 3.1 Flash-Lite — Twój klucz API (darmowy, szybki)'],
  ['gemini:gemini-3.1-pro-preview', 'Gemini 3.1 Pro — tylko płatny klucz API'],
  ['kimi:kimi-k3', 'Kimi K3 — Twój klucz API (Moonshot)'],
  ['claude:claude-opus-4-6', 'Claude Opus 4.6 — Twoja subskrypcja Claude'],
  ['claude:opus', 'Claude Opus (najnowszy) — Twoja subskrypcja Claude'],
  ['claude:sonnet', 'Claude Sonnet — Twoja subskrypcja Claude'],
  ['claude:haiku', 'Claude Haiku — Twoja subskrypcja Claude'],
  ['opus', 'FCC poziom opus (Model Config)'],
  ['sonnet', 'FCC poziom sonnet (Model Config)'],
  ['haiku', 'FCC poziom haiku (Model Config)'],
  ['', 'FCC domyślny MODEL (np. Nemotron z NVIDIA NIM)'],
];
