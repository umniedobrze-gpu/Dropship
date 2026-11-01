import { PipelineError, ErrorCode } from '../core/errors.js';

/**
 * Gemini through the official Gemini API with the user's own key (GEMINI_API_KEY in .env,
 * free key from aistudio.google.com/apikey). Used for "gemini:<model>" roles when the key exists —
 * Gemini CLI no longer serves personal Google accounts.
 */
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const geminiKey = () => process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || '';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
/** Used when the chosen model is overloaded (HTTP 503). */
const FALLBACK_MODELS = ['gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'];

export interface GeminiCallbacks {
  onText: (t: string) => void;
  onThinking: (t: string) => void;
}

export interface GeminiResult {
  text: string;
  model: string;
  usage: { inputTokens: number; outputTokens: number };
  thinking: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "Please retry in 41.2s" / RetryInfo.retryDelay "41s" → ms */
function retryDelayMs(body: string): number | null {
  const m = body.match(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/) ?? body.match(/retry in (\d+(?:\.\d+)?)s/i);
  return m ? Math.ceil(parseFloat(m[1]) * 1000) : null;
}

export async function geminiGenerate(opts: { model?: string; system: string; prompt: string; json: boolean; timeoutMs: number; name: string }, cb: GeminiCallbacks): Promise<GeminiResult> {
  const key = geminiKey();
  if (!key) throw new PipelineError(ErrorCode.AGENT_SPAWN, `${opts.name}: brak GEMINI_API_KEY w .env`, false);
  const model = opts.model || DEFAULT_GEMINI_MODEL;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
    generationConfig: {
      ...(opts.json ? { responseMimeType: 'application/json' } : {}),
      thinkingConfig: { includeThoughts: true },
    },
  });

  // Free tier has per-minute limits: wait as long as the API asks (up to ~70 s), max 4 tries.
  for (let attempt = 0; ; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), opts.timeoutMs);
    try {
      const r = await fetch(`${BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body,
        signal: ac.signal,
      });
      if (!r.ok) {
        const t = await r.text();
        if (r.status === 429) {
          const wait = retryDelayMs(t);
          const daily = /per day|PerDay/i.test(t) && (!wait || wait > 70000);
          if (!daily && attempt < 3 && (wait ?? 20000) <= 70000) {
            await sleep((wait ?? 20000) + 1000);
            continue;
          }
          throw new PipelineError(ErrorCode.AGENT_OUTPUT, `${opts.name}: limit darmowego Gemini API wyczerpany dla ${model}${daily ? ' (dzienny)' : ''}. Zmień model tej roli albo spróbuj później.`);
        }
        if (r.status === 400 && /API key not valid|API_KEY_INVALID/i.test(t)) throw new PipelineError(ErrorCode.AGENT_SPAWN, `${opts.name}: klucz GEMINI_API_KEY odrzucony przez Google`, false);
        if (r.status === 403 || r.status === 401) throw new PipelineError(ErrorCode.AGENT_SPAWN, `${opts.name}: Gemini API odmawia dostępu (HTTP ${r.status}): ${t.slice(0, 200)}`, false);
        if (r.status >= 500 && attempt < 4) {
          await sleep(5000 * (attempt + 1));
          continue;
        }
        throw new PipelineError(ErrorCode.AGENT_OUTPUT, `${opts.name}: Gemini API HTTP ${r.status}: ${t.slice(0, 300)}`);
      }

      let text = '';
      let thinking = false;
      let usage = { inputTokens: 0, outputTokens: 0 };
      let modelVersion = model;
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
          let j: any;
          try {
            j = JSON.parse(line.slice(5));
          } catch {
            continue;
          }
          if (j.modelVersion) modelVersion = j.modelVersion;
          if (j.usageMetadata) usage = { inputTokens: j.usageMetadata.promptTokenCount ?? 0, outputTokens: (j.usageMetadata.candidatesTokenCount ?? 0) + (j.usageMetadata.thoughtsTokenCount ?? 0) };
          for (const p of j.candidates?.[0]?.content?.parts ?? []) {
            if (typeof p.text !== 'string') continue;
            if (p.thought) {
              thinking = true;
              cb.onThinking(p.text);
            } else {
              text += p.text;
              cb.onText(p.text);
            }
          }
          const fr = j.candidates?.[0]?.finishReason;
          if (fr && !['STOP', 'MAX_TOKENS'].includes(fr)) throw new PipelineError(ErrorCode.AGENT_OUTPUT, `${opts.name}: Gemini przerwał odpowiedź (${fr})`);
        }
      }
      if (!text.trim()) throw new PipelineError(ErrorCode.AGENT_OUTPUT, `${opts.name}: Gemini zwrócił pustą odpowiedź`);
      return { text, model: modelVersion, usage, thinking };
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new PipelineError(ErrorCode.AGENT_TIMEOUT, `${opts.name}: przekroczono ${Math.round(opts.timeoutMs / 1000)}s`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** One non-streaming multimodal call (images + text) returning the model's text. Retries per-minute limits. */
export async function geminiVision(opts: { model?: string; prompt: string; images: Array<{ mimeType: string; data: Buffer }>; json?: boolean; timeoutMs?: number }): Promise<string> {
  const key = geminiKey();
  if (!key) throw new Error('brak GEMINI_API_KEY');
  let model = opts.model || DEFAULT_GEMINI_MODEL;
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [...opts.images.map((im) => ({ inlineData: { mimeType: im.mimeType, data: im.data.toString('base64') } })), { text: opts.prompt }] }],
    generationConfig: opts.json ? { responseMimeType: 'application/json' } : {},
  });
  for (let attempt = 0; ; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? 180000);
    try {
      const r = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body, signal: ac.signal });
      const t = await r.text();
      if (r.status === 429 && attempt < 3) {
        const wait = retryDelayMs(t) ?? 20000;
        if (wait <= 70000 && !/per day|PerDay/i.test(t)) {
          await sleep(wait + 1000);
          continue;
        }
      }
      if (r.status >= 500 && attempt < 5) {
        // overloaded: wait longer each time, from the 3rd try on use a lighter fallback model
        await sleep(4000 * (attempt + 1));
        if (attempt >= 2) model = FALLBACK_MODELS[(attempt - 2) % FALLBACK_MODELS.length];
        continue;
      }
      if (!r.ok) throw new Error(`Gemini API HTTP ${r.status}: ${t.slice(0, 300)}`);
      const j = JSON.parse(t);
      return (j.candidates?.[0]?.content?.parts ?? []).filter((p: { thought?: boolean; text?: string }) => !p.thought && typeof p.text === 'string').map((p: { text: string }) => p.text).join('');
    } finally {
      clearTimeout(timer);
    }
  }
}
