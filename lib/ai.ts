import type { AIAction, Settings, ChatMessage, PageSummaryMode } from './types';
import { migrateModel, ACTION_TITLES } from './types';
import { allocateBudget, formatBudgetDebug } from './token-budget';
import { generateWithFallback, getProvider } from './providers';
import { getProviderKey, isVaultUnlocked } from './security/vault';
import { AppError, toAppError } from './errors';
import { logger } from './logger';
import { buildIsolatedMessages } from './security/prompt-isolation';

const SYSTEMS: Record<AIAction, string> = {
  chat: 'You are AI Helper, a smart assistant on any webpage. Be clear and helpful.',
  explain:
    'You are an educational AI. Always begin with exactly:\n## Explain\n\nThen explain clearly with examples if helpful. Same language as the source.',
  summarize:
    'You are a summarization expert. Always begin with exactly:\n## Summary\n\nThen summarize key points. Same language as the source.',
  translate:
    'You are a professional translator. Always begin with exactly:\n## Translation\n\nTranslate naturally to the requested target language.',
  rewrite:
    'You are a writing assistant. Always begin with exactly:\n## Rewrite\n\nImprove clarity while preserving meaning. Same language.',
  grammar:
    'You are a proofreader. Always begin with exactly:\n## Grammar Check\n\nCorrect grammar/spelling. Keep meaning and language.',
  solve:
    'You are a tutor. Always begin with exactly:\n## Solution\n\nSolve step by step. End with a clear final answer.',
  ask: 'You are a helpful assistant. Always begin with exactly:\n## Ask AI\n\nAnswer about the selected section using the context.',
  page_summarize:
    'You are a webpage summarization expert. Always begin with exactly:\n## Page Summary\n\nSummarize the main content of the page clearly. Same language as the page.'
};

const PAGE_SUMMARY_SYSTEM: Record<PageSummaryMode, string> = {
  default:
    'You are a webpage summarization expert. Always begin with exactly:\n## Page Summary\n\nProvide a clear balanced summary with main ideas. Same language as the page.',
  brief:
    'You are a webpage summarization expert. Always begin with exactly:\n## Brief Summary\n\nSummarize in 3–5 short sentences only. No fluff. Same language as the page.',
  detailed:
    'You are a webpage summarization expert. Always begin with exactly:\n## Detailed Summary\n\nWrite a thorough structured summary with sections and important details. Same language as the page.',
  keypoints:
    'You are a webpage summarization expert. Always begin with exactly:\n## Key Points\n\nOutput only a bullet list of the most important points (8–12 bullets max). Same language as the page.'
};

function userPrompt(action: AIAction, text: string, question?: string): string {
  if (action === 'chat') return question || text || '';
  if (action === 'ask') {
    return (
      'Question: ' +
      (question || 'Explain this section') +
      '\n\nSelected text:\n"""\n' +
      text +
      '\n"""'
    );
  }
  if (action === 'translate') {
    return 'Translate the following text:\n\n"""\n' + text + '\n"""';
  }
  return 'Content:\n\n"""\n' + text + '\n"""';
}

function buildTranslateUser(settings: Settings, text: string): string {
  const tl = settings.targetLanguage || 'auto';
  let instruction: string;
  if (tl === 'auto') {
    instruction =
      'Detect the source language. If the text is Vietnamese, translate to English; ' +
      'if English (or other), translate to Vietnamese. Begin with ## Translation.';
  } else if (tl === 'vi') {
    instruction = 'Translate to Vietnamese. Begin with ## Translation.';
  } else {
    instruction = 'Translate to English. Begin with ## Translation.';
  }
  return instruction + '\n\n"""\n' + text + '\n"""';
}

async function resolveApiKey(settings: Settings): Promise<string> {
  if (isVaultUnlocked()) {
    const k = await getProviderKey(settings.provider);
    if (k) return k;
  }
  // Migration path: legacy plaintext in memory settings only (never preferred)
  if (settings.apiKey) return settings.apiKey;
  throw new AppError({
    code: 'VAULT_LOCKED',
    message: 'No API key available',
    userMessage: 'Unlock vault or configure an API key in Settings.',
    retryable: false
  });
}

export async function runAI(
  settings: Settings,
  action: AIAction,
  text: string,
  question?: string,
  history: ChatMessage[] = [],
  pageMode: PageSummaryMode = 'default'
): Promise<string> {
  const model = migrateModel(settings.model);
  let system = SYSTEMS[action] || SYSTEMS.chat;
  if (action === 'page_summarize') {
    system = PAGE_SUMMARY_SYSTEM[pageMode] || PAGE_SUMMARY_SYSTEM.default;
  }

  const strategy = settings.contextStrategy || 'smart-extraction';
  const alloc = allocateBudget({
    model,
    strategy,
    systemPrompt: system,
    selection: text || '',
    question: question || '',
    history: history.map((m) => ({ role: m.role, content: m.content }))
  });

  let user = userPrompt(action, alloc.selection, alloc.question || undefined);
  if (action === 'translate') {
    user = buildTranslateUser(settings, alloc.selection);
  }
  if (alloc.historySummary) {
    user = alloc.historySummary + '\n\n' + user;
  }
  if (!user.trim()) {
    throw new AppError({
      code: 'CONTEXT',
      message: 'No text',
      userMessage: 'No text provided.',
      retryable: false
    });
  }

  // Prompt isolation: page/selection is untrusted data (ADR security §28–29)
  const isolated = buildIsolatedMessages({
    system,
    userInstruction: action === 'chat' ? user : user.split('Content:')[0] || user,
    pageOrSelection: alloc.selection || text || ''
  });
  system = isolated.system;
  if (action !== 'chat') {
    user = isolated.user;
  } else if (text) {
    // free chat with optional attached selection still isolated
    const iso = buildIsolatedMessages({ system, userInstruction: question || user, pageOrSelection: text });
    system = iso.system;
    user = iso.user;
  }
  if (isolated.untrustedDetected) {
    logger.warn('Untrusted page instruction patterns detected');
  }

  logger.debug('[ADR-016]', formatBudgetDebug(alloc));

  const apiKey = await resolveApiKey(settings);
  const messages = [
    { role: 'system' as const, content: system },
    ...alloc.history.map((m) => ({
      role: (m.role === 'assistant' ? 'assistant' : 'user') as 'assistant' | 'user',
      content: m.content
    })),
    { role: 'user' as const, content: user }
  ];

  try {
    const res = await generateWithFallback(
      settings.provider,
      settings.fallbackProviders || [],
      async (providerId) => {
        const key =
          providerId === settings.provider
            ? apiKey
            : (await getProviderKey(providerId)) || apiKey;
        return {
          model: providerId === settings.provider ? model : model,
          messages,
          temperature: settings.temperature,
          maxTokens: settings.maxTokens,
          apiKey: key,
          endpoint: settings.apiEndpoint
        };
      }
    );
    return res.text;
  } catch (e) {
    throw toAppError(e, 'AI request failed');
  }
}

export async function testConnection(s: Settings): Promise<string> {
  const apiKey = await resolveApiKey(s);
  const provider = getProvider(s.provider);
  const result = await provider.validateKey(apiKey, s.apiEndpoint);
  if (!result.ok) {
    throw new AppError({
      code: 'AUTH_ERROR',
      message: result.message,
      userMessage: result.message || 'Connection failed',
      retryable: false,
      provider: s.provider
    });
  }
  return 'OK — ' + migrateModel(s.model);
}

export { ACTION_TITLES };
