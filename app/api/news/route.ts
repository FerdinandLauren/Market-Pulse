import { NextResponse } from "next/server";
import { z } from "zod";
import { listNews } from "@/lib/repo";
import { NEWS_CATEGORY_IDS } from "@/lib/types";
import { apiError, guard, zodDetails } from "@/lib/api";

export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  category: z.enum(NEWS_CATEGORY_IDS).optional(),
  q: z.string().max(200).optional(),
  relevant: z.enum(["1", "0"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export async function GET(request: Request): Promise<NextResponse> {
  return guard(async () => {
    const url = new URL(request.url);
    const raw = Object.fromEntries(
      Array.from(url.searchParams.entries()).filter(([, value]) => value !== ""),
    );

    const parsed = QuerySchema.safeParse(raw);
    if (!parsed.success) {
      return apiError("INVALID_REQUEST", "Invalid query parameters", zodDetails(parsed.error));
    }

    const { category, q, relevant, limit, offset } = parsed.data;

    const result = listNews({
      category: category ?? null,
      q: q ?? null,
      relevantOnly: relevant !== "0",
      limit: limit ?? 50,
      offset: offset ?? 0,
    });

    return NextResponse.json({
      items: result.items,
      total: result.total,
      filters: { category: category ?? null, q: q ?? null },
    });
  });
}
