/**
 * ADR-017 Vault: passphrase → PBKDF2 → AES-GCM
 * Password never persisted. Session holds CryptoKey in memory only.
 */
import { AppError } from '../errors';
import { logger } from '../logger';

const VAULT_KEY = 'ai_helper_vault';
const CHECK_PLAIN = 'AI_HELPER_VAULT_OK_v1';
const PBKDF2_ITERATIONS = 310_000;

export type EncryptedBlob = {
  salt: string; // base64
  iv: string;
  ciphertext: string;
};

export type VaultRecord = {
  version: 1;
  /** Encrypted CHECK_PLAIN — used to verify password */
  check: EncryptedBlob;
  /** provider id → encrypted API key */
  keys: Record<string, EncryptedBlob>;
};

let sessionKey: CryptoKey | null = null;
let sessionUnlocked = false;

function b64(buf: ArrayBuffer | Uint8Array): string {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveKey'
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptWithKey(key: CryptoKey, plain: string): Promise<EncryptedBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const salt = crypto.getRandomValues(new Uint8Array(16)); // unused for existing key path; kept for blob shape consistency when re-keying
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plain)
  );
  return { salt: b64(salt), iv: b64(iv), ciphertext: b64(ct) };
}

async function decryptWithKey(key: CryptoKey, blob: EncryptedBlob): Promise<string> {
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(blob.iv) },
      key,
      fromB64(blob.ciphertext)
    );
    return new TextDecoder().decode(pt);
  } catch {
    throw new AppError({
      code: 'VAULT_WRONG_PASSWORD',
      message: 'Decrypt failed',
      userMessage: 'Wrong vault password or corrupted data.',
      retryable: false
    });
  }
}

export function isVaultUnlocked(): boolean {
  return sessionUnlocked && !!sessionKey;
}

export function lockVault(): void {
  sessionKey = null;
  sessionUnlocked = false;
  logger.info('Vault locked');
}

export async function loadVaultRecord(): Promise<VaultRecord | null> {
  const r = await chrome.storage.local.get(VAULT_KEY);
  return (r[VAULT_KEY] as VaultRecord) || null;
}

async function saveVaultRecord(rec: VaultRecord): Promise<void> {
  await chrome.storage.local.set({ [VAULT_KEY]: rec });
}

/** Create vault with password + optional initial provider key */
export async function createVault(
  password: string,
  initial?: { provider: string; apiKey: string }
): Promise<void> {
  if (!password || password.length < 6) {
    throw new AppError({
      code: 'VAULT_WRONG_PASSWORD',
      message: 'Password too short',
      userMessage: 'Vault password must be at least 6 characters.',
      retryable: false
    });
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt);
  const checkInner = await encryptWithKey(key, CHECK_PLAIN);
  // Store salt on check blob for derive on unlock
  checkInner.salt = b64(salt);

  const rec: VaultRecord = { version: 1, check: checkInner, keys: {} };
  if (initial?.apiKey) {
    rec.keys[initial.provider] = await encryptWithKey(key, initial.apiKey);
  }
  await saveVaultRecord(rec);
  sessionKey = key;
  sessionUnlocked = true;
  logger.info('Vault created');
}

export async function unlockVault(password: string): Promise<void> {
  const rec = await loadVaultRecord();
  if (!rec?.check) {
    throw new AppError({
      code: 'VAULT_CORRUPT',
      message: 'No vault',
      userMessage: 'Vault not configured.',
      retryable: false
    });
  }
  const salt = fromB64(rec.check.salt);
  const key = await deriveKey(password, salt);
  const plain = await decryptWithKey(key, rec.check);
  if (plain !== CHECK_PLAIN) {
    throw new AppError({
      code: 'VAULT_CORRUPT',
      message: 'Check mismatch',
      userMessage: 'Vault data may be corrupted or tampered.',
      retryable: false
    });
  }
  sessionKey = key;
  sessionUnlocked = true;
  logger.info('Vault unlocked');
}

export async function setProviderKey(provider: string, apiKey: string): Promise<void> {
  if (!sessionKey) {
    throw new AppError({
      code: 'VAULT_LOCKED',
      message: 'Vault locked',
      userMessage: 'Unlock the vault first.',
      retryable: false
    });
  }
  const rec = (await loadVaultRecord()) || { version: 1 as const, check: null as unknown as EncryptedBlob, keys: {} };
  if (!rec.check) throw new AppError({ code: 'VAULT_CORRUPT', message: 'no check', userMessage: 'Vault corrupted.', retryable: false });
  rec.keys[provider] = await encryptWithKey(sessionKey, apiKey);
  await saveVaultRecord(rec);
}

/** Decrypt key for provider — never log return value */
export async function getProviderKey(provider: string): Promise<string | null> {
  if (!sessionKey) return null;
  const rec = await loadVaultRecord();
  const blob = rec?.keys?.[provider];
  if (!blob) return null;
  return decryptWithKey(sessionKey, blob);
}

export async function hasVault(): Promise<boolean> {
  const rec = await loadVaultRecord();
  return !!(rec?.check);
}
