import {
  DEFAULT_SETTINGS,
  PROVIDER_DEFAULTS,
  PROVIDER_MODELS,
  migrateModel,
  type Settings,
  type Conversation,
  type PendingAction
} from './types';

const KEYS = {
  settings: 'ai_helper_settings',
  conversations: 'ai_helper_conversations',
  active: 'ai_helper_active',
  pending: 'ai_helper_pending_action'
} as const;

export const PENDING_KEY = KEYS.pending;

function normalize(raw?: Partial<Settings>): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  if ((s as any).provider === 'custom') s.provider = 'gemini';
  if (!['openai', 'gemini', 'anthropic'].includes(s.provider)) s.provider = 'gemini';
  s.model = migrateModel(s.model);
  const catalog = PROVIDER_MODELS[s.provider];
  if (catalog && !catalog.some((x) => x.id === s.model)) {
    s.model = PROVIDER_DEFAULTS[s.provider].model;
  }
  s.apiEndpoint = s.apiEndpoint || PROVIDER_DEFAULTS[s.provider].endpoint;
  return s;
}

export async function getSettings(): Promise<Settings> {
  const r = await chrome.storage.local.get(KEYS.settings);
  const n = normalize(r[KEYS.settings]);
  if (r[KEYS.settings]?.model && r[KEYS.settings].model !== n.model) {
    await chrome.storage.local.set({ [KEYS.settings]: n });
  }
  return n;
}

export async function saveSettings(partial: Partial<Settings>): Promise<Settings> {
  const cur = await getSettings();
  const next = normalize({ ...cur, ...partial });
  // ADR-017: never persist API key plaintext
  const persisted = { ...next, apiKey: '' };
  await chrome.storage.local.set({ [KEYS.settings]: persisted });
  return next;
}

export async function getConversations(): Promise<Conversation[]> {
  const r = await chrome.storage.local.get(KEYS.conversations);
  return ((r[KEYS.conversations] as Conversation[]) || []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveConversation(c: Conversation): Promise<void> {
  const list = await getConversations();
  const i = list.findIndex((x) => x.id === c.id);
  if (i >= 0) list[i] = c;
  else list.unshift(c);
  await chrome.storage.local.set({ [KEYS.conversations]: list.slice(0, 40) });
}

export async function deleteConversation(id: string): Promise<void> {
  const list = (await getConversations()).filter((c) => c.id !== id);
  await chrome.storage.local.set({ [KEYS.conversations]: list });
}

export async function clearConversations(): Promise<void> {
  await chrome.storage.local.set({ [KEYS.conversations]: [] });
}

export async function getActiveId(): Promise<string | null> {
  const r = await chrome.storage.local.get(KEYS.active);
  return r[KEYS.active] || null;
}

export async function setActiveId(id: string | null): Promise<void> {
  await chrome.storage.local.set({ [KEYS.active]: id });
}

export async function setPending(p: PendingAction | null): Promise<void> {
  if (!p) await chrome.storage.local.remove(KEYS.pending);
  else await chrome.storage.local.set({ [KEYS.pending]: p });
}

export async function consumePending(): Promise<PendingAction | null> {
  const r = await chrome.storage.local.get(KEYS.pending);
  const p = r[KEYS.pending] as PendingAction | undefined;
  if (p) await chrome.storage.local.remove(KEYS.pending);
  return p || null;
}
