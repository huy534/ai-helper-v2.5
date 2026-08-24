/**
 * Sanitization helpers — skill YAML, selectors, URLs, export filenames.
 */

const FORBIDDEN_TOOLS = new Set([
  'eval',
  'function',
  'script',
  'chrome.cookies',
  'chrome.storage',
  'fetch-arbitrary',
  'shell',
  'download-malware'
]);

/** Allowlist for agentic tools (ADR-003/018) */
export const TOOL_ALLOWLIST = new Set([
  'page.read',
  'page.extract',
  'selection.read',
  'scroll',
  'screenshot',
  'clipboard.write',
  'navigate'
]);

export function sanitizeFilename(name: string): string {
  return (name || 'file')
    .replace(/[^\w.\-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80) || 'file';
}

/** Reject CSS selectors that look like script injection */
export function isSafeSelector(selector: string): boolean {
  if (!selector || selector.length > 500) return false;
  if (/<script|javascript:|on\w+=/i.test(selector)) return false;
  if (/expression\s*\(/i.test(selector)) return false;
  return true;
}

export function isAllowedTool(tool: string): boolean {
  if (FORBIDDEN_TOOLS.has(tool)) return false;
  return TOOL_ALLOWLIST.has(tool);
}

/** Basic YAML-ish skill validation without executing content */
export function validateSkillYamlText(raw: string): {
  ok: boolean;
  errors: string[];
  name?: string;
  tools?: string[];
} {
  const errors: string[] = [];
  if (!raw || raw.length > 200_000) {
    return { ok: false, errors: ['Skill document empty or too large'] };
  }
  if (/!!(python|js|ruby|exec)/i.test(raw)) {
    errors.push('YAML tags that execute code are forbidden');
  }
  if (/<script/i.test(raw)) errors.push('Script tags are forbidden in skills');

  const nameMatch = raw.match(/^\s*name:\s*["']?([^\n"']+)/m);
  const name = nameMatch?.[1]?.trim();
  if (!name) errors.push('Missing skill name');

  const tools: string[] = [];
  const toolSection = raw.match(/tools:\s*\n((?:\s*-\s*[^\n]+\n?)+)/);
  if (toolSection) {
    for (const line of toolSection[1].split('\n')) {
      const m = line.match(/-\s*([a-z0-9._-]+)/i);
      if (m) {
        tools.push(m[1]);
        if (!isAllowedTool(m[1])) {
          errors.push(`Tool not allowlisted: ${m[1]}`);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, name, tools };
}

/** skills.sh URL must be https */
export function isSafeSkillUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname.length > 0;
  } catch {
    return false;
  }
}
