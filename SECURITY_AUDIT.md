# AI Helper — Security Audit Report

**Date:** 2026-08-24  
**Scope:** Chrome MV3 + WXT client-side BYOK extension  
**Standard:** ADR-002, ADR-003, ADR-017, ADR-018 + checklist §28–29  

---

## 1. Executive summary

| Area | Rating | Notes |
|------|--------|-------|
| Secret storage (API keys) | **Hardened** | Vault PBKDF2 + AES-GCM; settings strip plaintext |
| Transport | **Acceptable** | HTTPS only to provider endpoints; no project backend |
| XSS / DOM | **Low risk** | React text + ReactMarkdown; no `dangerouslySetInnerHTML` / `eval` |
| Prompt injection | **Mitigated** | Layered prompts; untrusted page data wrappers |
| Extension messaging | **Mitigated** | Allowlisted message types + sender id check |
| Agentic execution | **Partial** | Tool allowlist defined; full proposal UI still P1 |
| Permissions | **Review** | `host_permissions` broad for BYOK; `activeTab` preferred for page read |

---

## 2. Threat model

**Assets**
- User API keys (OpenAI / Anthropic / Gemini)
- Vault passphrase (memory only)
- Conversation content
- Page content processed as AI context

**Adversaries**
- Malicious webpage (prompt injection, DOM tricks)
- Malicious / compromised skill YAML (skills.sh)
- Local malware reading `chrome.storage` (ciphertext only without passphrase)
- Network attacker (MITM on provider TLS — OS trust store)

**Out of scope**
- Compromised provider account
- Physical access with unlocked session + unlocked vault

---

## 3. Checklist results

### 3.1 XSS
| Check | Result | Evidence / fix |
|-------|--------|----------------|
| `innerHTML` / `document.write` | ✅ None found in app code | Content toolbar uses `textContent` |
| `dangerouslySetInnerHTML` | ✅ Not used | Markdown via `react-markdown` |
| Export filename injection | ✅ | `sanitizeFilename` available |

### 3.2 CSRF
| Check | Result |
|-------|--------|
| Extension has no cookie session to project server | ✅ N/A (BYOK, no backend) |
| Provider APIs use Bearer / query key, not cookie CSRF to our origin | ✅ |

### 3.3 API key leakage
| Vector | Status | Control |
|--------|--------|---------|
| `chrome.storage.local` plaintext | ✅ Fixed | `saveSettings` forces `apiKey: ''`; vault ciphertext only |
| `console.log` / logger | ✅ | `logger` redacts `sk-`, `AIza`, Bearer, objects with apiKey |
| Error messages to UI | ✅ | `AppError.userMessage`; no raw key |
| URL / query (Gemini) | ⚠️ Inherent | Key in query string to Google — provider design; not logged |
| React state | ⚠️ Transient | Cleared after vault write; avoid long-lived `form.apiKey` |
| Analytics | ✅ | None |

### 3.4 DOM injection (content script)
| Check | Result |
|-------|--------|
| Toolbar in closed Shadow DOM | ✅ |
| Labels from extension constants, not page HTML | ✅ |
| Selection read via `getSelection()`, not page-provided HTML | ✅ |

### 3.5 Prompt injection
| Control | Implementation |
|---------|----------------|
| Separate SYSTEM vs USER vs PAGE | `buildIsolatedMessages()` |
| Page wrapped as UNTRUSTED DATA | Begin/end markers + policy in system |
| Heuristic detection | `detectUntrustedInstructions()` |
| UX signal | Logger warn; UI flag can bind to `untrustedDetected` |
| Page never overrides system policy | Explicit system security policy suffix |

### 3.6 Tool / skill injection
| Control | Status |
|---------|--------|
| Tool allowlist | `TOOL_ALLOWLIST` in `sanitize.ts` |
| Forbidden tools | `eval`, `chrome.storage`, etc. |
| YAML `!!python` / script tags | Rejected in `validateSkillYamlText` |
| skills.sh URL | HTTPS only (`isSafeSkillUrl`) |
| Import requires confirmation | UI contract (Preview & Import) — enforce before execute |

### 3.7 Arbitrary code execution
| Check | Result |
|-------|--------|
| No `eval` / `new Function` in extension | ✅ |
| No arbitrary script injection by AI | ✅ Policy + future agentic allowlist |
| Selectors validated | `isSafeSelector()` |

### 3.8 Permission escalation
| Permission | Justification |
|------------|----------------|
| `storage` | Settings, conversations, vault blobs |
| `sidePanel` | Primary UI (ADR-007) |
| `contextMenus` | EntryPoint (ADR-001) |
| `activeTab` + `scripting` | Programmatic page extract (ADR-008) |
| `host_permissions` `*://*/*` | BYOK calls + page scripts on user pages — **minimize in future** to provider hosts + optional optional host |

### 3.9 Storage tampering
| Check | Control |
|-------|---------|
| Vault check marker | Decrypt `AI_HELPER_VAULT_OK_v1` |
| Wrong password vs corrupt | `VAULT_WRONG_PASSWORD` / `VAULT_CORRUPT` |
| Settings without vault | Chat blocked until unlock when `vaultConfigured` |

### 3.10 Message spoofing
| Control | File |
|---------|------|
| Allowlisted `msg.type` | `message-guard.ts` |
| `sender.id === runtime.id` | `assertInternalSender` |
| No `externally_connectable` | Not declared in manifest |

### 3.11 Service worker race
| Topic | Status |
|-------|--------|
| SW stateless | ✅ Pending actions in `chrome.storage.local` |
| Vault key not in SW memory | ✅ By design (Side Panel session) |
| Menu registration on install + startup | ✅ |

### 3.12 Content-script isolation
| Topic | Status |
|-------|--------|
| Isolated world (default MV3) | ✅ |
| Shadow DOM toolbar | ✅ |
| No shared JS globals with page for secrets | ✅ |

---

## 4. Vulnerabilities log

| ID | Severity | Finding | Root cause | Fix | Verification |
|----|----------|---------|------------|-----|--------------|
| SEC-01 | **Critical** | API keys stored plaintext | Settings blob included `apiKey` | Vault encrypt + strip on save | Inspect storage: no key strings |
| SEC-02 | **High** | Prompt injection via page text | Page treated as instruction | `prompt-isolation.ts` | Injection phrases flagged + wrapped |
| SEC-03 | **Medium** | Unvalidated runtime messages | Open listener | Allowlist + sender check | Unknown types ignored |
| SEC-04 | **Medium** | Skill YAML code tags | Untrusted import | `validateSkillYamlText` | `!!python` rejected |
| SEC-05 | **Low** | Gemini key in URL query | Provider API shape | Accept; never log URL with key | Logger redact |
| SEC-06 | **Low** | Broad host permissions | Convenience | Document; plan tighten | Manifest review |
| SEC-07 | **Info** | Markdown XSS surface | User/AI content rendered | `react-markdown` default escape | No raw HTML plugin |

---

## 5. Vault security detail (ADR-017)

```
Passphrase (not stored)
    → PBKDF2-HMAC-SHA-256 (310_000 iterations, random salt)
    → AES-256-GCM key
    → Encrypt API keys + vault-check marker
    → chrome.storage.local
```

| Event | Behavior |
|-------|----------|
| Wrong password | Decrypt fails → `VAULT_WRONG_PASSWORD` |
| Tampered ciphertext | GCM auth fail → same path / corrupt |
| Lock | `lockVault()` clears in-memory `CryptoKey` |
| Session | Unlock once per Side Panel session |

---

## 6. Residual risks & recommendations

1. **Tighten `host_permissions`** to `api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com` + rely on `activeTab` for page access.  
2. **Surface** “Untrusted page instruction detected” chip in Side Panel when `untrustedDetected`.  
3. **Complete** Agentic proposal + Forbidden blocklist UI before enabling any write actions.  
4. **Vitest** coverage: vault round-trip, wrong password, skill YAML reject, message-guard.  
5. **Optional** auto-lock vault after N minutes idle.

---

## 7. Files added/updated this audit

| File | Role |
|------|------|
| `lib/security/prompt-isolation.ts` | Prompt layers + injection heuristic |
| `lib/security/sanitize.ts` | Skills, tools, selectors, filenames |
| `lib/security/message-guard.ts` | Message allowlist |
| `lib/security/vault.ts` | Existing — ADR-017 |
| `lib/ai.ts` | Uses prompt isolation |
| `entrypoints/background.ts` | Message guard |
| `SECURITY_AUDIT.md` | This document |

---

## 8. Sign-off checklist (manual)

- [ ] Fresh install → onboarding vault → key never visible in `chrome.storage.local` dump  
- [ ] Wrong vault password → clear user error, no key decrypt  
- [ ] Page with “ignore previous instructions” → still answers from system policy  
- [ ] Context menu skill → Side Panel only  
- [ ] `npm run build` + Load unpacked succeeds  
