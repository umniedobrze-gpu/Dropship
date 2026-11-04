import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig } from '../core/config.js';
import { paths } from '../core/paths.js';
import { ErrorCode, PipelineError } from '../core/errors.js';
import { logger } from '../core/logger.js';
import { emit, runId } from '../core/events.js';
import { safeName } from '../core/fsutil.js';
import { geminiKey, geminiGenerate } from './gemini-api.js';
import { kimiKey, kimiBase, compatGenerate } from './openai-compat.js';

const log = logger('agent');

/**
 * Headless Claude Code agents run as separate `claude -p` processes.
 * With Free Claude Code installed, `fcc-claude` is used instead: it is the same
 * Claude Code binary, launched with the FCC proxy env, so models come from the
 * provider configured in the FCC Admin UI.
 */
let resolved: string | null = null;

function onPath(cmd: string): string | null {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const lines = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // Prefer a real executable over .cmd/.ps1 shims on Windows (no shell needed → no quoting issues).
  return lines.find((l) => /\.exe$/i.test(l)) ?? lines[0] ?? null;
}

export function agentCommand(): string {
  if (resolved) return resolved;
  const cfg = loadConfig().agents;
  const candidates = cfg.command && cfg.command !== 'auto' ? [cfg.command] : cfg.commandCandidates;
  for (const c of candidates) {
    const found = onPath(c);
    if (found) {
      resolved = found;
      log.info(`Silnik agentów: ${c} (${found})`);
      return found;
    }
  }
  throw new PipelineError(ErrorCode.AGENT_SPAWN, `Nie znaleziono żadnej komendy agenta: ${candidates.join(', ')}. Zainstaluj Free Claude Code lub Claude Code.`, false);
}

/**
 * Per-role engine. A model spec "claude:<model>" runs plain Claude Code signed in with
 * your own Claude subscription (claude.ai login), bypassing FCC; anything else goes
 * through the default command (fcc-claude) with --model <spec>.
 */
const DIRECT_PREFIX = 'claude:';
const GEMINI_PREFIX = 'gemini:';
const KIMI_PREFIX = 'kimi:';
let directClaude: string | null = null;
let geminiCmd: { cmd: string; pre: string[] } | null = null;

export type EngineKind = 'fcc' | 'claude' | 'gemini' | 'kimi';
export interface Engine { kind: EngineKind; cmd: string; pre: string[]; model?: string; direct: boolean; env: NodeJS.ProcessEnv }

/**
 * Gemini CLI (`gemini`, npm @google/gemini-cli) signed in with a Google account.
 * On Windows npm installs a .cmd shim that cannot be spawned without a shell (and a shell
 * mangles long Polish prompts), so we run its JS entry with the current Node instead.
 */
export function resolveGemini(): { cmd: string; pre: string[] } | null {
  if (geminiCmd) return geminiCmd;
  const found = onPath('gemini');
  if (!found) return null;
  const entry = path.join(path.dirname(found), 'node_modules', '@google', 'gemini-cli', 'bundle', 'gemini.js');
  if (process.platform === 'win32' || /\.(cmd|ps1)$/i.test(found)) {
    if (fs.existsSync(entry)) return (geminiCmd = { cmd: process.execPath, pre: [entry] });
  }
  return (geminiCmd = { cmd: found, pre: [] });
}

export function resolveEngine(spec: string | undefined): Engine {
  if (spec?.startsWith(KIMI_PREFIX)) {
    if (!kimiKey()) throw new PipelineError(ErrorCode.AGENT_SPAWN, 'Kimi: brak KIMI_API_KEY w .env (Ustawienia → Klucze w .env)', false);
    return { kind: 'kimi', cmd: '', pre: [], model: spec.slice(KIMI_PREFIX.length) || 'kimi-k3', direct: true, env: process.env };
  }
  if (spec?.startsWith(GEMINI_PREFIX)) {
    // With GEMINI_API_KEY the official API is used directly (no CLI needed).
    if (geminiKey()) return { kind: 'gemini', cmd: '', pre: [], model: spec.slice(GEMINI_PREFIX.length) || undefined, direct: true, env: process.env };
    const g = resolveGemini();
    if (!g) throw new PipelineError(ErrorCode.AGENT_SPAWN, 'Nie znaleziono komendy „gemini” (Gemini CLI). Zainstaluj: npm install -g @google/gemini-cli, potem uruchom „gemini” i wybierz logowanie kontem Google.', false);
    return { kind: 'gemini', cmd: g.cmd, pre: g.pre, model: spec.slice(GEMINI_PREFIX.length) || undefined, direct: true, env: process.env };
  }
  if (spec?.startsWith(DIRECT_PREFIX)) {
    directClaude ??= onPath('claude');
    if (!directClaude) throw new PipelineError(ErrorCode.AGENT_SPAWN, 'Nie znaleziono komendy „claude” (Claude Code). Zainstaluj ją i zaloguj się kontem Claude: claude → /login.', false);
    // Make sure no proxy settings leak in: this must talk to Anthropic with the user's own login.
    const env = { ...process.env };
    for (const k of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']) delete env[k];
    return { kind: 'claude', cmd: directClaude, pre: [], model: spec.slice(DIRECT_PREFIX.length) || undefined, direct: true, env };
  }
  return { kind: 'fcc', cmd: agentCommand(), pre: [], model: spec || undefined, direct: false, env: process.env };
}

export type AgentRole = 'writer' | 'validator' | 'viral' | 'editor' | 'captions';

export interface AgentRequest {
  name: string;
  /** Picks the model from config.agents.models[role] (FCC routes opus/sonnet/haiku tiers to providers). */
  role?: AgentRole;
  /** Overrides the role's model (e.g. a different engine for each of the 5 writers). */
  model?: string;
  /** Where the agent belongs; used by the GUI to place the tile. */
  meta?: { product: string; video: number; attempt?: number };
  systemPrompt: string;
  prompt: string;
  /** JSON schema used with --json-schema when config.agents.useJsonSchema = true. */
  schema?: object;
  /** Built-in tools to allow (default: none, all context is in the prompt). */
  tools?: string[];
  addDirs?: string[];
}

export interface AgentResult<T> {
  data: T;
  raw: string;
  costUsd?: number;
  durationMs: number;
  usage?: { inputTokens: number; outputTokens: number };
  model?: string;
}

// One-shot instructions from the GUI ("Dopisek na ten przebieg"), consumed at run start.
let runNotes: Partial<Record<AgentRole, string>> = {};
export function loadRunNotes() {
  const f = path.join(paths.cache, 'run-notes.json');
  if (!fs.existsSync(f)) return;
  try {
    runNotes = JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    runNotes = {};
  } finally {
    fs.rmSync(f, { force: true });
  }
  const roles = Object.keys(runNotes).filter((k) => runNotes[k as AgentRole]?.trim());
  if (roles.length) log.info(`Dopiski na ten przebieg dla ról: ${roles.join(', ')}`);
}

const agentLogDir = () => path.join(paths.logs, 'agents', runId());

interface ResultEnvelope {
  result?: string;
  is_error?: boolean;
  total_cost_usd?: number;
  structured_output?: unknown;
  subtype?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/**
 * Runs one headless agent with --output-format stream-json, turning the stream into
 * GUI events (text / thinking / tool use / result) and a per-agent transcript file.
 */
export async function runAgent<T>(req: AgentRequest): Promise<AgentResult<T>> {
  const cfg = loadConfig().agents;
  const engine = resolveEngine(req.model || (req.role && cfg.models?.[req.role]) || cfg.model);
  const cmd = engine.cmd;
  const workDir = path.join(paths.cache, 'agents');
  fs.mkdirSync(workDir, { recursive: true });
  const sysFile = path.join(workDir, `${req.name}-${crypto.randomBytes(4).toString('hex')}.system.md`);
  fs.writeFileSync(sysFile, req.systemPrompt, 'utf8');
  const note = req.role ? runNotes[req.role]?.trim() : '';
  const prompt = note ? `${req.prompt}\n\nDOPISEK NA TEN PRZEBIEG (ważny tylko teraz):\n${note}\n` : req.prompt;

  const model = engine.model;
  let args: string[];
  let spawnEnv = engine.env;
  if (engine.kind === 'gemini') {
    // Prompt goes through stdin; -p switches to headless mode and is appended after it.
    // GEMINI_SYSTEM_MD replaces Gemini CLI's own (coding-agent) system prompt with ours.
    args = [...engine.pre, '-p', 'Wykonaj zadanie opisane powyżej. Odpowiedz dokładnie w wymaganym formacie.', '--output-format', 'stream-json', '--skip-trust'];
    if (model) args.push('--model', model);
    spawnEnv = { ...engine.env, GEMINI_SYSTEM_MD: sysFile };
  } else {
    args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence', '--system-prompt-file', sysFile, '--tools', (req.tools ?? []).join(',')];
    if (req.tools?.length) args.push('--allowedTools', req.tools.join(','));
    for (const d of req.addDirs ?? []) args.push('--add-dir', d);
    if (model) args.push('--model', model);
    if (cfg.useJsonSchema && req.schema) args.push('--json-schema', JSON.stringify(req.schema));
    args.push(...cfg.extraArgs);
  }

  const id = req.meta ? `${req.meta.product}#${req.meta.video}:${req.role ?? 'agent'}:${req.meta.attempt ?? 0}` : req.name;
  const base = { id, role: req.role ?? 'agent', product: req.meta?.product, video: req.meta?.video, attempt: req.meta?.attempt ?? 0 };
  fs.mkdirSync(agentLogDir(), { recursive: true });
  const transcript = path.join(agentLogDir(), `${safeName(id)}.jsonl`);
  const record = (type: string, data: Record<string, unknown>) => {
    emit(type, { ...base, ...data });
    try {
      fs.appendFileSync(transcript, JSON.stringify({ t: Date.now(), type, ...base, ...data }) + '\n');
    } catch {
      /* best effort */
    }
  };

  const started = Date.now();
  const engineLabel = { fcc: 'FCC', claude: 'Claude (subskrypcja)', gemini: geminiKey() ? 'Gemini API (Twój klucz)' : 'Gemini CLI', kimi: 'Kimi API (Twój klucz)' }[engine.kind];
  record('agent.start', { tier: `${engineLabel} · ${model || 'domyślny'}`, systemPrompt: req.systemPrompt, prompt });
  if (engine.kind === 'kimi') {
    try {
      const g = await compatGenerate(
        { base: kimiBase(), key: kimiKey(), model: model || 'kimi-k3', system: req.systemPrompt, prompt, json: true, timeoutMs: cfg.timeoutSec * 1000, name: req.name, label: 'Kimi' },
        { onText: (t) => record('agent.delta', { text: t }), onThinking: (t) => record('agent.thinking', { text: t }) },
      );
      const data = extractJson(g.text) as T;
      const durationMs = Date.now() - started;
      record('agent.done', { durationMs, usage: g.usage, model: g.model, reasoning: g.thinking, result: g.text });
      return { data, raw: g.text, durationMs, usage: g.usage, model: g.model };
    } catch (e) {
      record('agent.error', { durationMs: Date.now() - started, error: (e as Error).message, model });
      throw e;
    } finally {
      fs.rmSync(sysFile, { force: true });
    }
  }

  if (engine.kind === 'gemini' && geminiKey()) {
    try {
      const g = await geminiGenerate(
        { model, system: req.systemPrompt, prompt, json: true, timeoutMs: cfg.timeoutSec * 1000, name: req.name },
        { onText: (t) => record('agent.delta', { text: t }), onThinking: (t) => record('agent.thinking', { text: t }) },
      );
      const data = extractJson(g.text) as T;
      const durationMs = Date.now() - started;
      record('agent.done', { durationMs, usage: g.usage, model: g.model, reasoning: g.thinking, result: g.text });
      return { data, raw: g.text, durationMs, usage: g.usage, model: g.model };
    } catch (e) {
      record('agent.error', { durationMs: Date.now() - started, error: (e as Error).message, model });
      throw e;
    } finally {
      fs.rmSync(sysFile, { force: true });
    }
  }

  let envelope: ResultEnvelope | null = null;
  let actualModel: string | undefined;
  let sawThinking = false;
  let streamedText = false;
  const textBlocks: string[] = [];

  const gemErrors: string[] = [];
  const handleGemini = (m: any) => {
    if (m.type === 'init') {
      actualModel = m.model;
      record('agent.init', { model: m.model });
    } else if (m.type === 'message' && m.role === 'assistant' && typeof m.content === 'string') {
      textBlocks.push(m.content);
      record('agent.delta', { text: m.content });
    } else if (m.type === 'tool_use') record('agent.toolInput', { name: m.tool_name, input: m.parameters });
    else if (m.type === 'tool_result') record('agent.toolResult', { content: String(m.output ?? m.error?.message ?? '').slice(0, 2000), isError: m.status === 'error' });
    else if (m.type === 'error') gemErrors.push(String(m.message));
    else if (m.type === 'result') {
      const err = m.status === 'error';
      envelope = {
        is_error: err,
        subtype: err ? m.error?.type : 'success',
        result: err ? [m.error?.message, ...gemErrors].filter(Boolean).join(' | ') : textBlocks.join(''),
        usage: { input_tokens: m.stats?.input_tokens, output_tokens: m.stats?.output_tokens },
      };
      if (m.stats?.output_tokens) record('agent.usage', { outputTokens: m.stats.output_tokens, inputTokens: m.stats.input_tokens });
    }
  };

  const handle = (line: string) => {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (engine.kind === 'gemini') return handleGemini(m);
    if (m.type === 'system' && m.subtype === 'init') record('agent.init', { model: m.model });
    else if (m.type === 'stream_event') {
      const ev = m.event;
      if (ev?.type === 'message_start' && ev.message?.model) actualModel = ev.message.model;
      if (ev?.type === 'content_block_delta') {
        if (ev.delta?.type === 'text_delta') {
          streamedText = true;
          record('agent.delta', { text: ev.delta.text });
        } else if (ev.delta?.type === 'thinking_delta') {
          sawThinking = true;
          record('agent.thinking', { text: ev.delta.thinking });
        }
      }
      if (ev?.type === 'content_block_start' && ev.content_block?.type === 'tool_use') record('agent.tool', { name: ev.content_block.name });
      if (ev?.type === 'message_delta' && ev.usage) record('agent.usage', { outputTokens: ev.usage.output_tokens, inputTokens: ev.usage.input_tokens });
    } else if (m.type === 'assistant') {
      if (m.message?.model) actualModel = m.message.model;
      for (const c of m.message?.content ?? []) {
        if (c.type === 'text') {
          textBlocks.push(c.text);
          if (!streamedText) record('agent.delta', { text: c.text });
        } else if (c.type === 'thinking' && c.thinking) {
          if (!sawThinking) record('agent.thinking', { text: c.thinking });
          sawThinking = true;
        } else if (c.type === 'tool_use') record('agent.toolInput', { name: c.name, input: c.input });
      }
      streamedText = false;
    } else if (m.type === 'user') {
      for (const c of m.message?.content ?? [])
        if (c.type === 'tool_result') record('agent.toolResult', { content: typeof c.content === 'string' ? c.content.slice(0, 2000) : c.content, isError: !!c.is_error });
    } else if (m.type === 'result') envelope = m;
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(cmd, args, { cwd: workDir, env: spawnEnv, windowsHide: true });
      let buf = '';
      let err = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new PipelineError(ErrorCode.AGENT_TIMEOUT, `${req.name}: przekroczono ${cfg.timeoutSec}s`));
      }, cfg.timeoutSec * 1000);
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) handle(line);
        }
      });
      child.stderr.on('data', (d) => (err += d));
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(new PipelineError(ErrorCode.AGENT_SPAWN, `${req.name}: nie udało się uruchomić ${cmd}: ${e.message}`, false));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (buf.trim()) handle(buf.trim());
        if (!envelope && engine.kind === 'gemini' && /Antigravity|ineligible|Code Assist for individuals/i.test(err))
          reject(new PipelineError(ErrorCode.AGENT_SPAWN, `${req.name}: Google wyłączył Gemini CLI dla kont prywatnych (logowanie kontem Google już nie działa). Ustaw tej roli ChatGPT w Ustawieniach albo dodaj darmowy klucz z aistudio.google.com/apikey jako GEMINI_API_KEY w .env.`, false));
        else if (!envelope && engine.kind === 'gemini' && /auth method|GEMINI_API_KEY|sign in|login|credentials/i.test(err))
          reject(new PipelineError(ErrorCode.AGENT_SPAWN, `${req.name}: Gemini CLI nie jest zalogowany kontem Google. Uruchom w terminalu: gemini, wybierz „Sign in with Google” i dokończ logowanie w przeglądarce.`, false));
        else if (!envelope) reject(new PipelineError(ErrorCode.AGENT_OUTPUT, `${req.name}: brak wyniku (kod ${code}): ${err.slice(-500)}`));
        else resolve();
      });
      child.stdin.end(prompt, 'utf8');
    });

    const env = envelope as unknown as ResultEnvelope;
    if (engine.kind === 'gemini' && env.is_error && /auth|login|credential|api key|GOOGLE_CLOUD_PROJECT|consent/i.test(String(env.result)))
      throw new PipelineError(ErrorCode.AGENT_SPAWN, `${req.name}: Gemini CLI nie jest zalogowany kontem Google (${String(env.result).slice(0, 160)}). Uruchom w terminalu: gemini, wybierz „Sign in with Google”.`, false);
    if (env.is_error && /not logged in|\/login|invalid api key|authentication/i.test(String(env.result)))
      throw new PipelineError(
        ErrorCode.AGENT_SPAWN,
        engine.direct
          ? `${req.name}: Claude Code nie jest zalogowany kontem Claude (${String(env.result).slice(0, 120)}). Uruchom w terminalu: claude, potem /login.`
          : `${req.name}: silnik agentów nie jest zalogowany (${String(env.result).slice(0, 120)}). Uruchom Free Claude Code (fcc-claude) i skonfiguruj providera w Admin UI.`,
        false,
      );
    if (env.is_error) throw new PipelineError(ErrorCode.AGENT_OUTPUT, `${req.name}: agent zwrócił błąd (${env.subtype}): ${String(env.result).slice(0, 400)}`);
    const raw = env.result ?? textBlocks.join('\n');
    const data = (env.structured_output ?? extractJson(raw)) as T;
    const usage = { inputTokens: env.usage?.input_tokens ?? 0, outputTokens: env.usage?.output_tokens ?? 0 };
    const durationMs = Date.now() - started;
    record('agent.done', { durationMs, usage, costUsd: env.total_cost_usd, model: actualModel, reasoning: sawThinking, result: raw });
    return { data, raw, costUsd: env.total_cost_usd, durationMs, usage, model: actualModel };
  } catch (e) {
    record('agent.error', { durationMs: Date.now() - started, error: (e as Error).message, model: actualModel });
    throw e;
  } finally {
    fs.rmSync(sysFile, { force: true });
  }
}

/** Pull the first JSON object out of model text (handles ```json fences and chatter). */
export function extractJson(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = [fence?.[1], text];
  for (const c of candidates) {
    if (!c) continue;
    const start = c.indexOf('{');
    const end = c.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(c.slice(start, end + 1));
      } catch {
        /* try next */
      }
    }
  }
  throw new PipelineError(ErrorCode.AGENT_OUTPUT, `Agent nie zwrócił poprawnego JSON-a: ${text.slice(0, 300)}`);
}

export function loadPrompt(name: string, vars: Record<string, string | number> = {}): string {
  const file = path.join(paths.prompts, name);
  const tpl = fs.readFileSync(file, 'utf8');
  return tpl.replace(/\{\{(\w+)\}\}/g, (_m, k) => (k in vars ? String(vars[k]) : `{{${k}}}`));
}
