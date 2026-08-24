export type ValidationResult = { ok: boolean; message: string; models?: string[] };

export type AIMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export type AIRequest = {
  model: string;
  messages: AIMessage[];
  temperature?: number;
  maxTokens?: number;
  apiKey: string;
  endpoint?: string;
  signal?: AbortSignal;
};

export type AIResponse = { text: string; model?: string };

export interface BYOKProvider {
  id: 'openai' | 'anthropic' | 'gemini';
  name: string;
  validateKey(apiKey: string, endpoint?: string, signal?: AbortSignal): Promise<ValidationResult>;
  listModels?(apiKey: string, endpoint?: string): Promise<{ id: string; label: string }[]>;
  generate(request: AIRequest): Promise<AIResponse>;
}
