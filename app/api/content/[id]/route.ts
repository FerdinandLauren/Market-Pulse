import { NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteContent,
  getContentDetail,
  latestAiValidation,
  listReviews,
  updateContentFields,
} from "@/lib/repo";
import {
  LIMITS,
  CarouselSchema,
} from "@/lib/types";
import { apiError, guard, parseBody } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return guard(async () => {
    const { id } = await context.params;
    const content = getContentDetail(id);

    if (!content) {
      return apiError("NOT_FOUND", `No content with id ${id}`);
    }

    return NextResponse.json({
      content,
      validation: latestAiValidation(id),
      reviews: listReviews(id),
    });
  });
}

const PatchSchema = z
  .object({
    contentTitle: z.string().min(1).max(LIMITS.titleMax).optional(),
    hook: z.string().min(1).max(LIMITS.hookMax).optional(),
    caption: z.string().min(1).max(LIMITS.captionMax).optional(),
    cta: z.string().min(1).max(500).optional(),
    hashtags: z
      .array(z.string().min(1).max(60).regex(/^#?[\p{L}\p{N}_]+$/u, "Invalid hashtag"))
      .max(LIMITS.hashtagsMax)
      .optional(),
    carousel: CarouselSchema.optional(),
    angle: z.string().min(1).max(1000).optional(),
    audienceInsight: z.string().min(1).max(1500).optional(),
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
      return apiError("INVALID_REQUEST", "No editable fields were provided");
    }

    const patch: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.hashtags) {
      // Store without the leading "#", matching the contract.
      patch.hashtags = parsed.data.hashtags.map((tag) => tag.replace(/^#+/, ""));
    }

    const updated = updateContentFields(id, patch);
    if (!updated) {
      return apiError("NOT_FOUND", `No content with id ${id}`);
    }

    const content = getContentDetail(id);
    return NextResponse.json({ ok: true, content });
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return guard(async () => {
    const { id } = await context.params;

    if (!deleteContent(id)) {
      return apiError("NOT_FOUND", `No content with id ${id}`);
    }

    return NextResponse.json({ ok: true, deleted: id });
  });
}
