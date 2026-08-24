# AI Helper — Architecture Report (2026-08-24)

## A. Current State → Changes

### Before
- Flat `lib/` (ai, storage, types, export, token-budget)
- API keys in `chrome.storage.local` **plaintext** via `Settings.apiKey`
- Provider logic inside `lib/ai.ts`
- 2-step onboarding (provider → key)
- ADR-016 token budget present; Vault/Agentic/Skills largely missing

### After (this pass — P0/P1 foundation)
- `lib/security/vault.ts` — PBKDF2 + AES-GCM, session unlock, vault-check marker
- `lib/providers/*` — BYOKProvider adapters (OpenAI / Anthropic / Gemini) + fallback
- `lib/errors.ts` + `lib/logger.ts` — normalized errors, redacted logs
- Settings **strip apiKey** on persist
- Onboarding **4 steps**: Vault → Provider → API Key → Validate
- Session unlock gate before chat when vault locked

### Benefits
- BYOK keys no longer sit in plaintext storage
- Provider swap without UI coupling
- Single aggregated provider failure message
- Onboarding resumes via `onboardingStep`

### Risks / residual debt
- Agentic RiskLevel UI, Skill YAML engine, ArtifactSummary, ThreadAttachment banner: **scaffolded partially / still P1–P2**
- Host permissions still broad (`https://*/*`) for Gemini/OpenAI endpoints — consider narrowing later
- Service worker does not hold vault session (by design); Side Panel must unlock per session

---

## B. ADR Compliance Matrix

| ADR | Decision | Status | Notes |
|-----|----------|--------|-------|
| 001 EntryPoints | Omnibar + Side Panel + Context Menu | ✅ | Implemented |
| 002 BYOK | OpenAI/Anthropic/Gemini | ✅ | Adapters + no project backend |
| 003 HITL / Risk | RiskLevel + proposals | ⚠️ | Types/deferred UI |
| 004 Skills | Built-in + YAML | ⚠️ | Built-in actions only |
| 005 Artifacts | Preview + export | ⚠️ | PDF/PPTX export only |
| 006 Threads | Persistent named | ✅ | Conversations + history |
| 007 Side Panel | Primary surface | ✅ | |
| 008 Programmatic injection | activeTab + scripting | ✅ | Page summarize extract |
| 009 Stateless SW | storage-backed | ✅ | |
| 010 skills.sh | Import YAML | ⚠️ | UI placeholder |
| 011 Onboarding 4-step | Vault + validate | ✅ | |
| 012 ThreadAttachment | Banner | ❌ | Next |
| 013 Allow all similar | Session scope | ❌ | Next |
| 014 Ephemeral binary | ArtifactSummary | ⚠️ | Export ephemeral |
| 015 Thread drawer | History drawer | ✅ | Search added |
| 016 Token budget | 40/20/0 + history | ✅ | `token-budget.ts` |
| 017 Vault | PBKDF2+AES-GCM | ✅ | |
| 018 RiskLevel | Forbidden blocklist | ❌ | Next |
| 019 ArtifactSummary | Persist metadata | ⚠️ | Partial |

---

## C. Key changed / new files

| File | Change |
|------|--------|
| `lib/security/vault.ts` | **New** — Vault crypto |
| `lib/providers/*` | **New** — BYOK adapters + fallback |
| `lib/errors.ts` | **New** — AppError |
| `lib/logger.ts` | **New** — redacting logger |
| `lib/ai.ts` | Uses providers + vault key resolve |
| `lib/storage.ts` | Strip plaintext apiKey on save |
| `lib/types.ts` | vaultConfigured, onboardingStep, fallbackProviders |
| `entrypoints/sidepanel/App.tsx` | 4-step wizard + unlock gate |
| `ARCHITECTURE_REPORT.md` | This report |

---

## D. Architecture diagram

```
React Side Panel
       │
       ▼
  Application (App.tsx)
       │
       ├── Chat / Skills (actions)
       ├── Settings / Onboarding
       └── Vault unlock (session)
               │
               ▼
         lib/ai.ts  (ContextBuilder + TokenBudget)
               │
               ▼
     generateWithFallback()
               │
     ┌─────────┼─────────┐
     ▼         ▼         ▼
  OpenAI   Anthropic   Gemini
     │
     ▼
  getProviderKey() ← session CryptoKey
     │
     ▼
  chrome.storage.local (encrypted blobs only)
```

---

## E. Security

| Issue | Severity | Fix |
|-------|----------|-----|
| API key plaintext in storage | P0 | Vault encrypt + strip on save |
| Key in error/logs | P0 | logger redact + AppError userMessage |
| Key in React state long-term | P1 | Clear form.apiKey after vault write |
| Broad host_permissions | P2 | Keep for BYOK endpoints; document |

Verification: search codebase for `apiKey` persistence — only encrypted vault record + empty string in settings.

---

## F. Performance

| Item | Status |
|------|--------|
| History list | Filter client-side (OK for ≤40 threads) |
| Message list | Not virtualized yet (P2) |
| Token budget | Binary-search clip + CJK estimator |

---

## G. Test / Build

- TypeScript: `strict` enabled in tsconfig
- Manual: `npm run build` → load `.output/chrome-mv3`
- Unit tests: not yet wired (recommend vitest next)

### Recommended next sprints
1. ThreadAttachment banner (ADR-012)
2. Agentic proposal cards (ADR-003/013/018)
3. Skill YAML import validate (ADR-004/010)
4. ArtifactSummary registry (ADR-014/019)
5. Vitest for vault + token-budget + providers


---

See **SECURITY_AUDIT.md** for full checklist, threat model, and SEC-01…SEC-07 findings.
