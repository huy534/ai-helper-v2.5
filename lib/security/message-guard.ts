/**
 * Extension message validation — reduce spoofed runtime messages.
 */

const ALLOWED_TYPES = new Set([
  'OPEN_SIDE_PANEL',
  'RUN_PENDING_ACTION',
  'REFRESH_MENUS',
  'SUMMARIZE_ACTIVE_PAGE',
  'GET_SELECTION'
]);

export function isAllowedMessageType(type: unknown): type is string {
  return typeof type === 'string' && ALLOWED_TYPES.has(type);
}

/** Only accept messages from our extension (no external web pages via externally_connectable). */
export function assertInternalSender(sender: chrome.runtime.MessageSender): boolean {
  // Content scripts / extension pages have id === runtime.id
  if (sender.id && sender.id !== chrome.runtime.id) return false;
  return true;
}
