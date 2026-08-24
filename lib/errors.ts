export type ErrorCode =
  | 'PROVIDER_ERROR'
  | 'AUTH_ERROR'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'VAULT_WRONG_PASSWORD'
  | 'VAULT_CORRUPT'
  | 'VAULT_LOCKED'
  | 'STORAGE'
  | 'CONTEXT'
  | 'SKILL'
  | 'AGENTIC'
  | 'ARTIFACT'
  | 'UNKNOWN';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly provider?: string;
  readonly cause?: unknown;

  constructor(opts: {
    code: ErrorCode;
    message: string;
    userMessage: string;
    retryable?: boolean;
    provider?: string;
    cause?: unknown;
  }) {
    super(opts.message);
    this.name = 'AppError';
    this.code = opts.code;
    this.userMessage = opts.userMessage;
    this.retryable = opts.retryable ?? false;
    this.provider = opts.provider;
    this.cause = opts.cause;
  }
}

export function toAppError(err: unknown, fallback = 'Something went wrong'): AppError {
  if (err instanceof AppError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  // Never surface secrets
  const safe = msg.replace(/key[=:\s][^\s]+/gi, 'key=[REDACTED]').replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
  const lower = safe.toLowerCase();
  if (lower.includes('401') || lower.includes('unauthorized') || lower.includes('invalid api')) {
    return new AppError({
      code: 'AUTH_ERROR',
      message: safe,
      userMessage: 'Authentication failed. Check your API key.',
      retryable: false
    });
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return new AppError({
      code: 'TIMEOUT',
      message: safe,
      userMessage: 'Request timed out. Try again.',
      retryable: true
    });
  }
  if (lower.includes('network') || lower.includes('failed to fetch')) {
    return new AppError({
      code: 'NETWORK',
      message: safe,
      userMessage: 'Network error. Check your connection.',
      retryable: true
    });
  }
  return new AppError({
    code: 'UNKNOWN',
    message: safe,
    userMessage: fallback,
    retryable: false,
    cause: err
  });
}
