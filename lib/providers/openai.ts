import type { AIRequest, AIResponse, BYOKProvider, ValidationResult } from './types';
import { AppError } from '../errors';

export const openaiProvider: BYOKProvider = {
  id: 'openai',
  name: 'OpenAI',

  async validateKey(apiKey, endpoint, signal): Promise<ValidationResult> {
    const base = (endpoint || 'https://api.openai.com/v1').replace(/\/$/, '');
    const res = await fetch(`${base}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: false, message: data?.error?.message || res.statusText };
    }
    return { ok: true, message: 'OK' };
  },

  async generate(req: AIRequest): Promise<AIResponse> {
    const base = (req.endpoint || 'https://api.openai.com/v1').replace(/\/$/, '');
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${req.apiKey}`
      },
      signal: req.signal,
      body: JSON.stringify({
        model: req.model,
        messages: req.messages,
        temperature: req.temperature ?? 0.7,
        max_tokens: req.maxTokens || 2048
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new AppError({
        code: res.status === 401 ? 'AUTH_ERROR' : 'PROVIDER_ERROR',
        message: data?.error?.message || res.statusText,
        userMessage: data?.error?.message || 'OpenAI request failed',
        retryable: res.status >= 500,
        provider: 'openai'
      });
    }
    const text = data?.choices?.[0]?.message?.content || '';
    if (!text) {
      throw new AppError({
        code: 'PROVIDER_ERROR',
        message: 'Empty OpenAI response',
        userMessage: 'Empty response from OpenAI',
        retryable: true,
        provider: 'openai'
      });
    }
    return { text, model: req.model };
  }
};
