type Level = 'debug' | 'info' | 'warn' | 'error';

const isDev = typeof process !== 'undefined' && process.env?.NODE_ENV === 'development';

function redact(args: unknown[]): unknown[] {
  return args.map((a) => {
    if (typeof a === 'string') {
      return a
        .replace(/sk-[a-zA-Z0-9]{10,}/g, 'sk-[REDACTED]')
        .replace(/AIza[a-zA-Z0-9_\-]{10,}/g, 'AIza[REDACTED]')
        .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
    }
    if (a && typeof a === 'object') {
      try {
        const s = JSON.stringify(a);
        if (/apiKey|authorization|password|secret/i.test(s)) return '[REDACTED_OBJECT]';
      } catch {
        /* ignore */
      }
    }
    return a;
  });
}

function log(level: Level, ...args: unknown[]) {
  if (!isDev && level === 'debug') return;
  const safe = redact(args);
  // eslint-disable-next-line no-console
  console[level]('[AI Helper]', ...safe);
}

export const logger = {
  debug: (...a: unknown[]) => log('debug', ...a),
  info: (...a: unknown[]) => log('info', ...a),
  warn: (...a: unknown[]) => log('warn', ...a),
  error: (...a: unknown[]) => log('error', ...a)
};
