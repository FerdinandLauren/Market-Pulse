/**
 * n8n webhook client.
 *
 * Server-only. The webhook URL and secret never reach the browser.
 *
 * Failure handling is explicit because n8n has three distinct failure shapes that all
 * look like "an error" if you are careless:
 *   1. Transport failure — DNS, connection refused, TLS.
 *   2. Timeout — the workflow is still running; we stopped waiting.
 *   3. A 200 response carrying `ok:false`, or an HTML error page from the reverse proxy.
 */
import {
  parseMp02Body,
  MP02_SIGNATURE_HEADER,
  type Mp02Request,
  type Mp02Success,
  type Mp02Error,
} from "@/lib/types";
import { createHmac } from "node:crypto";

export class N8nNotConfiguredError extends Error {
  constructor() {
    super(
      "n8n is not configured. Set N8N_MARKETPULSE_WEBHOOK_URL to the production webhook URL of MP-02.",
    );
    this.name = "N8nNotConfiguredError";
  }
}

export class N8nTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`The n8n workflow did not respond within ${timeoutMs}ms`);
    this.name = "N8nTimeoutError";
  }
}

export class N8nTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "N8nTransportError";
  }
}

export class N8nResponseError extends Error {
  constructor(
    message: string,
    readonly body: string,
    readonly issues: Array<{ path: string; message: string }> = [],
  ) {
    super(message);
    this.name = "N8nResponseError";
  }
}

export function getN8nWebhookUrl(): string | null {
  const url = process.env.N8N_MARKETPULSE_WEBHOOK_URL?.trim();
  return url ? url : null;
}

export function isN8nConfigured(): boolean {
  return getN8nWebhookUrl() !== null;
}

function signBody(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

export interface CallN8nOptions {
  request: Mp02Request;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface CallN8nResult {
  success: true;
  data: Mp02Success;
  raw: string;
}

export interface CallN8nFailure {
  success: false;
  error: Mp02Error | null;
  raw: string;
  issues: Array<{ path: string; message: string }>;
}

export async function callN8nWorkflow(
  options: CallN8nOptions,
): Promise<CallN8nResult | CallN8nFailure> {
  const url = getN8nWebhookUrl();
  if (!url) throw new N8nNotConfiguredError();

  const { request, fetchImpl = fetch, timeoutMs = Number(process.env.N8N_TIMEOUT_MS ?? 120_000) } =
    options;

  const body = JSON.stringify(request);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  const secret = process.env.N8N_WEBHOOK_SECRET?.trim();
  if (secret) headers[MP02_SIGNATURE_HEADER] = signBody(body, secret);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  let raw: string;

  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
    raw = await response.text();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new N8nTimeoutError(timeoutMs);
    }
    throw new N8nTransportError(
      `Could not reach the n8n webhook: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    clearTimeout(timer);
  }

  const parsed = parseMp02Body(raw);

  if (!parsed.success) {
    // A non-2xx status with a structured error body is still a valid, reportable answer.
    if (parsed.data) {
      return { success: false, error: parsed.data, raw, issues: parsed.issues };
    }
    throw new N8nResponseError(
      `n8n returned HTTP ${response.status} with a body that is not a valid MarketPulse response`,
      raw,
      parsed.issues,
    );
  }

  return { success: true, data: parsed.data, raw };
}
