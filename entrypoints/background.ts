import { isAllowedMessageType, assertInternalSender } from '../lib/security/message-guard';
import { setPending } from '../lib/storage';
import type { AIAction, PageSummaryMode } from '../lib/types';

type MenuDef = {
  id: string;
  titleEn: string;
  titleVi: string;
  contexts: ('selection' | 'page')[];
  action: AIAction;
  mode?: PageSummaryMode;
};

const MENU: MenuDef[] = [
  { id: 'explain', titleEn: 'Explain', titleVi: 'Giải thích', contexts: ['selection'], action: 'explain' },
  { id: 'summarize', titleEn: 'Summarize', titleVi: 'Tóm tắt', contexts: ['selection'], action: 'summarize' },
  { id: 'translate', titleEn: 'Translate', titleVi: 'Dịch', contexts: ['selection'], action: 'translate' },
  { id: 'rewrite', titleEn: 'Rewrite', titleVi: 'Viết lại', contexts: ['selection'], action: 'rewrite' },
  { id: 'grammar', titleEn: 'Grammar Check', titleVi: 'Kiểm tra ngữ pháp', contexts: ['selection'], action: 'grammar' },
  { id: 'solve', titleEn: 'Solve', titleVi: 'Giải', contexts: ['selection'], action: 'solve' },
  { id: 'ask', titleEn: 'Ask AI about this section', titleVi: 'Hỏi về đoạn này', contexts: ['selection'], action: 'ask' },
  // Page summary options (page context)
  {
    id: 'page_summarize',
    titleEn: 'Summarize page',
    titleVi: 'Tóm tắt trang',
    contexts: ['page'],
    action: 'page_summarize',
    mode: 'default'
  },
  {
    id: 'page_summarize_brief',
    titleEn: 'Brief page summary',
    titleVi: 'Tóm tắt trang (ngắn)',
    contexts: ['page'],
    action: 'page_summarize',
    mode: 'brief'
  },
  {
    id: 'page_summarize_detailed',
    titleEn: 'Detailed page summary',
    titleVi: 'Tóm tắt trang (chi tiết)',
    contexts: ['page'],
    action: 'page_summarize',
    mode: 'detailed'
  },
  {
    id: 'page_summarize_keypoints',
    titleEn: 'Page key points',
    titleVi: 'Điểm chính của trang',
    contexts: ['page'],
    action: 'page_summarize',
    mode: 'keypoints'
  }
];

async function getUiLang(): Promise<'en' | 'vi'> {
  try {
    const r = await chrome.storage.local.get('ai_helper_settings');
    return r?.ai_helper_settings?.language === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
}

async function registerMenus() {
  const lang = await getUiLang();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'ai-helper-root',
      title: 'AI Helper',
      contexts: ['selection', 'page']
    });
    for (const item of MENU) {
      chrome.contextMenus.create({
        id: `ai-helper-${item.id}`,
        parentId: 'ai-helper-root',
        title: lang === 'en' ? item.titleEn : item.titleVi,
        contexts: item.contexts
      });
    }
  });
}

async function extractPageText(tabId: number): Promise<string> {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const clone = document.body.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('script,style,noscript,svg,iframe,nav,footer').forEach((el) => el.remove());
        const text = (clone.innerText || '')
          .replace(/\s+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        return text.slice(0, 50000);
      }
    });
    return (result as string) || '';
  } catch {
    return '';
  }
}

function resolveMenu(rawId: string): MenuDef | undefined {
  const id = rawId.replace(/^ai-helper-/, '');
  return MENU.find((m) => m.id === id);
}

export default defineBackground(() => {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!assertInternalSender(sender) || !isAllowedMessageType(msg?.type)) {
      return;
    }
    if (msg?.type === 'OPEN_SIDE_PANEL') {
      const tabId = sender.tab?.id;
      if (tabId) chrome.sidePanel.open({ tabId }).catch(() => {});
      chrome.runtime.sendMessage({ type: 'RUN_PENDING_ACTION' }).catch(() => {});
      sendResponse({ ok: true });
      return true;
    }
    if (msg?.type === 'REFRESH_MENUS') {
      void registerMenus().then(() => sendResponse({ ok: true }));
      return true;
    }
    if (msg?.type === 'SUMMARIZE_ACTIVE_PAGE') {
      void (async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id) {
          sendResponse({ ok: false });
          return;
        }
        const mode = (msg.mode as PageSummaryMode) || 'default';
        const text = await extractPageText(tab.id);
        if (!text) {
          sendResponse({ ok: false, error: 'empty' });
          return;
        }
        await setPending({ action: 'page_summarize', text, ts: Date.now(), mode });
        chrome.runtime
          .sendMessage({
            type: 'RUN_PENDING_ACTION',
            payload: { action: 'page_summarize', text, ts: Date.now(), mode }
          })
          .catch(() => {});
        try {
          await chrome.sidePanel.open({ tabId: tab.id });
        } catch {
          /* ignore */
        }
        sendResponse({ ok: true });
      })();
      return true;
    }
  });

  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.runtime.onInstalled.addListener(() => void registerMenus());
  void registerMenus();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.ai_helper_settings) void registerMenus();
  });

  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    const raw = String(info.menuItemId);
    if (!raw.startsWith('ai-helper-') || raw === 'ai-helper-root') return;
    const def = resolveMenu(raw);
    if (!def || !tab?.id) return;

    let text = (info.selectionText || '').trim();
    if (def.action === 'page_summarize') {
      text = await extractPageText(tab.id);
    }
    if (!text) return;

    await setPending({
      action: def.action,
      text,
      ts: Date.now(),
      mode: def.mode
    });
    chrome.runtime
      .sendMessage({
        type: 'RUN_PENDING_ACTION',
        payload: {
          action: def.action,
          text,
          ts: Date.now(),
          mode: def.mode
        }
      })
      .catch(() => {});
    try {
      await chrome.sidePanel.open({ tabId: tab.id });
    } catch {
      /* ignore */
    }
  });

  chrome.commands?.onCommand?.addListener(async (command) => {
    if (command !== 'open-ai-helper') return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      try {
        await chrome.sidePanel.open({ tabId: tab.id });
      } catch {
        /* ignore */
      }
    }
  });

  chrome.omnibox?.onInputEntered?.addListener(async (text) => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await setPending({ action: 'chat', text, ts: Date.now() });
    if (tab?.id) {
      try {
        await chrome.sidePanel.open({ tabId: tab.id });
      } catch {
        /* ignore */
      }
    }
  });
});
