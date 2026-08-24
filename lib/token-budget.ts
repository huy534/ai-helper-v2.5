/**
 * ADR-016 Token Budget (optimized)
 *
 * W = context window of active Model
 *
 * | Component                         | Limit                          |
 * |-----------------------------------|--------------------------------|
 * | Response reserve                  | 20% of W                       |
 * | Input budget                      | 80% of W                       |
 * | PageContent — full                | 40% of W                       |
 * | PageContent — smart-extraction    | 20% of W                       |
 * | PageContent — rolling-summary     | 0% (page fully summarized)     |
 * | History budget                    | 40% of W                       |
 * | Rolling-summary trigger           | history > 80% of history budget|
 * |                                   | (= 32% W) → compress to ~50%   |
 * |                                   | of history budget (= 20% W)    |
 *
 * PageContent ceiling and history rolling-summary are independent axes.
 */

export type ContextStrategy = 'full' | 'smart-extraction' | 'rolling-summary';

export interface TokenBudgetPlan {
  W: number;
  responseReserve: number;
  inputBudget: number;
  pageContentBudget: number;
  historyBudget: number;
  /** Fire rolling summary when history tokens exceed this (80% of historyBudget) */
  historySummaryThreshold: number;
  /** After rolling summary, target size (~50% of historyBudget) */
  historyTargetAfterSummary: number;
  strategy: ContextStrategy;
  /** Soft cap for system + user prompt overhead outside page/history */
  overheadReserve: number;
}

export interface BudgetAllocation {
  plan: TokenBudgetPlan;
  pageContent: string;
  selection: string;
  question: string;
  history: { role: string; content: string }[];
  /** Optional synthetic summary message prepended when history was compressed */
  historySummary?: string;
  stats: {
    pageTokens: number;
    selectionTokens: number;
    questionTokens: number;
    historyTokens: number;
    systemTokens: number;
    totalInputTokens: number;
    truncated: boolean;
  };
}

/** Improved estimator: CJK denser than Latin; code/punctuation lighter */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let tokens = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) || 0;
    // CJK Unified Ideographs & common Asian scripts ≈ 1–2 tokens/char
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      tokens += 1.3;
    } else if (code <= 0x7f) {
      // ASCII handled in bulk below — skip here
      tokens += 0;
    } else {
      tokens += 0.5;
    }
  }
  // Latin / ASCII: ~4 chars per token
  const ascii = text.replace(/[^\x00-\x7f]/g, '');
  tokens += ascii.length / 4;
  return Math.max(1, Math.ceil(tokens));
}

export function getContextWindow(model: string): number {
  const m = (model || '').toLowerCase().replace(/^models\//, '');
  // Gemini
  if (m.includes('gemini-1.5') || m.includes('gemini-2.0') || m.includes('gemini-2.5')) return 1_048_576;
  if (m.includes('gemini-3')) return 1_048_576;
  if (m.includes('gemini')) return 1_048_576;
  // Anthropic
  if (m.includes('claude') || m.includes('sonnet') || m.includes('haiku') || m.includes('opus')) {
    return 200_000;
  }
  // OpenAI
  if (m.includes('gpt-4.1') || m.includes('gpt-4o') || m.includes('o4') || m.includes('o3')) return 128_000;
  if (m.includes('gpt-4-turbo') || m.includes('gpt-4-1106')) return 128_000;
  if (m.includes('gpt-3.5')) return 16_385;
  return 128_000;
}

export function buildTokenBudget(
  model: string,
  strategy: ContextStrategy = 'smart-extraction'
): TokenBudgetPlan {
  const W = getContextWindow(model);
  const responseReserve = Math.floor(W * 0.2);
  const inputBudget = Math.floor(W * 0.8);
  const historyBudget = Math.floor(W * 0.4);

  let pageContentBudget = 0;
  if (strategy === 'full') pageContentBudget = Math.floor(W * 0.4);
  else if (strategy === 'smart-extraction') pageContentBudget = Math.floor(W * 0.2);
  // rolling-summary: 0% — page is expected to be summarized elsewhere

  // Cap page+history so they never exceed inputBudget when both used
  // ADR treats axes as independent ceilings, but we still enforce inputBudget as hard wall.
  const overheadReserve = Math.min(4_000, Math.floor(W * 0.02)); // system prompt etc.

  return {
    W,
    responseReserve,
    inputBudget,
    pageContentBudget,
    historyBudget,
    historySummaryThreshold: Math.floor(historyBudget * 0.8), // 32% W
    historyTargetAfterSummary: Math.floor(historyBudget * 0.5), // 20% W
    strategy,
    overheadReserve
  };
}

/** Clip text to a token budget at a word/line boundary when possible */
export function clipToBudget(text: string, maxTokens: number): string {
  if (!text || maxTokens <= 0) return '';
  if (estimateTokens(text) <= maxTokens) return text;

  // Binary search on character length for better fit than naive chars*4
  let lo = 0;
  let hi = text.length;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const slice = text.slice(0, mid);
    if (estimateTokens(slice) <= maxTokens) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  // Prefer cutting at newline / space near the end
  let cut = best;
  const window = text.slice(Math.max(0, best - 80), best);
  const nl = window.lastIndexOf('\n');
  const sp = window.lastIndexOf(' ');
  const rel = Math.max(nl, sp);
  if (rel > 0) cut = Math.max(0, best - 80) + rel;

  return text.slice(0, cut).trimEnd() + '\n\n[Truncated to token budget…]';
}

/**
 * Keep newest messages that fit historyBudget.
 * If total history exceeds historySummaryThreshold, drop oldest until
 * under historyTargetAfterSummary and return a short summary placeholder
 * for the discarded prefix (caller may show/store it).
 */
export function applyHistoryBudget<T extends { role: string; content: string }>(
  messages: T[],
  budget: TokenBudgetPlan
): { messages: T[]; summary?: string; compressed: boolean } {
  if (!messages.length) return { messages: [], compressed: false };

  // Always walk from newest
  let total = 0;
  const kept: T[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const t = estimateTokens(messages[i].content);
    if (total + t > budget.historyBudget && kept.length > 0) break;
    total += t;
    kept.unshift(messages[i]);
  }

  // Rolling-summary trigger
  if (total > budget.historySummaryThreshold && kept.length > 2) {
    // Compress to historyTargetAfterSummary
    let t2 = 0;
    const compact: T[] = [];
    for (let i = kept.length - 1; i >= 0; i--) {
      const tok = estimateTokens(kept[i].content);
      if (t2 + tok > budget.historyTargetAfterSummary && compact.length > 0) break;
      t2 += tok;
      compact.unshift(kept[i]);
    }
    const dropped = kept.length - compact.length;
    if (dropped > 0) {
      const summary = `[Prior context: ${dropped} earlier message(s) omitted to fit token budget]`;
      return { messages: compact, summary, compressed: true };
    }
  }

  return { messages: kept, compressed: false };
}

/**
 * Full allocation for one request (ADR-016).
 * Ensures page + selection + question + history + system ≤ inputBudget.
 */
export function allocateBudget(opts: {
  model: string;
  strategy?: ContextStrategy;
  systemPrompt: string;
  pageContent?: string;
  selection?: string;
  question?: string;
  history?: { role: string; content: string }[];
}): BudgetAllocation {
  const strategy = opts.strategy || 'smart-extraction';
  const plan = buildTokenBudget(opts.model, strategy);

  const systemTokens = estimateTokens(opts.systemPrompt);
  // Remaining for content after system + small overhead
  let remaining = Math.max(
    500,
    plan.inputBudget - systemTokens - plan.overheadReserve
  );

  // 1) Page content (capped by strategy budget AND remaining)
  const pageCap = Math.min(plan.pageContentBudget, Math.floor(remaining * 0.5));
  const pageContent =
    strategy === 'rolling-summary'
      ? ''
      : clipToBudget(opts.pageContent || '', pageCap);
  const pageTokens = estimateTokens(pageContent);
  remaining -= pageTokens;

  // 2) Selection text (skill payload) — share remaining with question
  const selectionCap = Math.min(
    Math.max(800, Math.floor(plan.inputBudget * 0.25)),
    Math.floor(remaining * 0.55)
  );
  const selection = clipToBudget(opts.selection || '', selectionCap);
  const selectionTokens = estimateTokens(selection);
  remaining -= selectionTokens;

  // 3) Question
  const questionCap = Math.min(2_000, Math.floor(remaining * 0.35));
  const question = clipToBudget(opts.question || '', questionCap);
  const questionTokens = estimateTokens(question);
  remaining -= questionTokens;

  // 4) History — use min(historyBudget, remaining)
  const histPlan: TokenBudgetPlan = {
    ...plan,
    historyBudget: Math.min(plan.historyBudget, Math.max(0, remaining))
  };
  const histResult = applyHistoryBudget(opts.history || [], histPlan);
  const historyTokens = histResult.messages.reduce(
    (s, m) => s + estimateTokens(m.content),
    0
  );

  const totalInputTokens =
    systemTokens + pageTokens + selectionTokens + questionTokens + historyTokens;

  return {
    plan,
    pageContent,
    selection,
    question,
    history: histResult.messages,
    historySummary: histResult.summary,
    stats: {
      pageTokens,
      selectionTokens,
      questionTokens,
      historyTokens,
      systemTokens,
      totalInputTokens,
      truncated:
        pageTokens < estimateTokens(opts.pageContent || '') ||
        selectionTokens < estimateTokens(opts.selection || '') ||
        histResult.compressed
    }
  };
}

/** Debug helper for Settings / logs */
export function formatBudgetDebug(a: BudgetAllocation): string {
  const p = a.plan;
  return [
    `W=${p.W}`,
    `strategy=${p.strategy}`,
    `page=${a.stats.pageTokens}/${p.pageContentBudget}`,
    `sel=${a.stats.selectionTokens}`,
    `q=${a.stats.questionTokens}`,
    `hist=${a.stats.historyTokens}/${p.historyBudget}`,
    `sys=${a.stats.systemTokens}`,
    `in=${a.stats.totalInputTokens}/${p.inputBudget}`,
    a.stats.truncated ? 'truncated' : 'fit'
  ].join(' · ');
}
