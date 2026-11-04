import { PipelineError, ErrorCode } from '../core/errors.js';

/**
 * OpenAI-compatible chat completions (streaming). Used for Kimi (Moonshot AI): "kimi:<model>",
 * key KIMI_API_KEY (or MOONSHOT_API_KEY) in .env, base URL KIMI_BASE_URL (default https://api.moonshot.ai/v1).
 */
export const kimiKey = () => process.env.KIMI_API_KEY?.trim() || process.env.MOONSHOT_API_KEY?.trim() || '';
export const kimiBase = () => (process.env.KIMI_BASE_URL?.trim() || 'https://api.moonshot.ai/v1').replace(/\/+$/, '');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface CompatResult {
  text: string;
  model: string;
  usage: { inputTokens: number; outputTokens: number };
  thinking: boolean;
}

export async function compatGenerate(
  opts: { base: string; key: string; model: string; system: string; prompt: string; json: boolean; timeoutMs: number; name: string; label: string },
  cb: { onText: (t: string) => void; onThinking: (t: string) => void },
): Promise<CompatResult> {
  if (!opts.key) throw new PipelineError(ErrorCode.AGENT_SPAWN, `${opts.name}: brak klucza API dla ${opts.label} w .env`, false);
  let useJson = opts.json;
  for (let attempt = 0; ; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), opts.timeoutMs);
    try {
      const r = await fetch(`${opts.base}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${opts.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: opts.model,
          stream: true,
          stream_options: { include_usage: true },
          messages: [{ role: 'system', content: opts.system }, { role: 'user', content: opts.prompt }],
          ...(useJson ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: ac.signal,
      });
      if (!r.ok) {
        const t = await r.text();
        if (r.status === 400 && useJson && /response_format|json_object/i.test(t)) {
          useJson = false; // model without JSON mode: the prompt still asks for JSON only
          continue;
        }
        if ((r.status === 429 || r.status >= 500) && attempt < 3) {
          await sleep(8000 * (attempt + 1));
          continue;
        }
        if (r.status === 401 || r.status === 403) throw new PipelineError(ErrorCode.AGENT_SPAWN, `${opts.name}: ${opts.label} odrzuca klucz (HTTP ${r.status}): ${t.slice(0, 200)}`, false);
        if (r.status === 402 || /insufficient|balance|quota|recharge/i.test(t)) throw new PipelineError(ErrorCode.AGENT_SPAWN, `${opts.name}: ${opts.label}: brak środków na koncie API (${t.slice(0, 160)})`, false);
        throw new PipelineError(ErrorCode.AGENT_OUTPUT, `${opts.name}: ${opts.label} HTTP ${r.status}: ${t.slice(0, 300)}`);
      }

      let text = '';
      let thinking = false;
      let model = opts.model;
      let usage = { inputTokens: 0, outputTokens: 0 };
      const reader = r.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          let j: any;
          try {
            j = JSON.parse(data);
          } catch {
            continue;
          }
          if (j.model) model = j.model;
          if (j.usage) usage = { inputTokens: j.usage.prompt_tokens ?? 0, outputTokens: j.usage.completion_tokens ?? 0 };
          const d = j.choices?.[0]?.delta ?? {};
          if (typeof d.reasoning_content === 'string' && d.reasoning_content) {
            thinking = true;
            cb.onThinking(d.reasoning_content);
          }
          if (typeof d.content === 'string' && d.content) {
            text += d.content;
            cb.onText(d.content);
          }
        }
      }
      if (!text.trim()) throw new PipelineError(ErrorCode.AGENT_OUTPUT, `${opts.name}: ${opts.label} zwrócił pustą odpowiedź`);
      return { text, model, usage, thinking };
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new PipelineError(ErrorCode.AGENT_TIMEOUT, `${opts.name}: przekroczono ${Math.round(opts.timeoutMs / 1000)}s`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}
