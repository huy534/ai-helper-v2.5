import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'AI Helper',
    description: 'BYOK AI assistant — Side Panel, context menu skills, PDF/PPTX export',
    version: '2.1.1',
    permissions: ['storage', 'sidePanel', 'contextMenus', 'activeTab', 'scripting'],
    host_permissions: ['https://*/*', 'http://*/*'],
    icons: {
      '16': 'icon16.png',
      '32': 'icon32.png',
      '48': 'icon48.png',
      '128': 'icon128.png'
    },
    action: {
      default_title: 'AI Helper',
      default_icon: {
        '16': 'icon16.png',
        '32': 'icon32.png',
        '48': 'icon48.png',
        '128': 'icon128.png'
      }
    },
    side_panel: {
      default_path: 'sidepanel.html'
    },
    omnibox: {
      keyword: 'ai'
    },
    commands: {
      'open-ai-helper': {
        suggested_key: { default: 'Ctrl+Shift+A', mac: 'Command+Shift+A' },
        description: 'Open AI Helper'
      }
    }
  }
});
