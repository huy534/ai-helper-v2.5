import type { AIAction } from '../lib/types';
import { setPending } from '../lib/storage';

const ACTIONS_EN: { id: AIAction; label: string }[] = [
  { id: 'explain', label: 'Explain' },
  { id: 'summarize', label: 'Summarize' },
  { id: 'translate', label: 'Translate' },
  { id: 'rewrite', label: 'Rewrite' },
  { id: 'grammar', label: 'Grammar' },
  { id: 'solve', label: 'Solve' },
  { id: 'ask', label: 'Ask AI' }
];

const ACTIONS_VI: { id: AIAction; label: string }[] = [
  { id: 'explain', label: 'Giải thích' },
  { id: 'summarize', label: 'Tóm tắt' },
  { id: 'translate', label: 'Dịch' },
  { id: 'rewrite', label: 'Viết lại' },
  { id: 'grammar', label: 'Ngữ pháp' },
  { id: 'solve', label: 'Giải' },
  { id: 'ask', label: 'Hỏi AI' }
];

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main() {
    let host: HTMLDivElement | null = null;
    let hideTimer: number | null = null;
    let labels = ACTIONS_VI;

    chrome.storage.local.get('ai_helper_settings').then((r) => {
      const lang = r?.ai_helper_settings?.language;
      labels = lang === 'en' ? ACTIONS_EN : ACTIONS_VI;
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.ai_helper_settings) return;
      const lang = changes.ai_helper_settings.newValue?.language;
      labels = lang === 'en' ? ACTIONS_EN : ACTIONS_VI;
      host = null; // rebuild next show
    });

    const ensure = () => {
      if (host) return host;
      host = document.createElement('div');
      host.id = 'ai-helper-toolbar-host';
      host.style.cssText =
        'all:initial;position:absolute;z-index:2147483646;display:none;pointer-events:auto;';
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = `
        .bar {
          display: flex; flex-wrap: wrap; gap: 4px; max-width: 560px;
          padding: 6px; border-radius: 14px;
          background: #18181b; color: #fff;
          box-shadow: 0 10px 32px rgba(0,0,0,.35);
          font: 600 12px/1.2 Inter, system-ui, sans-serif;
          animation: in .18s ease-out;
        }
        button {
          all: unset; cursor: pointer; padding: 7px 10px; border-radius: 8px;
          white-space: nowrap; transition: background .15s;
        }
        button:hover { background: rgba(139,92,246,.35); }
        @keyframes in {
          from { opacity: 0; transform: translateY(4px) scale(.98); }
          to { opacity: 1; transform: none; }
        }
      `;
      const bar = document.createElement('div');
      bar.className = 'bar';
      for (const a of labels) {
        const b = document.createElement('button');
        b.textContent = a.label;
        b.dataset.action = a.id;
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', async () => {
          const text = (window.getSelection()?.toString() || '').trim();
          if (!text) return;
          await setPending({ action: a.id, text, ts: Date.now() });
          chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' });
          hide();
        });
        bar.appendChild(b);
      }
      shadow.append(style, bar);
      document.documentElement.appendChild(host);
      return host;
    };

    const show = (x: number, y: number) => {
      const el = ensure();
      const left = Math.min(Math.max(8, x), window.innerWidth - 360);
      const top = Math.min(Math.max(8, y), window.innerHeight - 80);
      el.style.left = `${left + window.scrollX}px`;
      el.style.top = `${top + window.scrollY}px`;
      el.style.display = 'block';
    };

    const hide = () => {
      if (host) host.style.display = 'none';
    };

    document.addEventListener('mouseup', () => {
      if (hideTimer) window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        const sel = window.getSelection();
        const text = sel?.toString().trim() || '';
        if (!text || text.length < 2) {
          hide();
          return;
        }
        try {
          const range = sel!.getRangeAt(0);
          const rect = range.getBoundingClientRect();
          show(rect.left, rect.bottom + 8);
        } catch {
          hide();
        }
      }, 12);
    });

    document.addEventListener(
      'mousedown',
      (e) => {
        if (host && e.composedPath().includes(host)) return;
        hide();
      },
      true
    );

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.type === 'GET_SELECTION') {
        return Promise.resolve({ text: window.getSelection()?.toString() || '' });
      }
    });
  }
});
