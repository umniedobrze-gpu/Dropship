/**
 * Model choices for agent roles. "gemini:" = Gemini CLI (since 18.06.2026 only with GEMINI_API_KEY, Google ended personal-account login); "claude:" = plain
 * Claude Code on your own Claude subscription; the rest go through FCC (ChatGPT via OAuth etc.).
 */
export const MODEL_OPTIONS: Array<[string, string]> = [
  ['anthropic/openai/gpt-6-luna', 'ChatGPT · gpt-6-luna (FCC, konto ChatGPT)'],
  ['anthropic/openai/gpt-5.6-terra', 'ChatGPT · gpt-5.6-terra (FCC, konto ChatGPT)'],
  ['anthropic/openai/gpt-5.6-luna', 'ChatGPT · gpt-5.6-luna (FCC, konto ChatGPT)'],
  ['gemini:gemini-3.1-pro', 'Gemini 3.1 Pro — Gemini CLI, wymaga GEMINI_API_KEY w .env'],
  ['gemini:gemini-3.5-flash', 'Gemini 3.5 Flash — Gemini CLI, wymaga GEMINI_API_KEY w .env'],
  ['gemini:', 'Gemini (auto) — Gemini CLI, wymaga GEMINI_API_KEY w .env'],
  ['claude:opus', 'Claude Opus — Twoja subskrypcja Claude'],
  ['claude:sonnet', 'Claude Sonnet — Twoja subskrypcja Claude'],
  ['claude:haiku', 'Claude Haiku — Twoja subskrypcja Claude'],
  ['opus', 'FCC poziom opus (Model Config)'],
  ['sonnet', 'FCC poziom sonnet (Model Config)'],
  ['haiku', 'FCC poziom haiku (Model Config)'],
  ['', 'FCC domyślny MODEL (np. Nemotron z NVIDIA NIM)'],
];
