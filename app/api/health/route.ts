import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isLlmConfigured } from "@/lib/ai/llm";
import { isN8nConfigured } from "@/lib/n8n/client";
import { guard } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return guard(async () => {
    let databaseOk = false;
    let databaseDetail = "";

    try {
      const row = getDb().prepare("SELECT COUNT(*) AS n FROM news_items").get() as { n: number };
      databaseOk = true;
      databaseDetail = `SQLite reachable, ${row.n} news items`;
    } catch (error) {
      databaseDetail = error instanceof Error ? error.message : "Database unreachable";
    }

    const llmConfigured = isLlmConfigured();
    const n8nConfigured = isN8nConfigured();

    return NextResponse.json({
      ok: databaseOk,
      checkedAt: new Date().toISOString(),
      checks: {
        database: { ok: databaseOk, detail: databaseDetail },
        llm: {
          ok: llmConfigured,
          configured: llmConfigured,
          model: llmConfigured ? (process.env.LLM_MODEL ?? null) : null,
          detail: llmConfigured
            ? "AI provider credentials present"
            : "LLM_BASE_URL, LLM_MODEL and LLM_API_KEY are not all set",
        },
        n8n: {
          ok: n8nConfigured,
          configured: n8nConfigured,
          detail: n8nConfigured
            ? "MP-02 webhook URL configured"
            : "N8N_MARKETPULSE_WEBHOOK_URL is not set; the local pipeline will be used",
        },
      },
    });
  });
}
