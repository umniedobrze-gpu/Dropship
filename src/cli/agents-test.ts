import { runAgent, agentCommand } from '../agents/runner.js';

// Smoke test: is the agent engine (fcc-claude / claude) reachable and returning JSON?
const cmd = agentCommand();
console.log(`Komenda agenta: ${cmd}`);
const r = await runAgent<{ ok: boolean; jezyk: string }>({
  name: 'smoke',
  systemPrompt: 'Odpowiadasz wyłącznie jednym obiektem JSON, bez komentarzy.',
  prompt: 'Zwróć {"ok": true, "jezyk": "<nazwa języka po polsku, w którym piszę>"}',
});
console.log('Odpowiedź:', r.data, `(${r.durationMs} ms${r.costUsd ? `, $${r.costUsd.toFixed(4)}` : ''})`);
