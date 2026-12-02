import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteSource, updateSource } from "@/lib/repo";
import { NEWS_CREDIBILITY_LEVELS } from "@/lib/types";
import { apiError, guard, parseBody } from "@/lib/api";

export const dynamic = "force-dynamic";

const PatchSchema = z
  .object({
    isActive: z.boolean().optional(),
    publisher: z.string().min(1).max(120).optional(),
    credibility: z.enum(NEWS_CREDIBILITY_LEVELS).optional(),
  })
  .strict();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return guard(async () => {
    const { id } = await context.params;

    const parsed = await parseBody(request, PatchSchema);
    if (!parsed.ok) return parsed.response;

    if (Object.keys(parsed.data).length === 0) {
      return apiError("INVALID_REQUEST", "No updatable fields were provided");
    }

    if (!updateSource(id, parsed.data)) {
      return apiError("NOT_FOUND", `No source with id ${id}`);
    }

    return NextResponse.json({ ok: true, id });
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return guard(async () => {
    const { id } = await context.params;

    if (!deleteSource(id)) {
      return apiError("NOT_FOUND", `No source with id ${id}`);
    }

    return NextResponse.json({ ok: true, deleted: id });
  });
}
