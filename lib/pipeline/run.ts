/**
 * The MarketPulse pipeline, executed locally.
 *
 * This is the same sequence MP-01 performs inside n8n:
 *   collect -> normalise -> filter -> dedupe -> rank -> select
 *   -> analyse -> generate -> validate
 *
 * It exists for two reasons, both honest:
 *  1. It is the fallback when no n8n webhook is configured, so the product works
 *     end-to-end without n8n.
 *  2. It is the reference implementation the n8n workflow is checked against.
 *
 * The caller receives the same `Mp02Success` shape n8n would return, so downstream code
 * has exactly one code path to handle.
 */
import {
  Mp02SuccessSchema,
  toGeneratedContent,
  type GenerationInputs,
  type Mp02StageReport,
  type Mp02Success,
  type NewsItem,
} from "@/lib/types";
import { collectNews, type NewsSourceConfig } from "@/lib/news/collect";
import { analyzeNews } from "@/lib/ai/analyze";
import { generateContent } from "@/lib/ai/generate";
import { validateContent } from "@/lib/ai/validate";
import type { LlmConfig } from "@/lib/ai/llm";

export interface LocalPipelineInput {
  requestId: string;
  sources: NewsSourceConfig[];
  inputs: GenerationInputs;
  freshnessWindowDays: number;
  maxItems: number;
  minRelevanceScore: number;
  /** Pin an article by id; when omitted the pipeline ranks and selects. */
  pinnedNewsItemId?: string;
  /** Already-persisted candidate items, so the studio can reuse what the dashboard shows. */
  knownItems?: NewsItem[];
  llm: LlmConfig;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export interface LocalPipelineResult {
  response: Mp02Success;
  /** The article that was actually used, for persistence. */
  selectedItem: NewsItem | null;
}

export class NoRelevantNewsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoRelevantNewsError";
  }
}

export async function runLocalPipeline(input: LocalPipelineInput): Promise<LocalPipelineResult> {
  const diagnostics: Mp02StageReport[] = [];
  const now = input.now ?? new Date();

  // ---- 1-7. collect, normalise, filter, dedupe, rank ----------------------
  const collected = await collectNews({
    sources: input.sources,
    freshnessWindowDays: input.freshnessWindowDays,
    minRelevanceScore: input.minRelevanceScore,
    maxItems: input.maxItems,
    fetchImpl: input.fetchImpl,
    now,
  });

  diagnostics.push({
    stage: "collect",
    status: "ok",
    message: null,
    itemCount: collected.stats.fetched,
  });
  diagnostics.push({
    stage: "filter",
    status: "ok",
    message: `${collected.stats.duplicatesRemoved} duplicates removed`,
    itemCount: collected.stats.afterDedupe,
  });
  diagnostics.push({
    stage: "rank",
    status: "ok",
    message: null,
    itemCount: collected.items.length,
  });

  // Merge with items already in the database so a pinned article always resolves.
  const pool = new Map<string, NewsItem>();
  for (const item of input.knownItems ?? []) pool.set(item.id, item);
  for (const item of collected.items) pool.set(item.id, item);
  const candidates = Array.from(pool.values());

  // ---- 8. select the strongest opportunity --------------------------------
  let selected: NewsItem | null = null;

  if (input.pinnedNewsItemId) {
    selected = candidates.find((item) => item.id === input.pinnedNewsItemId) ?? null;
    if (!selected) {
      throw new NoRelevantNewsError(
        `The selected article (${input.pinnedNewsItemId}) is no longer available`,
      );
    }
  } else {
    const ranked = [...candidates]
      .filter((item) => item.isRelevant)
      .sort((a, b) => b.relevanceScore - a.relevanceScore);
    selected = ranked[0] ?? null;
  }

  if (!selected) {
    throw new NoRelevantNewsError(
      "No relevant property news was found in the selected freshness window",
    );
  }

  diagnostics.push({
    stage: "analyse",
    status: "ok",
    message: `Selected "${selected.title.slice(0, 80)}"`,
    itemCount: 1,
  });

  // ---- 9. market insight --------------------------------------------------
  const insight = await analyzeNews({
    newsItem: selected,
    articleText: selected.description,
    config: input.llm,
    fetchImpl: input.fetchImpl,
  });

  // ---- 10. Instagram content ---------------------------------------------
  const body = await generateContent({
    newsItem: selected,
    insight,
    inputs: input.inputs,
    config: input.llm,
    fetchImpl: input.fetchImpl,
  });

  diagnostics.push({ stage: "generate", status: "ok", message: null, itemCount: 1 });

  // ---- 11. validation -----------------------------------------------------
  const validation = await validateContent({
    newsItem: selected,
    insight,
    content: body,
    articleText: selected.description,
    freshnessWindowDays: input.freshnessWindowDays,
    config: input.llm,
    fetchImpl: input.fetchImpl,
    now,
  });

  diagnostics.push({
    stage: "validate",
    status: "ok",
    message: validation.blockingIssues
      ? `${validation.unsupportedClaims.length} unsupported claim(s)`
      : null,
    itemCount: 1,
  });

  // A local run has no n8n execution id; reporting a fake one would be a lie.
  const response = Mp02SuccessSchema.parse({
    ok: true,
    requestId: input.requestId,
    executionId: null,
    generatedAt: now.toISOString(),
    newsItems: candidates.slice(0, 50),
    selectedNewsItemId: selected.id,
    insight,
    content: toGeneratedContent(body, input.inputs),
    validation,
    diagnostics,
  });

  return { response, selectedItem: selected };
}
