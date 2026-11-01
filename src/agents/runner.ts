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
let directClaude: string | null = null;

export function resolveEngine(spec: string | undefined): { cmd: string; model?: string; direct: boolean; env: NodeJS.ProcessEnv } {
  if (spec?.startsWith(DIRECT_PREFIX)) {
    directClaude ??= onPath('claude');
    if (!directClaude) throw new PipelineError(ErrorCode.AGENT_SPAWN, 'Nie znaleziono komendy „claude” (Claude Code). Zainstaluj ją i zaloguj się kontem Claude: claude → /login.', false);
    // Make sure no proxy settings leak in: this must talk to Anthropic with the user's own login.
    const env = { ...process.env };
    for (const k of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']) delete env[k];
    return { cmd: directClaude, model: spec.slice(DIRECT_PREFIX.length) || undefined, direct: true, env };
  }
  return { cmd: agentCommand(), model: spec || undefined, direct: false, env: process.env };
}

export type AgentRole = 'writer' | 'validator' | 'viral' | 'editor' | 'captions';

export interface AgentRequest {
  name: string;
  /** Picks the model from config.agents.models[role] (FCC routes opus/sonnet/haiku tiers to providers). */
  role?: AgentRole;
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
  const engine = resolveEngine((req.role && cfg.models?.[req.role]) || cfg.model);
  const cmd = engine.cmd;
  const workDir = path.join(paths.cache, 'agents');
  fs.mkdirSync(workDir, { recursive: true });
  const sysFile = path.join(workDir, `${req.name}-${crypto.randomBytes(4).toString('hex')}.system.md`);
  fs.writeFileSync(sysFile, req.systemPrompt, 'utf8');
  const note = req.role ? runNotes[req.role]?.trim() : '';
  const prompt = note ? `${req.prompt}\n\nDOPISEK NA TEN PRZEBIEG (ważny tylko teraz):\n${note}\n` : req.prompt;

  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence', '--system-prompt-file', sysFile, '--tools', (req.tools ?? []).join(',')];
  if (req.tools?.length) args.push('--allowedTools', req.tools.join(','));
  for (const d of req.addDirs ?? []) args.push('--add-dir', d);
  const model = engine.model;
  if (model) args.push('--model', model);
  if (cfg.useJsonSchema && req.schema) args.push('--json-schema', JSON.stringify(req.schema));
  args.push(...cfg.extraArgs);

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
  record('agent.start', { tier: `${engine.direct ? 'Claude (subskrypcja)' : 'FCC'} · ${model || 'domyślny'}`, systemPrompt: req.systemPrompt, prompt });
  let envelope: ResultEnvelope | null = null;
  let actualModel: string | undefined;
  let sawThinking = false;
  let streamedText = false;
  const textBlocks: string[] = [];

  const handle = (line: string) => {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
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
      const child = spawn(cmd, args, { cwd: workDir, env: engine.env, windowsHide: true });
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
        if (!envelope) reject(new PipelineError(ErrorCode.AGENT_OUTPUT, `${req.name}: brak wyniku (kod ${code}): ${err.slice(-500)}`));
        else resolve();
      });
      child.stdin.end(prompt, 'utf8');
    });

    const env = envelope as unknown as ResultEnvelope;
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
