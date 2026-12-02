import { NextResponse } from "next/server";
import { z } from "zod";
import { evaluateApprovalGate } from "@/lib/approval-gate";
import { getContentDetail, latestAiValidation, recordHumanReview } from "@/lib/repo";
import { REVIEW_DECISIONS } from "@/lib/types";
import { apiError, guard, parseBody } from "@/lib/api";

export const dynamic = "force-dynamic";

const ReviewSchema = z
  .object({
    decision: z.enum(REVIEW_DECISIONS),
    note: z.string().max(2000).optional(),
  })
  .strict();

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return guard(async () => {
    const { id } = await context.params;

    const parsed = await parseBody(request, ReviewSchema);
    if (!parsed.ok) return parsed.response;

    const content = getContentDetail(id);
    if (!content) {
      return apiError("NOT_FOUND", `No content with id ${id}`);
    }

    // Server-side gate: a human cannot approve content that has no validation, failed
    // factual validation, or was recommended for rejection. This is enforced here, not in
    // the UI, because the UI is not a security boundary. The rule itself lives in
    // lib/approval-gate.ts so it can be tested without HTTP.
    if (parsed.data.decision === "approved") {
      const gate = evaluateApprovalGate(latestAiValidation(id));
      if (!gate.allowed) {
        return apiError(gate.code ?? "BLOCKED_BY_VALIDATION", gate.message ?? "Blocked by validation");
      }
    }

    const result = recordHumanReview({
      contentId: id,
      decision: parsed.data.decision,
      note: parsed.data.note ?? null,
    });

    if (!result) {
      return apiError("NOT_FOUND", `No content with id ${id}`);
    }

    return NextResponse.json({
      ok: true,
      contentId: id,
      status: result.status,
      review: {
        id: result.reviewId,
        decision: parsed.data.decision,
        createdAt: new Date().toISOString(),
      },
    });
  });
}
