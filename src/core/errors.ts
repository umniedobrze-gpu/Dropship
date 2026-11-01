/** Error codes printed in logs and in the final summary. */
export const ErrorCode = {
  CONFIG: 'E_CONFIG',
  PRODUCT: 'E_PRODUCT',
  AGENT_SPAWN: 'E_AGENT_SPAWN',
  AGENT_TIMEOUT: 'E_AGENT_TIMEOUT',
  AGENT_OUTPUT: 'E_AGENT_OUTPUT',
  SCRIPT_INVALID: 'E_SCRIPT_INVALID',
  TTS_UNAVAILABLE: 'E_TTS_UNAVAILABLE',
  TTS_AUTH: 'E_TTS_AUTH',
  TTS_QUOTA: 'E_TTS_QUOTA',
  TTS_FAILED: 'E_TTS_FAILED',
  TTS_ALL_FAILED: 'E_TTS_ALL_FAILED',
  RENDER: 'E_RENDER',
  QA: 'E_QA',
  AUTH: 'E_AUTH',
  PUBLISH: 'E_PUBLISH',
  PUBLISH_RATE_LIMIT: 'E_PUBLISH_RATE_LIMIT',
} as const;
export type ErrorCodeT = (typeof ErrorCode)[keyof typeof ErrorCode];

export class PipelineError extends Error {
  constructor(
    public code: ErrorCodeT,
    message: string,
    /** false = do not retry (bad config, auth, permanent rejection). */
    public retryable = true,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'PipelineError';
  }
}

export function errInfo(e: unknown): { code: string; message: string } {
  if (e instanceof PipelineError) return { code: e.code, message: e.message };
  if (e instanceof Error) return { code: 'E_UNKNOWN', message: e.message };
  return { code: 'E_UNKNOWN', message: String(e) };
}
