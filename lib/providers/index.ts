import type { BYOKProvider } from './types';
import { geminiProvider } from './gemini';
import { openaiProvider } from './openai';
import { anthropicProvider } from './anthropic';
import { AppError, toAppError } from '../errors';
import { logger } from '../logger';
import type { AIRequest, AIResponse } from './types';

const registry: Record<string, BYOKProvider> = {
  gemini: geminiProvider,
  openai: openaiProvider,
  anthropic: anthropicProvider
};

export function getProvider(id: string): BYOKProvider {
  const p = registry[id];
  if (!p) {
    throw new AppError({
      code: 'PROVIDER_ERROR',
      message: `Unknown provider ${id}`,
      userMessage: 'Unknown AI provider',
      retryable: false
    });
  }
  return p;
}

export function listProviders(): BYOKProvider[] {
  return Object.values(registry);
}

/** Controlled retry + optional fallback chain. Auth errors do not failover. */
export async function generateWithFallback(
  primaryId: string,
  fallbackIds: string[],
  buildRequest: (providerId: string) => Promise<AIRequest>
): Promise<AIResponse> {
  const chain = [primaryId, ...fallbackIds.filter((x) => x !== primaryId)];
  const errors: string[] = [];

  for (const id of chain) {
    const provider = getProvider(id);
    let attempt = 0;
    const maxAttempts = 2;
    while (attempt < maxAttempts) {
      attempt++;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45_000);
      try {
        const req = await buildRequest(id);
        req.signal = controller.signal;
        const res = await provider.generate(req);
        clearTimeout(timer);
        return res;
      } catch (e) {
        clearTimeout(timer);
        const err = toAppError(e);
        logger.warn('Provider failed', id, err.code);
        if (err.code === 'AUTH_ERROR') {
          throw err; // no failover on auth
        }
        if (!err.retryable || attempt >= maxAttempts) {
          errors.push(`${provider.name}: ${err.userMessage}`);
          break;
        }
      }
    }
  }

  throw new AppError({
    code: 'PROVIDER_ERROR',
    message: errors.join(' | '),
    userMessage: errors.length
      ? `All providers failed. ${errors[0]}`
      : 'All providers failed.',
    retryable: true
  });
}

export * from './types';
export { geminiProvider, openaiProvider, anthropicProvider };
