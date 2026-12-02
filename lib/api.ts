/**
 * Shared helpers for API route handlers: consistent error envelopes, JSON parsing,
 * and Zod validation with useful messages.
 */
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";

export type ApiErrorCode =
  | "INVALID_REQUEST"
  | "NOT_FOUND"
  | "CONFLICT"
  | "BLOCKED_BY_VALIDATION"
  | "LLM_NOT_CONFIGURED"
  | "N8N_UNAVAILABLE"
  | "N8N_TIMEOUT"
  | "UPSTREAM_ERROR"
  | "INTERNAL_ERROR";

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  INVALID_REQUEST: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  BLOCKED_BY_VALIDATION: 409,
  LLM_NOT_CONFIGURED: 503,
  N8N_UNAVAILABLE: 502,
  N8N_TIMEOUT: 504,
  UPSTREAM_ERROR: 502,
  INTERNAL_ERROR: 500,
};

export function apiError(
  code: ApiErrorCode,
  message: string,
  details?: Array<{ path: string; message: string }>,
): NextResponse {
  return NextResponse.json(
    { error: { code, message, ...(details ? { details } : {}) } },
    { status: STATUS_BY_CODE[code] },
  );
}

export function zodDetails(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join(".") || "$",
    message: issue.message,
  }));
}

/** Parse and validate a JSON request body. Returns a discriminated result, never throws. */
export async function parseBody<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return {
      ok: false,
      response: apiError("INVALID_REQUEST", "Request body must be valid JSON"),
    };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: apiError(
        "INVALID_REQUEST",
        "Request body failed validation",
        zodDetails(parsed.error),
      ),
    };
  }

  return { ok: true, data: parsed.data };
}

/** Wrap a handler so an unexpected throw becomes a structured 500, not an HTML page. */
export async function guard(fn: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await fn();
  } catch (error) {
    console.error("[api] unhandled error:", error);
    return apiError(
      "INTERNAL_ERROR",
      error instanceof Error ? error.message : "An unexpected error occurred",
    );
  }
}
