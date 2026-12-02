import { NextResponse } from "next/server";
import { z } from "zod";
import { getSettings, updateSettings } from "@/lib/repo";
import { isLlmConfigured } from "@/lib/ai/llm";
import { isN8nConfigured } from "@/lib/n8n/client";
import { CONTENT_FORMATS, CONTENT_OBJECTIVES, CONTENT_TONES } from "@/lib/types";
import { guard, parseBody } from "@/lib/api";

export const dynamic = "force-dynamic";

function withIntegrations() {
  const settings = getSettings();
  return {
    ...settings,
    integrations: {
      llmConfigured: isLlmConfigured(),
      n8nConfigured: isN8nConfigured(),
    },
  };
}

export async function GET(): Promise<NextResponse> {
  return guard(async () => NextResponse.json(withIntegrations()));
}

const PatchSchema = z
  .object({
    freshnessWindowDays: z.number().int().min(1).max(365).optional(),
    minRelevanceScore: z.number().int().min(0).max(100).optional(),
    maxItemsPerRun: z.number().int().min(1).max(50).optional(),
    defaultObjective: z.enum(CONTENT_OBJECTIVES).optional(),
    defaultFormat: z.enum(CONTENT_FORMATS).optional(),
    defaultTone: z.enum(CONTENT_TONES).optional(),
    llmBaseUrl: z.string().max(500).optional(),
    llmModel: z.string().max(120).optional(),
    llmTemperature: z.number().min(0).max(2).optional(),
    llmMaxTokens: z.number().int().min(256).max(32000).optional(),
    brandGuidelines: z.string().max(4000).optional(),
  })
  .strict();

export async function PATCH(request: Request): Promise<NextResponse> {
  return guard(async () => {
    const parsed = await parseBody(request, PatchSchema);
    if (!parsed.ok) return parsed.response;

    updateSettings(parsed.data);
    return NextResponse.json(withIntegrations());
  });
}
