import { NextResponse } from "next/server";
import { z } from "zod";
import { listRuns } from "@/lib/repo";
import { apiError, guard, zodDetails } from "@/lib/api";

export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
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

    return NextResponse.json(listRuns(parsed.data.limit ?? 20));
  });
}
