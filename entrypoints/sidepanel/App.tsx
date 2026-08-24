import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  ACTION_TITLES,
  actionTitle,
  pageSummaryTitle,
  DEFAULT_SETTINGS,
  PROVIDER_DEFAULTS,
  PROVIDER_MODELS,
  type AIAction,
  type AIProvider,
  type ChatMessage,
  type Conversation,
  type Settings,
  type PageSummaryMode
} from '../../lib/types';
import {
  clearConversations,
  consumePending,
  PENDING_KEY,
  deleteConversation,
  getActiveId,
  getConversations,
  getSettings,
  saveConversation,
  saveSettings,
  setActiveId
} from '../../lib/storage';
import { runAI, testConnection } from '../../lib/ai';
import { downloadPdf, downloadPptx } from '../../lib/export';
import {
  createVault,
  unlockVault,
  hasVault,
  isVaultUnlocked,
  setProviderKey,
  lockVault
} from '../../lib/security/vault';
import { toAppError } from '../../lib/errors';

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function applyTheme(theme: Settings['theme']) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const dark = theme === 'dark' || (theme === 'system' && prefersDark);
  document.documentElement.classList.toggle('dark', dark);
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [form, setForm] = useState<Settings>(DEFAULT_SETTINGS);
  const [view, setView] = useState<'onboarding' | 'chat' | 'settings' | 'history'>('chat');
  const [onboardStep, setOnboardStep] = useState(0); // 0 provider, 1 key
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState(uid());
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [online, setOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [historyQuery, setHistoryQuery] = useState('');
  const [vaultPassword, setVaultPassword] = useState('');
  const [vaultPassword2, setVaultPassword2] = useState('');
  const [unlockPw, setUnlockPw] = useState('');
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const bootRef = useRef(false);
  const busyRef = useRef(false);
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const runActionRef = useRef<(a: AIAction, text: string, q?: string, mode?: PageSummaryMode) => Promise<void>>(async () => {});
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  // Network + system theme
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    applyTheme(settings.theme);
    if (settings.theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyTheme('system');
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [settings.theme]);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), status.type === 'ok' ? 3200 : 8000);
    return () => window.clearTimeout(timer);
  }, [status]);

    const lang = settings.language;
  const t = useCallback((en: string, vi: string) => (lang === 'vi' ? vi : en), [lang]);

  const persist = async (id: string, msgs: ChatMessage[]) => {
    const first = msgs.find((m) => m.role === 'user');
    let title = t('New chat', 'Chat mới');
    if (first) {
      const raw = first.content.replace(
        /^(Chat|Explain|Summarize|Translate|Rewrite|Grammar Check|Solve|Ask AI about this section)\s*/i,
        ''
      );
      title = (raw || first.content).slice(0, 40) || title;
    }
    const conv: Conversation = { id, title, messages: msgs, updatedAt: Date.now() };
    await saveConversation(conv);
    await setActiveId(id);
    setConversations(await getConversations());
  };

  const runAction = useCallback(async (action: AIAction, text: string, question?: string, pageMode: PageSummaryMode = 'default') => {
    if (busyRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setOnline(false);
      setView('chat');
      const bot = {
        id: uid(),
        role: 'assistant' as const,
        content: t(
          'No internet connection. Please reconnect and try again.',
          'Mất kết nối mạng. Vui lòng kết nối lại và thử lại.'
        ),
        action,
        error: true,
        createdAt: Date.now()
      };
      setMessages((prev) => {
        const title = actionTitle(action, settings.language);
        const userMsg = {
          id: uid(),
          role: 'user' as const,
          content: title ? `${title}\n\n${question || text}` : question || text,
          action,
          createdAt: Date.now()
        };
        const done = [...prev, userMsg, bot];
        messagesRef.current = done;
        return done;
      });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setView('chat');
    try {
      const s = await getSettings();
      const title =
        action === 'page_summarize'
          ? pageSummaryTitle(pageMode, settings.language)
          : actionTitle(action, settings.language);
      const userContent = title
        ? `${title}\n\n${question || text}`
        : (question || text);

      const userMsg: ChatMessage = {
        id: uid(),
        role: 'user',
        content: userContent,
        action,
        createdAt: Date.now()
      };

      const base = messagesRef.current;
      const withUser = [...base, userMsg];
      setMessages(withUser);
      messagesRef.current = withUser;

      // Call AI with selected text as primary payload
      const reply = await runAI(s, action, text || '', question, base, pageMode);
      const bot: ChatMessage = {
        id: uid(),
        role: 'assistant',
        content: reply,
        action,
        createdAt: Date.now()
      };
      const done = [...withUser, bot];
      setMessages(done);
      messagesRef.current = done;
      await persist(conversationIdRef.current, done);
    } catch (e: unknown) {
      const msg = toAppError(e).userMessage;
      const bot: ChatMessage = {
        id: uid(),
        role: 'assistant',
        content: msg,
        action,
        error: true,
        createdAt: Date.now()
      };
      const done = [...messagesRef.current, bot];
      setMessages(done);
      messagesRef.current = done;
      await persist(conversationIdRef.current, done);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [t, settings.language]);

  runActionRef.current = runAction;

  const handlePending = useCallback(async (action: AIAction, text: string, mode?: PageSummaryMode) => {
    const trimmed = (text || '').trim();
    if (!trimmed) return;
    setView('chat');
    await runActionRef.current(action, trimmed, undefined, mode || 'default');
  }, []);

  // Boot once
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    (async () => {
      const s = await getSettings();
      setSettings(s);
      setForm(s);
      applyTheme(s.theme);
      const list = await getConversations();
      setConversations(list);
      const active = await getActiveId();
      if (active) {
        const c = list.find((x) => x.id === active);
        if (c) {
          setConversationId(c.id);
          conversationIdRef.current = c.id;
          setMessages(c.messages);
          messagesRef.current = c.messages;
        }
      }
      const vaultExists = await hasVault();
      if (!s.onboardingComplete) {
        setView('onboarding');
        setOnboardStep(typeof s.onboardingStep === 'number' ? s.onboardingStep : 0);
      } else if (vaultExists && !isVaultUnlocked()) {
        setNeedsUnlock(true);
        setView('chat');
      } else {
        setView('chat');
      }
      // Consume any action queued before panel opened
      const pending = await consumePending();
      if (pending?.text) {
        await handlePending(pending.action, pending.text, pending.mode);
      }
    })();
  }, [handlePending]);

  // React when context-menu / toolbar fires while panel is already open
  useEffect(() => {
    const runFromStorage = async () => {
      const pending = await consumePending();
      if (pending?.text) {
        await handlePending(pending.action, pending.text, pending.mode);
      }
    };

    const onMessage = (
      msg: {
        type?: string;
        payload?: { action: AIAction; text: string; mode?: PageSummaryMode };
      },
      _sender: chrome.runtime.MessageSender,
      sendResponse: (r?: unknown) => void
    ) => {
      if (msg?.type !== 'RUN_PENDING_ACTION') return;
      if (msg.payload?.text) {
        void handlePending(msg.payload.action, msg.payload.text, msg.payload.mode);
      } else {
        void runFromStorage();
      }
      sendResponse?.({ ok: true });
      return true;
    };

    const onStorage = (
      changes: { [key: string]: chrome.storage.StorageChange },
      area: string
    ) => {
      if (area !== 'local') return;
      if (!changes[PENDING_KEY]?.newValue) return;
      void runFromStorage();
    };

    chrome.runtime.onMessage.addListener(onMessage);
    chrome.storage.onChanged.addListener(onStorage);
    return () => {
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.storage.onChanged.removeListener(onStorage);
    };
  }, [handlePending]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  const onSend = async () => {
    const q = input.trim();
    if (!q || busy) return;
    setInput('');
    if (taRef.current) taRef.current.style.height = '44px';
    await runAction('chat', '', q);
  };

  const finishOnboarding = async () => {
    const next = await saveSettings({
      ...form,
      onboardingComplete: true
    });
    setSettings(next);
    setForm(next);
    setView('chat');
  };

  const onSaveSettings = async () => {
    try {
      if (form.apiKey.trim()) {
        if (!isVaultUnlocked()) {
          setStatus({ type: 'err', text: t('Unlock vault first', 'Hãy mở khóa vault trước') });
          setNeedsUnlock(true);
          return;
        }
        await setProviderKey(form.provider, form.apiKey.trim());
      }
      const next = await saveSettings({ ...form, apiKey: '', onboardingComplete: true, vaultConfigured: true });
      setSettings(next);
      setForm({ ...next, apiKey: '' });
      applyTheme(next.theme);
      chrome.runtime.sendMessage({ type: 'REFRESH_MENUS' }).catch(() => {});
      setStatus({ type: 'ok', text: t('Saved', 'Đã lưu') });
    } catch (e) {
      setStatus({ type: 'err', text: toAppError(e).userMessage });
    }
  };

  const onTest = async () => {
    setStatus(null);
    try {
      const msg = await testConnection(form);
      setStatus({ type: 'ok', text: msg });
    } catch (e: unknown) {
      setStatus({ type: 'err', text: e instanceof Error ? e.message : 'Failed' });
    }
  };

  const models = PROVIDER_MODELS[form.provider] || [];

  const resizeTa = () => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
    el.style.overflowY = 'hidden';
  };

  const todayLabel = t('TODAY', 'TODAY');
  const q = historyQuery.trim().toLowerCase();
  const filteredConversations = q
    ? conversations.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.messages.some((m) => m.content.toLowerCase().includes(q))
      )
    : conversations;
  const groupToday = filteredConversations.filter((c) => {
    const d = new Date(c.updatedAt);
    const n = new Date();
    return d.toDateString() === n.toDateString();
  });
  const groupOlder = filteredConversations.filter((c) => {
    const d = new Date(c.updatedAt);
    const n = new Date();
    return d.toDateString() !== n.toDateString();
  });

  /* ---------- ONBOARDING ---------- */
  if (view === 'onboarding') {
    const steps = 4;
    return (
      <div className="flex h-full flex-col bg-zinc-50 text-zinc-900 dark:bg-[#0b0b0f] dark:text-white">
        <header className="flex items-center gap-2 px-4 py-3">
          <div className="h-3 w-3 rounded-sm bg-violet-500" />
          <span className="text-sm font-medium text-zinc-500 dark:text-zinc-300">AI Helper</span>
        </header>
        <div className="flex flex-1 flex-col items-center justify-center px-6 pb-8 animate-[fadeIn_0.35s_ease-out]">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-indigo-600 shadow-lg shadow-violet-500/30">
            <span className="text-2xl">✨</span>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">
            {t('Welcome to AI Helper', 'Chào mừng đến AI Helper')}
          </h1>
          <p className="mt-1 text-center text-sm text-zinc-500">
            BYOK — {t('keys encrypted in local vault.', 'key mã hóa trong vault cục bộ.')}
          </p>
          <div className="mt-4 flex gap-1.5">
            {Array.from({ length: steps }).map((_, i) => (
              <span
                key={i}
                className={`h-1.5 w-1.5 rounded-full transition ${
                  i === onboardStep ? 'bg-violet-400' : 'bg-zinc-600'
                }`}
              />
            ))}
          </div>

          {/* Step 0: Vault password */}
          {onboardStep === 0 && (
            <div className="mt-8 w-full max-w-sm animate-[slideUp_0.3s_ease-out] rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/80">
              <p className="mb-3 text-sm text-zinc-500">
                {t('1. Create vault password', '1. Tạo mật khẩu vault')}
              </p>
              <input
                type="password"
                value={vaultPassword}
                onChange={(e) => setVaultPassword(e.target.value)}
                placeholder={t('Password (min 6)', 'Mật khẩu (≥6)')}
                className="mb-2 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-4 py-3 text-sm outline-none focus:border-violet-500 dark:border-zinc-700 dark:bg-zinc-950"
              />
              <input
                type="password"
                value={vaultPassword2}
                onChange={(e) => setVaultPassword2(e.target.value)}
                placeholder={t('Confirm password', 'Xác nhận mật khẩu')}
                className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-4 py-3 text-sm outline-none focus:border-violet-500 dark:border-zinc-700 dark:bg-zinc-950"
              />
              <p className="mt-2 text-xs text-zinc-500">
                {t(
                  'Password is never stored. Required to unlock API keys each session.',
                  'Mật khẩu không được lưu. Cần để mở khóa API key mỗi phiên.'
                )}
              </p>
            </div>
          )}

          {/* Step 1: Provider */}
          {onboardStep === 1 && (
            <div className="mt-8 w-full max-w-sm animate-[slideUp_0.3s_ease-out] rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/80">
              <p className="mb-3 text-sm text-zinc-500">
                {t('2. Choose AI provider', '2. Chọn nhà cung cấp AI')}
              </p>
              {(['gemini', 'openai', 'anthropic'] as AIProvider[]).map((p) => {
                const labels = { gemini: 'Google Gemini', openai: 'OpenAI', anthropic: 'Anthropic' };
                const active = form.provider === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        provider: p,
                        apiEndpoint: PROVIDER_DEFAULTS[p].endpoint,
                        model: PROVIDER_DEFAULTS[p].model
                      })
                    }
                    className={`mb-2 w-full rounded-xl py-3 text-sm font-medium transition ${
                      active
                        ? 'bg-violet-600/30 text-violet-700 ring-1 ring-violet-500 dark:text-violet-200'
                        : 'bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    {labels[p]}
                  </button>
                );
              })}
            </div>
          )}

          {/* Step 2: API key */}
          {onboardStep === 2 && (
            <div className="mt-8 w-full max-w-sm animate-[slideUp_0.3s_ease-out] rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/80">
              <p className="mb-3 text-sm text-zinc-500">
                {t('3. Enter API key', '3. Nhập API key')}
              </p>
              <input
                type="password"
                value={form.apiKey}
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                placeholder="API Key"
                autoComplete="off"
                className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-4 py-3 text-sm outline-none focus:border-violet-500 dark:border-zinc-700 dark:bg-zinc-950"
              />
              <p className="mt-2 text-xs leading-relaxed text-zinc-500">
                {t(
                  'Key is encrypted with your vault password. Never sent to our servers.',
                  'Key được mã hóa bằng mật khẩu vault. Không gửi lên server của chúng tôi.'
                )}
              </p>
            </div>
          )}

          {/* Step 3: Validate */}
          {onboardStep === 3 && (
            <div className="mt-8 w-full max-w-sm animate-[slideUp_0.3s_ease-out] rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/80">
              <p className="mb-3 text-sm text-zinc-500">
                {t('4. Validate connection', '4. Kiểm tra kết nối')}
              </p>
              <p className="text-xs text-zinc-500">
                {form.provider} · {form.model}
              </p>
              {status && (
                <p
                  className={`mt-3 text-xs ${
                    status.type === 'ok' ? 'text-emerald-600' : 'text-red-500'
                  }`}
                >
                  {status.text}
                </p>
              )}
              <button
                type="button"
                className="mt-3 w-full rounded-xl border border-zinc-300 py-2 text-sm dark:border-zinc-700"
                onClick={async () => {
                  try {
                    // ensure vault + key stored then test
                    if (!(await hasVault())) {
                      await createVault(vaultPassword, {
                        provider: form.provider,
                        apiKey: form.apiKey
                      });
                    } else if (form.apiKey) {
                      await setProviderKey(form.provider, form.apiKey);
                    }
                    const msg = await testConnection({ ...form, apiKey: '' });
                    setStatus({ type: 'ok', text: msg });
                  } catch (e) {
                    const err = toAppError(e);
                    setStatus({ type: 'err', text: err.userMessage });
                  }
                }}
              >
                {t('Test connection', 'Kiểm tra kết nối')}
              </button>
            </div>
          )}
        </div>

        <div className="space-y-2 px-6 pb-6">
          <div className="flex gap-2">
            {onboardStep > 0 && (
              <button
                type="button"
                onClick={async () => {
                  const step = onboardStep - 1;
                  setOnboardStep(step);
                  await saveSettings({ onboardingStep: step });
                }}
                className="flex-1 rounded-2xl border border-zinc-300 py-3 text-sm font-medium dark:border-zinc-700"
              >
                {t('Back', 'Quay lại')}
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                if (onboardStep === 0) {
                  if (vaultPassword.length < 6 || vaultPassword !== vaultPassword2) {
                    setStatus({
                      type: 'err',
                      text: t('Passwords must match (min 6).', 'Mật khẩu phải khớp (≥6).')
                    });
                    return;
                  }
                  setStatus(null);
                  setOnboardStep(1);
                  await saveSettings({ onboardingStep: 1 });
                  return;
                }
                if (onboardStep === 1) {
                  setOnboardStep(2);
                  await saveSettings({ onboardingStep: 2, provider: form.provider, model: form.model });
                  return;
                }
                if (onboardStep === 2) {
                  if (!form.apiKey.trim()) {
                    setStatus({ type: 'err', text: t('API key required', 'Cần API key') });
                    return;
                  }
                  try {
                    if (!(await hasVault())) {
                      await createVault(vaultPassword, {
                        provider: form.provider,
                        apiKey: form.apiKey
                      });
                    } else {
                      if (!isVaultUnlocked()) await unlockVault(vaultPassword);
                      await setProviderKey(form.provider, form.apiKey);
                    }
                    setForm({ ...form, apiKey: '' });
                    setOnboardStep(3);
                    await saveSettings({
                      onboardingStep: 3,
                      vaultConfigured: true,
                      apiKey: ''
                    });
                  } catch (e) {
                    setStatus({ type: 'err', text: toAppError(e).userMessage });
                  }
                  return;
                }
                // step 3 finish
                const next = await saveSettings({
                  ...form,
                  apiKey: '',
                  onboardingComplete: true,
                  onboardingStep: 3,
                  vaultConfigured: true
                });
                setSettings(next);
                setForm({ ...next, apiKey: '' });
                setNeedsUnlock(false);
                setView('chat');
              }}
              className="flex-1 rounded-2xl bg-violet-500 py-3 text-sm font-semibold text-white shadow-lg shadow-violet-500/25"
            >
              {onboardStep === 3 ? t('Finish', 'Hoàn tất') : t('Continue', 'Tiếp')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (view === 'history') {
    return (
      <div className="flex h-full flex-col bg-zinc-50 text-zinc-900 dark:bg-[#0b0b0f] dark:text-white animate-[fadeIn_0.25s_ease-out]">
        <header className="flex items-center justify-between px-4 py-3">
          <h1 className="text-base font-semibold">{t('History', 'Lịch sử')}</h1>
          <button type="button" onClick={() => setView('chat')} className="text-zinc-400 hover:text-white">
            ✕
          </button>
        </header>
        <div className="px-4">
          <button
            type="button"
            onClick={async () => {
              const id = uid();
              setConversationId(id);
              conversationIdRef.current = id;
              setMessages([]);
              messagesRef.current = [];
              await setActiveId(id);
              setView('chat');
            }}
            className="w-full rounded-2xl bg-zinc-200 py-3 text-sm font-medium text-violet-700 ring-1 ring-zinc-300 transition hover:bg-zinc-300 dark:bg-zinc-800/90 dark:text-violet-300 dark:ring-zinc-700 dark:hover:bg-zinc-800"
          >
            {t('New chat', 'Chat mới')}
          </button>
          <input
            type="search"
            value={historyQuery}
            onChange={(e) => setHistoryQuery(e.target.value)}
            placeholder={t('Search chats…', 'Tìm kiếm hội thoại…')}
            className="mt-3 w-full rounded-2xl border border-zinc-300 bg-white px-4 py-2.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
        </div>
        <div className="mt-4 flex-1 overflow-y-auto px-4 pb-4">
          {groupToday.length > 0 && (
            <>
              <p className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-500">{todayLabel}</p>
              <div className="space-y-2">
                {groupToday.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center gap-2 rounded-2xl bg-violet-950/50 px-3 py-3 ring-1 ring-violet-900/50"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-sm text-zinc-200"
                      onClick={() => {
                        setConversationId(c.id);
                        setMessages(c.messages);
                        void setActiveId(c.id);
                        setView('chat');
                      }}
                    >
                      {c.title}
                    </button>
                    <button
                      type="button"
                      className="text-zinc-500 hover:text-red-400"
                      onClick={async () => {
                        await deleteConversation(c.id);
                        const list = await getConversations();
                        setConversations(list);
                        if (conversationId === c.id) {
                          const nid = uid();
                          setConversationId(nid);
                          conversationIdRef.current = nid;
                          setMessages([]);
                          messagesRef.current = [];
                          await setActiveId(nid);
                          setView('chat');
                        }
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
          {groupOlder.length > 0 && (
            <>
              <p className="mb-2 mt-4 text-[11px] font-semibold tracking-wider text-zinc-500">
                {t('EARLIER', 'TRƯỚC ĐÓ')}
              </p>
              <div className="space-y-2">
                {groupOlder.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center gap-2 rounded-2xl bg-zinc-900 px-3 py-3 ring-1 ring-zinc-800"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-sm text-zinc-200"
                      onClick={() => {
                        setConversationId(c.id);
                        setMessages(c.messages);
                        void setActiveId(c.id);
                        setView('chat');
                      }}
                    >
                      {c.title}
                    </button>
                    <button
                      type="button"
                      className="text-zinc-500 hover:text-red-400"
                      onClick={async () => {
                        await deleteConversation(c.id);
                        const list = await getConversations();
                        setConversations(list);
                        if (conversationId === c.id) {
                          const nid = uid();
                          setConversationId(nid);
                          conversationIdRef.current = nid;
                          setMessages([]);
                          messagesRef.current = [];
                          await setActiveId(nid);
                          setView('chat');
                        }
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
          {conversations.length === 0 && (
            <p className="mt-8 text-center text-sm text-zinc-500">{t('No chats yet', 'Chưa có hội thoại')}</p>
          )}
        </div>
        <div className="p-4">
          <button
            type="button"
            onClick={async () => {
              await clearConversations();
              setConversations([]);
              const nid = uid();
              setConversationId(nid);
              conversationIdRef.current = nid;
              setMessages([]);
              messagesRef.current = [];
              await setActiveId(nid);
            }}
            className="w-full rounded-2xl bg-red-950/60 py-3 text-sm font-medium text-red-400 ring-1 ring-red-900/50"
          >
            {t('Clear all history', 'Xóa toàn bộ lịch sử')}
          </button>
        </div>
      </div>
    );
  }

  /* ---------- SETTINGS ---------- */
  if (view === 'settings') {
    return (
      <div className="flex h-full flex-col bg-zinc-50 text-zinc-900 dark:bg-[#0b0b0f] dark:text-white animate-[fadeIn_0.25s_ease-out]">
        <header className="flex items-center gap-3 px-4 py-3">
          <button type="button" onClick={() => setView('chat')} className="text-zinc-400 hover:text-white">
            ←
          </button>
          <h1 className="text-base font-semibold">{t('Settings', 'Cài đặt')}</h1>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-6">
          <Field label={t('AI provider', 'Nhà cung cấp AI')}>
            <select
              className="field"
              value={form.provider}
              onChange={(e) => {
                const p = e.target.value as AIProvider;
                setForm({
                  ...form,
                  provider: p,
                  apiEndpoint: PROVIDER_DEFAULTS[p].endpoint,
                  model: PROVIDER_DEFAULTS[p].model
                });
              }}
            >
              <option value="gemini">Google Gemini</option>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
            </select>
          </Field>

          <Field label="API Key">
            <input
              type="password"
              className="field"
              value={form.apiKey}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              placeholder="••••••••"
            />
          </Field>

          <Field label="Model">
            <select
              className="field"
              value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('UI language', 'Ngôn ngữ giao diện')}>
              <select
                className="field"
                value={form.language}
                onChange={(e) => setForm({ ...form, language: e.target.value as 'en' | 'vi' })}
              >
                <option value="vi">Tiếng Việt</option>
                <option value="en">English</option>
              </select>
            </Field>
            <Field label={t('Translate to', 'Ngôn ngữ dịch')}>
              <select
                className="field"
                value={form.targetLanguage || 'auto'}
                onChange={(e) =>
                  setForm({ ...form, targetLanguage: e.target.value as 'en' | 'vi' | 'auto' })
                }
              >
                <option value="auto">Auto</option>
                <option value="en">English</option>
                <option value="vi">Tiếng Việt</option>
              </select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Theme', 'Giao diện')}>
              <select
                className="field"
                value={form.theme}
                onChange={(e) => setForm({ ...form, theme: e.target.value as Settings['theme'] })}
              >
                <option value="system">{t('System', 'Hệ thống')}</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </Field>
            <Field label={t('Response style', 'Phong cách trả lời')}>
              <select
                className="field"
                value={form.responseStyle}
                onChange={(e) =>
                  setForm({ ...form, responseStyle: e.target.value as Settings['responseStyle'] })
                }
              >
                <option value="concise">{t('Concise', 'Ngắn gọn')}</option>
                <option value="balanced">{t('Balanced', 'Cân bằng')}</option>
                <option value="detailed">{t('Detailed', 'Chi tiết')}</option>
              </select>
            </Field>
          </div>

          <div>
            <div className="mb-2 flex justify-between text-xs text-zinc-400">
              <span>Temperature ({form.temperature.toFixed(1)})</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.1}
              value={form.temperature}
              onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })}
              className="w-full accent-violet-500"
            />
          </div>

          <Field label="Max tokens">
            <input
              type="number"
              className="field"
              value={form.maxTokens}
              onChange={(e) => setForm({ ...form, maxTokens: Number(e.target.value) || 2048 })}
            />
          </Field>

          <Field label={t("Context strategy", "Chiến lược ngữ cảnh (ADR-016)")}>
            <select
              className="field"
              value={form.contextStrategy || "smart-extraction"}
              onChange={(e) =>
                setForm({
                  ...form,
                  contextStrategy: e.target.value as Settings["contextStrategy"]
                })
              }
            >
              <option value="full">full — PageContent 40% W</option>
              <option value="smart-extraction">smart-extraction — 20% W</option>
              <option value="rolling-summary">rolling-summary — 0% W</option>
            </select>
          </Field>

          {status && (
            <div
              role="status"
              className={`flex items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs animate-[slideUp_0.25s_ease-out] ${
                status.type === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-50 text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-950/50 dark:text-emerald-200'
                  : 'border-red-500/40 bg-red-50 text-red-800 dark:border-red-400/30 dark:bg-red-950/50 dark:text-red-200'
              }`}
            >
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white ${
                  status.type === 'ok' ? 'bg-emerald-500' : 'bg-red-500'
                }`}
              >
                {status.type === 'ok' ? '✓' : '!'}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {status.type === 'ok'
                    ? t('Success', 'Thành công')
                    : t('Error', 'Lỗi')}
                </p>
                <p className="mt-0.5 leading-relaxed opacity-90">{status.text}</p>
              </div>
              <button
                type="button"
                className="shrink-0 text-[11px] opacity-60 hover:opacity-100"
                onClick={() => setStatus(null)}
                aria-label="Dismiss"
              >
                ✕
              </button>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => void onTest()}
              className="flex-1 rounded-2xl border border-zinc-700 py-3 text-sm font-medium"
            >
              {t('Test connection', 'Kiểm tra kết nối')}
            </button>
            <button
              type="button"
              onClick={() => void onSaveSettings()}
              className="flex-1 rounded-2xl bg-violet-500 py-3 text-sm font-semibold text-white"
            >
              {t('Save settings', 'Lưu cài đặt')}
            </button>
          </div>

          <div className="pt-2">
            <p className="mb-2 text-xs text-zinc-500">Import Skill (skills.sh YAML URL)</p>
            <input
              className="field mb-2"
              placeholder="https://…/skill.yaml"
              id="skill-url"
            />
            <button type="button" className="text-sm text-violet-400 hover:text-violet-300">
              Preview & Import
            </button>
          </div>
        </div>
        <style>{`
          .field {
            width: 100%;
            border-radius: 0.9rem;
            border: 1px solid #3f3f46;
            background: #09090b;
            padding: 0.7rem 0.9rem;
            font-size: 0.875rem;
            color: #f4f4f5;
            outline: none;
          }
          .field:focus { border-color: #8b5cf6; }
        `}</style>
      </div>
    );
  }

  if (needsUnlock) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-zinc-50 px-6 dark:bg-[#0b0b0f]">
        <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
            {t('Unlock vault', 'Mở khóa vault')}
          </h2>
          <p className="mt-1 text-xs text-zinc-500">
            {t('Enter vault password to use API keys this session.', 'Nhập mật khẩu vault để dùng API key trong phiên này.')}
          </p>
          <input
            type="password"
            value={unlockPw}
            onChange={(e) => setUnlockPw(e.target.value)}
            className="mt-4 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-4 py-3 text-sm outline-none focus:border-violet-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
            placeholder="••••••••"
          />
          {status?.type === 'err' && (
            <p className="mt-2 text-xs text-red-500">{status.text}</p>
          )}
          <button
            type="button"
            className="mt-4 w-full rounded-2xl bg-violet-500 py-3 text-sm font-semibold text-white"
            onClick={async () => {
              try {
                await unlockVault(unlockPw);
                setUnlockPw('');
                setNeedsUnlock(false);
                setStatus(null);
              } catch (e) {
                setStatus({ type: 'err', text: toAppError(e).userMessage });
              }
            }}
          >
            {t('Unlock', 'Mở khóa')}
          </button>
        </div>
      </div>
    );
  }

  /* ---------- CHAT ---------- */
  return (
    <div className="flex h-full flex-col bg-zinc-50 text-zinc-900 dark:bg-[#0b0b0f] dark:text-white">
      {!online && (
        <div
          role="alert"
          className="mx-3 mt-2 flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2.5 text-amber-900 shadow-sm animate-[slideUp_0.28s_ease-out] dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
        >
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[12px] font-bold text-white">
            !
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold tracking-wide">
              {t('No connection', 'Mất kết nối')}
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed opacity-90">
              {t(
                'Check your network and try again. Messages cannot be sent offline.',
                'Kiểm tra mạng và thử lại. Không thể gửi tin khi offline.'
              )}
            </p>
          </div>
        </div>
      )}
      <header className="flex items-center justify-between border-b border-zinc-200 px-3 py-2.5 dark:border-zinc-900">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-sm shadow">
            ✨
          </div>
          <div>
            <div className="text-sm font-semibold">AI Helper</div>
            <div className="text-[10px] text-zinc-500">{settings.model}</div>
          </div>
        </div>
        <div className="flex gap-1">
          <IconBtn label={t('History', 'Lịch sử')} onClick={() => setView('history')}>
            ☰
          </IconBtn>
          <IconBtn label={t('Settings', 'Cài đặt')} onClick={() => setView('settings')}>
            ⚙
          </IconBtn>
        </div>
      </header>

      <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
        {messages.length === 0 && (
          <div className="mx-auto mt-8 max-w-sm animate-[fadeIn_0.4s_ease-out] px-2 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-indigo-600 shadow-lg shadow-violet-500/20">
              ✨
            </div>
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
              {t('Select text → right‑click → AI Helper', 'Bôi đen → chuột phải → AI Helper')}
            </p>
            <p className="mt-2 text-xs text-zinc-500">
              {t('Or summarize this page:', 'Hoặc tóm tắt trang này:')}
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {(
                [
                  ['default', t('Summary', 'Tóm tắt')],
                  ['brief', t('Brief', 'Ngắn')],
                  ['detailed', t('Detailed', 'Chi tiết')],
                  ['keypoints', t('Key points', 'Điểm chính')]
                ] as [PageSummaryMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    chrome.runtime.sendMessage(
                      { type: 'SUMMARIZE_ACTIVE_PAGE', mode },
                      () => void chrome.runtime.lastError
                    );
                  }}
                  className="rounded-full border border-zinc-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-zinc-700 transition hover:border-violet-400 hover:text-violet-700 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-violet-500 dark:hover:text-violet-300"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => {
          const title = m.action ? actionTitle(m.action, lang) : '';
          const isUser = m.role === 'user';
          const displayText =
            isUser && title
              ? m.content.replace(new RegExp(`^${title}\\s*`, 'i'), '').trim() || m.content
              : m.content;
          return (
            <div
              key={m.id}
              className={`flex gap-2 animate-[slideUp_0.28s_cubic-bezier(0.22,1,0.36,1)] ${
                isUser ? 'flex-row-reverse' : ''
              }`}
            >
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                  isUser
                    ? 'bg-violet-500 text-white'
                    : 'bg-gradient-to-br from-violet-500 to-indigo-500 text-white'
                }`}
              >
                {isUser ? 'U' : '✨'}
              </div>
              <div className={`max-w-[88%] ${isUser ? 'items-end' : ''}`}>
                <div
                  className={`relative rounded-2xl px-3.5 py-3 text-sm leading-relaxed shadow-lg ${
                    isUser
                      ? 'bg-gradient-to-br from-violet-500 to-indigo-600 text-white'
                      : m.error
                        ? 'border border-red-500/40 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-950/60 dark:text-red-200'
                        : 'border border-zinc-200 bg-white text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100'
                  }`}
                >
                  {title && (
                    <span
                      className={`absolute -top-2.5 ${
                        isUser ? 'right-2' : 'right-2'
                      } rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-600 shadow`}
                    >
                      {title}
                    </span>
                  )}
                  {isUser ? (
                    <div className="whitespace-pre-wrap break-words pt-1 text-left opacity-95">
                      {displayText.length > 600 ? `${displayText.slice(0, 600)}…` : displayText}
                    </div>
                  ) : m.error ? (
                    <div className="pt-1 text-left">
                      <div className="mb-1.5 flex items-center gap-1.5">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[11px] font-bold text-white">
                          !
                        </span>
                        <span className="text-[11px] font-bold uppercase tracking-wide text-red-600 dark:text-red-300">
                          {t('Error', 'Lỗi')}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed opacity-95">
                        {m.content}
                      </p>
                    </div>
                  ) : (
                    <div className="prose prose-sm max-w-none pt-1 text-left dark:prose-invert">
                      <ReactMarkdown>{m.content}</ReactMarkdown>
                    </div>
                  )}
                </div>
                {!isUser && !m.error && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    <SmallBtn
                      onClick={() => {
                        const idx = messages.findIndex((x) => x.id === m.id);
                        let userText = '';
                        let userAction: AIAction = m.action || 'chat';
                        for (let i = idx - 1; i >= 0; i--) {
                          if (messages[i].role === 'user') {
                            userAction = messages[i].action || userAction;
                            const ttitle = ACTION_TITLES[userAction] || '';
                            userText = messages[i].content
                              .replace(new RegExp('^' + ttitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'), '')
                              .trim();
                            break;
                          }
                        }
                        if (!userText) return;
                        setMessages((prev) => {
                          const next = prev.filter((x) => x.id !== m.id);
                          messagesRef.current = next;
                          return next;
                        });
                        void runAction(userAction, userText);
                      }}
                    >
                      {t('Regenerate', 'Tạo lại')}
                    </SmallBtn>
                    <SmallBtn onClick={() => navigator.clipboard.writeText(m.content)}>Copy</SmallBtn>
                    <SmallBtn
                      onClick={() => {
                        const safe = (title || 'AI_Helper').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 40);
                        void downloadPdf(safe + '.pdf', title || 'AI Helper', m.content);
                      }}
                    >
                      PDF
                    </SmallBtn>
                    <SmallBtn
                      onClick={() => {
                        const safe = (title || 'AI_Helper').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 40);
                        void downloadPptx(safe + '.pptx', title || 'AI Helper', m.content);
                      }}
                    >
                      PPTX
                    </SmallBtn>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {busy && (
          <div className="flex items-center gap-2 px-1 text-xs text-zinc-500">
            <span className="h-2 w-2 animate-pulse rounded-full bg-violet-500" />
            {t('Thinking…', 'Đang suy nghĩ…')}
          </div>
        )}
      </div>

      {/* Input bar + circular send like screenshot */}
      <div className="border-t border-zinc-900 p-3">
        <div className="flex items-end gap-2">
          <div className="flex min-h-[48px] flex-1 items-end rounded-2xl border border-zinc-800 bg-zinc-900/80 px-3 py-2">
            <textarea
              ref={taRef}
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                resizeTa();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void onSend();
                }
              }}
              placeholder={t('Ask anything…', 'Hỏi bất kỳ điều gì…')}
              className="no-scrollbar max-h-[120px] min-h-[28px] w-full resize-none bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
              style={{ overflowY: 'hidden' }}
            />
          </div>
          <button
            type="button"
            disabled={busy || !input.trim()}
            onClick={() => void onSend()}
            aria-label="Send"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-violet-400 text-white shadow-lg shadow-violet-500/30 transition hover:bg-violet-300 disabled:opacity-40"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M3 11.5 20 4l-6.5 16-2.2-6.3L3 11.5z" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs text-zinc-400">{label}</label>
      {children}
    </div>
  );
}

function IconBtn({
  children,
  onClick,
  label
}: {
  children: React.ReactNode;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      title={label}
      onClick={onClick}
      className="rounded-lg px-2.5 py-1.5 text-sm text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
    >
      {children}
    </button>
  );
}

function SmallBtn({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg bg-zinc-800 px-2 py-1 text-[11px] font-semibold text-zinc-300 transition hover:bg-zinc-700"
    >
      {children}
    </button>
  );
}
