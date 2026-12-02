/**
 * The approval gate.
 *
 * One pure function decides whether a human may approve a piece of content. It lives here,
 * outside the route handler, so the rule can be tested without HTTP and so no caller can
 * quietly reimplement a weaker version of it.
 *
 * The gate is deliberately stricter than `validation.blockingIssues`. `blockingIssues` only
 * reflects unsupported claims and a low factual-grounding score; `deriveApprovalRecommendation`
 * also rejects low overall scores. Checking only the former let content the validator told us
 * to reject pass through.
 */
import type { ContentValidation } from "@/lib/types";

/** The single error code the review endpoint returns when this gate refuses. */
export type ApprovalGateCode = "BLOCKED_BY_VALIDATION";

export interface ApprovalGateDecision {
  allowed: boolean;
  code?: ApprovalGateCode;
  message?: string;
}

/**
 * Refuse when the content has no validation at all, when the validation reports blocking
 * issues, or when it recommends rejection. Each refusal carries its own message so the
 * reviewer knows which rule fired.
 */
export function evaluateApprovalGate(validation: ContentValidation | null): ApprovalGateDecision {
  if (validation === null) {
    return {
      allowed: false,
      code: "BLOCKED_BY_VALIDATION",
      message:
        "This content has never been validated, so it cannot be approved. " +
        "Run validation first.",
    };
  }

  if (validation.blockingIssues) {
    return {
      allowed: false,
      code: "BLOCKED_BY_VALIDATION",
      message:
        "This content has unresolved factual problems and cannot be approved. " +
        `Unsupported claims: ${validation.unsupportedClaims.length}. ` +
        "Fix the content or request changes.",
    };
  }

  if (validation.approvalRecommendation === "reject") {
    return {
      allowed: false,
      code: "BLOCKED_BY_VALIDATION",
      message:
        "The validator recommended rejecting this content " +
        `(overall score ${validation.overallScore} of 100). ` +
        "Fix the content or request changes.",
    };
  }

  return { allowed: true };
}
