/** Model choices for agent roles. "claude:" = plain Claude Code on your own Claude subscription; the rest go through FCC. */
export const MODEL_OPTIONS: Array<[string, string]> = [
  ['claude:opus', 'Claude Opus — Twoja subskrypcja Claude'],
  ['claude:sonnet', 'Claude Sonnet — Twoja subskrypcja Claude'],
  ['claude:haiku', 'Claude Haiku — Twoja subskrypcja Claude'],
  ['anthropic/openai/gpt-6-luna', 'ChatGPT · gpt-6-luna (FCC, OAuth)'],
  ['anthropic/openai/gpt-5.6-terra', 'ChatGPT · gpt-5.6-terra (FCC, OAuth)'],
  ['anthropic/openai/gpt-5.6-luna', 'ChatGPT · gpt-5.6-luna (FCC, OAuth)'],
  ['opus', 'FCC poziom opus (Model Config)'],
  ['sonnet', 'FCC poziom sonnet (Model Config)'],
  ['haiku', 'FCC poziom haiku (Model Config)'],
  ['', 'FCC domyślny MODEL (np. Nemotron z NVIDIA NIM)'],
];
