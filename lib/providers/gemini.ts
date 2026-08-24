import type { AIRequest, AIResponse, BYOKProvider, ValidationResult } from './types';
import { AppError } from '../errors';

export const geminiProvider: BYOKProvider = {
  id: 'gemini',
  name: 'Google Gemini',

  async validateKey(apiKey, endpoint, signal): Promise<ValidationResult> {
    const base = (endpoint || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
    const res = await fetch(`${base}/models?key=${encodeURIComponent(apiKey)}`, { signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, message: data?.error?.message || res.statusText };
    }
    const models = (data.models || []).map((m: { name?: string }) =>
      (m.name || '').replace(/^models\//, '')
    );
    return { ok: true, message: 'OK', models };
  },

  async generate(req: AIRequest): Promise<AIResponse> {
    const base = (req.endpoint || 'https://generativelanguage.googleapis.com/v1beta').replace(
      /\/$/,
      ''
    );
    const model = req.model.replace(/^models\//, '');
    const system = req.messages.find((m) => m.role === 'system')?.content || '';
    const contents = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));
    const res = await fetch(
      `${base}/models/${model}:generateContent?key=${encodeURIComponent(req.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: req.signal,
        body: JSON.stringify({
          systemInstruction: system ? { parts: [{ text: system }] } : undefined,
          contents,
          generationConfig: {
            temperature: req.temperature ?? 0.7,
            maxOutputTokens: req.maxTokens || 2048
          }
        })
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new AppError({
        code: res.status === 401 || res.status === 403 ? 'AUTH_ERROR' : 'PROVIDER_ERROR',
        message: data?.error?.message || res.statusText,
        userMessage: data?.error?.message || 'Gemini request failed',
        retryable: res.status >= 500,
        provider: 'gemini'
      });
    }
    const text =
      data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text).join('') || '';
    if (!text) {
      throw new AppError({
        code: 'PROVIDER_ERROR',
        message: 'Empty Gemini response',
        userMessage: 'Empty response from Gemini',
        retryable: true,
        provider: 'gemini'
      });
    }
    return { text, model };
  }
};
