export type AIProvider = 'openai' | 'gemini' | 'anthropic';
export type UILanguage = 'en' | 'vi';
export type ThemeMode = 'system' | 'light' | 'dark';
export type ResponseStyle = 'concise' | 'balanced' | 'detailed';

export type AIAction =
  | 'chat'
  | 'explain'
  | 'summarize'
  | 'translate'
  | 'rewrite'
  | 'grammar'
  | 'solve'
  | 'ask'
  | 'page_summarize';

export interface Settings {
  provider: AIProvider;
  /** @deprecated plaintext — migration only; never persist new keys here */
  apiKey: string;
  apiEndpoint: string;
  model: string;
  language: UILanguage;
  targetLanguage: 'en' | 'vi' | 'auto';
  theme: ThemeMode;
  responseStyle: ResponseStyle;
  temperature: number;
  maxTokens: number;
  onboardingComplete: boolean;
  contextStrategy: "full" | "smart-extraction" | "rolling-summary";
  vaultConfigured: boolean;
  /** Wizard step 0..3 when onboarding incomplete */
  onboardingStep: number;
  /** Optional fallback provider ids */
  fallbackProviders: AIProvider[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  action?: AIAction;
  error?: boolean;
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export type PageSummaryMode = 'default' | 'brief' | 'detailed' | 'keypoints';

export interface PendingAction {
  action: AIAction;
  text: string;
  ts: number;
  /** Optional mode for page_summarize */
  mode?: PageSummaryMode;
}

export const ACTION_TITLES: Record<AIAction, string> = {
  chat: 'Chat',
  explain: 'Explain',
  summarize: 'Summarize',
  translate: 'Translate',
  rewrite: 'Rewrite',
  grammar: 'Grammar Check',
  solve: 'Solve',
  ask: 'Ask AI about this section',
  page_summarize: 'Summarize page'
};

export const PROVIDER_MODELS: Record<AIProvider, { id: string; label: string }[]> = {
  openai: [
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
    { id: 'gpt-4.1', label: 'GPT-4.1' },
    { id: 'gpt-4o', label: 'GPT-4o' },
    { id: 'gpt-4o-mini', label: 'GPT-4o Mini' }
  ],
  gemini: [
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
    { id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' }
  ],
  anthropic: [
    { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
    { id: 'claude-3-5-haiku-20241022', label: 'Claude 3.5 Haiku' }
  ]
};

export const PROVIDER_DEFAULTS: Record<AIProvider, { endpoint: string; model: string }> = {
  openai: { endpoint: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
  gemini: {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.5-flash'
  },
  anthropic: { endpoint: 'https://api.anthropic.com', model: 'claude-sonnet-4-20250514' }
};

export const DEFAULT_SETTINGS: Settings = {
  provider: 'gemini',
  apiKey: '',
  apiEndpoint: PROVIDER_DEFAULTS.gemini.endpoint,
  model: 'gemini-3.5-flash',
  language: 'vi',
  targetLanguage: 'auto',
  theme: 'system',
  responseStyle: 'balanced',
  temperature: 0.7,
  maxTokens: 2048,
  onboardingComplete: false,
  contextStrategy: "smart-extraction",
  vaultConfigured: false,
  onboardingStep: 0,
  fallbackProviders: []
};

const RETIRED: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.5-flash',
  'gemini-2.5-pro': 'gemini-3.5-flash',
  'gemini-1.5-flash': 'gemini-3.5-flash',
  'gemini-1.5-pro': 'gemini-3.5-flash',
  'gemini-3': 'gemini-3.5-flash',
  'gemini-pro': 'gemini-3.5-flash'
};

export function migrateModel(model: string): string {
  const m = (model || '').trim().replace(/^models\//, '');
  return RETIRED[m] || m || 'gemini-3.5-flash';
}


export const ACTION_TITLES_VI: Record<AIAction, string> = {
  chat: 'Chat',
  explain: 'Giải thích',
  summarize: 'Tóm tắt',
  translate: 'Dịch',
  rewrite: 'Viết lại',
  grammar: 'Kiểm tra ngữ pháp',
  solve: 'Giải',
  ask: 'Hỏi về đoạn này',
  page_summarize: 'Tóm tắt trang'
};

export function actionTitle(action: AIAction, lang: UILanguage): string {
  if (lang === 'vi') return ACTION_TITLES_VI[action] || ACTION_TITLES[action];
  return ACTION_TITLES[action];
}

export function pageSummaryTitle(mode: PageSummaryMode | undefined, lang: UILanguage): string {
  const m = mode || 'default';
  const en: Record<PageSummaryMode, string> = {
    default: 'Page Summary',
    brief: 'Brief Summary',
    detailed: 'Detailed Summary',
    keypoints: 'Key Points'
  };
  const vi: Record<PageSummaryMode, string> = {
    default: 'Tóm tắt trang',
    brief: 'Tóm tắt ngắn',
    detailed: 'Tóm tắt chi tiết',
    keypoints: 'Điểm chính'
  };
  return lang === 'vi' ? vi[m] : en[m];
}
