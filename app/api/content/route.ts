import { NextResponse } from "next/server";
import { z } from "zod";
import { listContent } from "@/lib/repo";
import { CONTENT_STATUSES } from "@/lib/types";
import { apiError, guard, zodDetails } from "@/lib/api";

export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  status: z.enum(CONTENT_STATUSES).optional(),
  q: z.string().max(200).optional(),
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

    const { status, q, limit, offset } = parsed.data;
    const result = listContent({
      status: status ?? null,
      q: q ?? null,
      limit: limit ?? 50,
      offset: offset ?? 0,
    });

    return NextResponse.json(result);
  });
}
