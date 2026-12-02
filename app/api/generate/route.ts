import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  CONTENT_FORMATS,
  CONTENT_OBJECTIVES,
  CONTENT_TONES,
  type GenerationInputs,
  type Mp02Request,
  toMarketInsight,
} from "@/lib/types";
import {
  getSettings,
  listSources,
  saveGeneratedContent,
  startRun,
  finishRun,
  listNews,
  getNewsById,
  sourceIdByFeedUrl,
  upsertNewsItems,
} from "@/lib/repo";
import { callN8nWorkflow, isN8nConfigured, N8nTimeoutError, N8nTransportError, N8nResponseError } from "@/lib/n8n/client";
import { runLocalPipeline, NoRelevantNewsError } from "@/lib/pipeline/run";
import { readLlmConfig, isLlmConfigured, LlmNotConfiguredError } from "@/lib/ai/llm";
import { apiError, guard, parseBody, zodDetails } from "@/lib/api";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const GenerateSchema = z
  .object({
    newsItemId: z.string().min(1).max(128).optional(),
    objective: z.enum(CONTENT_OBJECTIVES),
    format: z.enum(CONTENT_FORMATS),
    tone: z.enum(CONTENT_TONES),
    freshnessWindowDays: z.number().int().min(1).max(365).optional(),
  })
  .strict();

export async function POST(request: Request): Promise<NextResponse> {
  return guard(async () => {
    const parsed = await parseBody(request, GenerateSchema);
    if (!parsed.ok) return parsed.response;

    const settings = getSettings();
    const inputs: GenerationInputs = {
      objective: parsed.data.objective,
      format: parsed.data.format,
      tone: parsed.data.tone,
    };
    const freshnessWindowDays = parsed.data.freshnessWindowDays ?? settings.freshnessWindowDays;
    const requestId = randomUUID();
    const started = Date.now();

    const sources = listSources(true).map((source) => ({
      publisher: source.publisher,
      feedUrl: source.feedUrl,
      credibility: source.credibility,
    }));

    if (sources.length === 0) {
      return apiError(
        "INVALID_REQUEST",
        "No active news sources are configured. Add at least one feed in Settings.",
      );
    }

    // Items already stored, so a pinned article resolves even if feeds fail right now.
    const knownItems = listNews({ limit: 200, relevantOnly: true }).items;

    const runId = startRun({
      workflow: isN8nConfigured() ? "MP-02" : "MP-01",
      trigger: isN8nConfigured() ? "webhook" : "manual",
      requestId,
      requestPayload: parsed.data,
    });

    // The row now exists, so every exit path from here on has to close it exactly once.
    // `closeRun` writes at most once per run and always measures real elapsed time.
    const closeRun = createRunCloser(runId, started);

    return withRunClosure(closeRun, async () => {
      /* ---- Path A: real n8n webhook ------------------------------------ */
      if (isN8nConfigured()) {
        const n8nRequest: Mp02Request = {
          requestId,
          objective: inputs.objective,
          format: inputs.format,
          tone: inputs.tone,
          freshnessWindowDays,
          maxItems: settings.maxItemsPerRun,
          minRelevanceScore: settings.minRelevanceScore,
          sources,
          ...(parsed.data.newsItemId ? { newsItemId: parsed.data.newsItemId } : {}),
        };

        try {
          const result = await callN8nWorkflow({ request: n8nRequest });

          if (!result.success) {
            const code = result.error?.error.code ?? "INTERNAL_ERROR";
            const message = result.error?.error.message ?? "The n8n pipeline returned an error";
            closeRun({
              status: "error",
              n8nExecutionId: result.error?.executionId ?? null,
              responsePayload: { ok: false, error: code, message },
              errorCode: code,
              errorStage: result.error?.error.stage ?? null,
              errorMessage: message,
            });
            return apiError("UPSTREAM_ERROR", message);
          }

          const data = result.data;
          return persistAndRespond({
            data,
            inputs,
            runId,
            started,
            closeRun,
            usedLocalPipeline: false,
            llmModel: settings.llmModel || "n8n-managed",
          });
        } catch (error) {
          if (error instanceof N8nTimeoutError) {
            closeRun({
              status: "timeout",
              errorCode: "N8N_TIMEOUT",
              errorMessage: error.message,
            });
            return apiError("N8N_TIMEOUT", error.message);
          }
          if (error instanceof N8nTransportError) {
            closeRun({
              status: "error",
              errorCode: "N8N_UNAVAILABLE",
              errorMessage: error.message,
            });
            return apiError("N8N_UNAVAILABLE", error.message);
          }
          if (error instanceof N8nResponseError) {
            closeRun({
              status: "error",
              responsePayload: { raw: error.body.slice(0, 8000) },
              errorCode: "INVALID_RESPONSE",
              errorMessage: error.message,
            });
            return apiError("N8N_UNAVAILABLE", error.message, error.issues);
          }
          throw error;
        }
      }

      /* ---- Path B: local pipeline -------------------------------------- */
      if (!isLlmConfigured()) {
        closeRun({
          status: "error",
          errorCode: "LLM_NOT_CONFIGURED",
          errorMessage: "No AI credentials configured",
        });
        return apiError(
          "LLM_NOT_CONFIGURED",
          "Generation needs an AI provider. Set LLM_BASE_URL, LLM_MODEL and LLM_API_KEY in .env.local, " +
            "or configure N8N_MARKETPULSE_WEBHOOK_URL to use the n8n workflow.",
        );
      }

      try {
        const llm = readLlmConfig();
        const { response } = await runLocalPipeline({
          requestId,
          sources,
          inputs,
          freshnessWindowDays,
          maxItems: settings.maxItemsPerRun,
          minRelevanceScore: settings.minRelevanceScore,
          pinnedNewsItemId: parsed.data.newsItemId,
          knownItems,
          llm,
        });

        return persistAndRespond({
          data: response,
          inputs,
          runId,
          started,
          closeRun,
          usedLocalPipeline: true,
          llmModel: llm.model,
        });
      } catch (error) {
        if (error instanceof LlmNotConfiguredError) {
          closeRun({
            status: "error",
            errorCode: "LLM_NOT_CONFIGURED",
            errorMessage: error.message,
          });
          return apiError("LLM_NOT_CONFIGURED", error.message);
        }
        if (error instanceof NoRelevantNewsError) {
          closeRun({
            status: "error",
            errorCode: "NO_RELEVANT_NEWS",
            errorMessage: error.message,
          });
          return apiError("UPSTREAM_ERROR", error.message);
        }

        closeRun({
          status: "error",
          errorCode: "PIPELINE_ERROR",
          errorMessage: error instanceof Error ? error.message : String(error),
        });

        if (error instanceof z.ZodError) {
          return apiError(
            "UPSTREAM_ERROR",
            "The pipeline produced an invalid result",
            zodDetails(error),
          );
        }

        return apiError(
          "UPSTREAM_ERROR",
          error instanceof Error ? error.message : "The generation pipeline failed",
        );
      }
    });
  });
}

/* ------------------------------------------------------------------------- */
/* Run lifecycle                                                             */
/* ------------------------------------------------------------------------- */

/**
 * A `finishRun` result without `durationMs`.
 *
 * The duration is deliberately not part of the caller's input: the closer measures it at
 * write time, so no branch can record a duration that does not match when it really ended.
 */
export type RunClosure = Omit<Parameters<typeof finishRun>[1], "durationMs">;

/** Close one run. Returns `true` when this call wrote the row, `false` when already closed. */
export type RunCloser = (result: RunClosure) => boolean;

/**
 * Build the single close path for one workflow run.
 *
 * `startRun` writes the row *before* the external call precisely so a failure is visible
 * rather than absent — which only holds if every exit path closes it. This wraps
 * `finishRun` with a once-guard: the first call writes, later calls are no-ops, and the
 * duration is always real elapsed time from `startedAt`.
 */
export function createRunCloser(runId: string, startedAt: number): RunCloser {
  let closed = false;

  return (result) => {
    if (closed) return false;
    // Set before the write: a throwing `finishRun` must not be retried by the finally net,
    // which would risk a second write on a row that is already being updated.
    closed = true;
    finishRun(runId, { ...result, durationMs: Date.now() - startedAt });
    return true;
  };
}

/**
 * Run the generation body and guarantee the run row is closed whatever happens.
 *
 * The specific branches inside `fn` close with a precise code first (timeout, transport,
 * bad response, LLM not configured, no relevant news, pipeline error) — those are more
 * useful than a generic code, so they are preserved. This wrapper only closes what they
 * miss, with `INTERNAL_ERROR` and the real message, then rethrows so `guard` still
 * produces the structured 500.
 *
 * The `finally` is a last-resort net: if a future exit path returns without closing at
 * all, the row is recorded as a failed run instead of staying `running` forever.
 */
export async function withRunClosure<T>(
  closeRun: RunCloser,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    closeRun({
      status: "error",
      errorCode: "INTERNAL_ERROR",
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    closeRun({
      status: "error",
      errorCode: "INTERNAL_ERROR",
      errorMessage: "The run ended without recording a result",
    });
  }
}

function persistAndRespond(input: {
  data: import("@/lib/types").Mp02Success;
  inputs: GenerationInputs;
  runId: string;
  started: number;
  closeRun: RunCloser;
  usedLocalPipeline: boolean;
  llmModel: string;
}): NextResponse {
  const { data, inputs, runId, started, closeRun, usedLocalPipeline, llmModel } = input;
  const durationMs = Date.now() - started;

  // Persist the news items the pipeline returned, so /news reflects what the run saw.
  // The local pipeline already wrote its own items; n8n returns its own, so upsert both.
  if (data.newsItems.length > 0) {
    upsertNewsItems(data.newsItems, sourceIdByFeedUrl());
  }

  let contentId: string | null = null;

  if (data.content && data.selectedNewsItemId && data.insight) {
    // One lookup, one variable: only the existence of the row matters here, because
    // `generated_content.news_item_id` is a real foreign key and saving content for an
    // id that is not in `news_items` fails the insert.
    //
    // The stored row is authoritative — the upsert above just wrote it. The payload copy
    // is the fallback for an item the upsert matched by dedupe hash under a different id,
    // so the request still saves rather than silently skipping the content.
    const selectedNewsItem =
      getNewsById(data.selectedNewsItemId) ??
      data.newsItems.find((item) => item.id === data.selectedNewsItemId);

    if (selectedNewsItem) {
      contentId = saveGeneratedContent({
        newsItemId: data.selectedNewsItemId,
        runId,
        inputs,
        body: data.content,
        insight: toMarketInsight(data.insight),
        validation: data.validation,
        llmModel,
      });
    }
  }

  closeRun({
    status: "success",
    n8nExecutionId: data.executionId,
    responsePayload: {
      ok: true,
      requestId: data.requestId,
      selectedNewsItemId: data.selectedNewsItemId,
      contentId,
    },
    newsItemCount: data.newsItems.length,
  });

  return NextResponse.json({
    ok: true,
    runId,
    contentId,
    newsItemId: data.selectedNewsItemId,
    validation: data.validation,
    usedLocalPipeline,
    durationMs,
    diagnostics: data.diagnostics ?? [],
  });
}
