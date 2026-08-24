import type { AIRequest, AIResponse, BYOKProvider, ValidationResult } from './types';
import { AppError } from '../errors';

export const anthropicProvider: BYOKProvider = {
  id: 'anthropic',
  name: 'Anthropic',

  async validateKey(apiKey, endpoint, signal): Promise<ValidationResult> {
    const base = (endpoint || 'https://api.anthropic.com').replace(/\/$/, '');
    // Minimal messages call
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      signal,
      body: JSON.stringify({
        model: 'claude-3-5-haiku-20241022',
        max_tokens: 8,
        messages: [{ role: 'user', content: 'ping' }]
      })
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: 'Invalid API key' };
    }
    // 400 may still mean key is valid but model issue
    if (res.status === 401) return { ok: false, message: 'Unauthorized' };
    return { ok: true, message: 'OK' };
  },

  async generate(req: AIRequest): Promise<AIResponse> {
    const base = (req.endpoint || 'https://api.anthropic.com').replace(/\/$/, '');
    const system = req.messages.find((m) => m.role === 'system')?.content;
    const messages = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': req.apiKey,
        'anthropic-version': '2023-06-01'
      },
      signal: req.signal,
      body: JSON.stringify({
        model: req.model,
        max_tokens: req.maxTokens || 4096,
        system,
        messages
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new AppError({
        code: res.status === 401 ? 'AUTH_ERROR' : 'PROVIDER_ERROR',
        message: data?.error?.message || res.statusText,
        userMessage: data?.error?.message || 'Anthropic request failed',
        retryable: res.status >= 500,
        provider: 'anthropic'
      });
    }
    const text = data?.content?.map((c: { text?: string }) => c.text).join('') || '';
    if (!text) {
      throw new AppError({
        code: 'PROVIDER_ERROR',
        message: 'Empty Anthropic response',
        userMessage: 'Empty response from Anthropic',
        retryable: true,
        provider: 'anthropic'
      });
    }
    return { text, model: req.model };
  }
};
